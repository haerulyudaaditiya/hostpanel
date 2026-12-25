package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"

	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

const (
	MaxDomainEnvBytes = 64 * 1024
	domainEnvFileMode = os.FileMode(0o640)
)

// envKeyRe allows dots for CodeIgniter 4 keys (e.g. app.baseURL, database.default.hostname).
var envKeyRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.]*$`)

type DomainEnvResponse struct {
	Path            string `json:"path"`
	Exists          bool   `json:"exists"`
	Content         string `json:"content"`
	Size            int    `json:"size"`
	ExampleExists   bool   `json:"example_exists"`
	ExampleFilename string `json:"example_filename,omitempty"`
	ExampleContent  string `json:"example_content,omitempty"`
}

type SaveDomainEnvInput struct {
	Content string `json:"content"`
}

type SaveDomainEnvResult struct {
	Path  string `json:"path"`
	Size  int    `json:"size"`
	Lines int    `json:"lines"`
}

func validateDomainEnvContent(raw string) (string, int, error) {
	if strings.IndexByte(raw, 0) >= 0 {
		return "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Isi file .env tidak boleh mengandung byte kosong (null byte).")
	}
	if !utf8.ValidString(raw) {
		return "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Isi file .env harus berupa teks UTF-8 yang valid.")
	}
	if len(raw) > MaxDomainEnvBytes {
		return "", 0, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file .env melebihi batas maksimal 64 KB.")
	}

	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	normalized = strings.ReplaceAll(normalized, "\r", "\n")
	if len(normalized) > MaxDomainEnvBytes {
		return "", 0, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file .env melebihi batas maksimal 64 KB.")
	}

	if normalized == "" {
		return "", 0, nil
	}

	lines := strings.Split(normalized, "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		key, _, hasEq := strings.Cut(trimmed, "=")
		if !hasEq {
			return "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Format tidak valid pada baris %d: gunakan pola KEY=VALUE.", i+1))
		}
		key = strings.TrimSpace(key)
		if !envKeyRe.MatchString(key) {
			return "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Nama kunci tidak valid pada baris %d.", i+1))
		}
	}

	return normalized, len(lines), nil
}

func readRegularTextFileInRoot(root *os.Root, relSlash string, maxBytes int) (exists bool, content string, size int, retErr error) {
	info, err := root.Lstat(relSlash)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, "", 0, nil
		}
		return false, "", 0, fmt.Errorf("stat file: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return false, "", 0, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !info.Mode().IsRegular() {
		return false, "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files are allowed")
	}
	if info.Size() > int64(maxBytes) {
		return false, "", 0, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file .env melebihi batas maksimal 64 KB.")
	}

	f, err := root.Open(relSlash)
	if err != nil {
		return false, "", 0, fmt.Errorf("open file: %w", err)
	}
	defer func() {
		if closeErr := f.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close file: %w", closeErr)
		}
	}()

	openedInfo, err := f.Stat()
	if err != nil {
		return false, "", 0, fmt.Errorf("stat opened file: %w", err)
	}
	if !openedInfo.Mode().IsRegular() {
		return false, "", 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files are allowed")
	}

	data, err := io.ReadAll(io.LimitReader(f, int64(maxBytes)+1))
	if err != nil {
		return false, "", 0, fmt.Errorf("read file: %w", err)
	}
	if len(data) > maxBytes {
		return false, "", 0, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file .env melebihi batas maksimal 64 KB.")
	}
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return false, "", 0, newAppError(http.StatusUnprocessableEntity, "BINARY_FILE", "File is binary or not valid UTF-8")
	}

	return true, string(data), len(data), nil
}

func readOptionalStarterEnvInRoot(root *os.Root, relSlash string, maxBytes int) (bool, string) {
	exists, content, _, err := readRegularTextFileInRoot(root, relSlash, maxBytes)
	if err != nil || !exists {
		return false, ""
	}
	return true, content
}

func verifyDomainPublicDirInRoot(root *os.Root, subdomain, pubRel string) (exists bool, err error) {
	for _, rel := range []string{subdomain, pubRel} {
		info, lerr := root.Lstat(rel)
		if lerr != nil {
			if errors.Is(lerr, os.ErrNotExist) {
				return false, nil
			}
			return false, fmt.Errorf("stat directory %s: %w", rel, lerr)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return false, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if !info.IsDir() {
			return false, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target parent path is not a directory")
		}
	}
	return true, nil
}

func (s *PanelService) GetDomainEnv(ctx context.Context, user store.User, domainID int64) (DomainEnvResponse, error) {
	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return DomainEnvResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return DomainEnvResponse{}, err
	}
	if err := executor.ValidateSubdomain(domain.Subdomain); err != nil {
		return DomainEnvResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}

	pubRel := domain.Subdomain + "/public_html"
	envRel := pubRel + "/.env"
	displayPath := apiDisplayPath(envRel)

	res, err := s.resolveUserPath(user.Username, envRel, false)
	if err != nil {
		return DomainEnvResponse{}, err
	}

	root, err := openUserRoot(res.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return DomainEnvResponse{Path: displayPath, Exists: false}, nil
		}
		return DomainEnvResponse{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	dirExists, err := verifyDomainPublicDirInRoot(root, domain.Subdomain, pubRel)
	if err != nil {
		return DomainEnvResponse{}, err
	}
	if !dirExists {
		return DomainEnvResponse{Path: displayPath, Exists: false}, nil
	}

	exists, content, size, err := readRegularTextFileInRoot(root, envRel, MaxDomainEnvBytes)
	if err != nil {
		return DomainEnvResponse{}, err
	}

	resp := DomainEnvResponse{
		Path:    displayPath,
		Exists:  exists,
		Content: content,
		Size:    size,
	}

	for _, candidate := range []string{".env.example", "env"} {
		if ok, starter := readOptionalStarterEnvInRoot(root, pubRel+"/"+candidate, MaxDomainEnvBytes); ok {
			resp.ExampleExists = true
			resp.ExampleFilename = candidate
			resp.ExampleContent = starter
			break
		}
	}

	return resp, nil
}

func (s *PanelService) SaveDomainEnv(ctx context.Context, user store.User, domainID int64, input SaveDomainEnvInput, ip string) (SaveDomainEnvResult, error) {
	if user.Plan == nil {
		return SaveDomainEnvResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}

	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return SaveDomainEnvResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return SaveDomainEnvResult{}, err
	}
	if err := executor.ValidateSubdomain(domain.Subdomain); err != nil {
		return SaveDomainEnvResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}

	normalized, lineCount, err := validateDomainEnvContent(input.Content)
	if err != nil {
		return SaveDomainEnvResult{}, err
	}

	pubRel := domain.Subdomain + "/public_html"
	envRel := pubRel + "/.env"
	displayPath := apiDisplayPath(envRel)

	res, err := s.resolveUserPath(user.Username, envRel, false)
	if err != nil {
		return SaveDomainEnvResult{}, err
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return SaveDomainEnvResult{}, lockErr
	}
	defer releaseFileLock()

	root, err := openUserRoot(res.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return SaveDomainEnvResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Direktori situs tidak ditemukan.")
		}
		return SaveDomainEnvResult{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	dirExists, err := verifyDomainPublicDirInRoot(root, domain.Subdomain, pubRel)
	if err != nil {
		return SaveDomainEnvResult{}, err
	}
	if !dirExists {
		return SaveDomainEnvResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Direktori public_html tidak ditemukan.")
	}

	var existingSize int64
	if info, lerr := root.Lstat(envRel); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return SaveDomainEnvResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if !info.Mode().IsRegular() {
			return SaveDomainEnvResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target .env must be a regular file")
		}
		existingSize = info.Size()
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return SaveDomainEnvResult{}, fmt.Errorf("stat target .env: %w", lerr)
	}

	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return SaveDomainEnvResult{}, err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	projected := usedBytes - existingSize + int64(len(normalized))
	if projected > quotaBytes {
		return SaveDomainEnvResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	if _, err := atomicWriteInRootWithMode(root, envRel, domainEnvFileMode, func(dst *os.File) error {
		if _, writeErr := dst.WriteString(normalized); writeErr != nil {
			return fmt.Errorf("write file %s: %w", envRel, writeErr)
		}
		return nil
	}); err != nil {
		return SaveDomainEnvResult{}, err
	}

	details := fmt.Sprintf("subdomain=%s lines=%d", domain.Subdomain, lineCount)
	if err := s.recordAudit(ctx, user.ID, "domain.env_updated", "domain", domain.ID, details, ip); err != nil {
		return SaveDomainEnvResult{}, err
	}

	return SaveDomainEnvResult{
		Path:  displayPath,
		Size:  len(normalized),
		Lines: lineCount,
	}, nil
}
