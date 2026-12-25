package service

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

const (
	MaxEditableFileBytes = 1 << 20
	MaxUploadCapMB       = 95
	maxZipEntries        = 5000
	maxErrorLogReadBytes = 512 * 1024
	DefaultErrorLogLines = 200
	MaxErrorLogLines     = 500
	maxLogQueryChars     = 200
	atomicTempPrefix     = ".hostpanel-tmp-"
	atomicTempAttempts   = 8
)

type FileEntry struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Type    string `json:"type"`
	Size    int64  `json:"size"`
	ModTime string `json:"mod_time"`
}

type FileListResponse struct {
	Path    string      `json:"path"`
	Entries []FileEntry `json:"entries"`
}

type FileContentResponse struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Size    int    `json:"size"`
}

type SaveFileContentInput struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type CreateDirInput struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

type RenameFileInput struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type BulkMoveInput struct {
	Paths   []string `json:"paths"`
	DestDir string   `json:"dest_dir"`
}

type BulkCopyInput struct {
	Paths   []string `json:"paths"`
	DestDir string   `json:"dest_dir"`
}

type BulkCopyResult struct {
	Copied int      `json:"copied"`
	Paths  []string `json:"paths"`
}

type BulkDeleteInput struct {
	Paths []string `json:"paths"`
}

type ExtractArchiveInput struct {
	ZipPath string `json:"zip_path"`
	DestDir string `json:"dest_dir"`
}

type ExtractResult struct {
	DestDir        string `json:"dest_dir"`
	FilesExtracted int    `json:"files_extracted"`
	BytesExtracted int64  `json:"bytes_extracted"`
}

type CompressFilesInput struct {
	Paths       []string `json:"paths"`
	DestDir     string   `json:"dest_dir"`
	ArchiveName string   `json:"archive_name"`
}

type CompressResult struct {
	Path          string `json:"path"`
	Name          string `json:"name"`
	Size          int64  `json:"size"`
	FilesArchived int    `json:"files_archived"`
}

type UploadResult struct {
	Path  string      `json:"path"`
	Files []FileEntry `json:"files"`
}

type LogQuery struct {
	Type      string
	Subdomain string
	Lines     int
	Query     string
	Level     string
	Status    string
}

type ErrorLogResponse struct {
	Type         string   `json:"type"`
	Subdomain    string   `json:"subdomain,omitempty"`
	Source       string   `json:"source"`
	Lines        []string `json:"lines"`
	Content      string   `json:"content"`
	Exists       bool     `json:"exists"`
	Available    bool     `json:"available"`
	Truncated    bool     `json:"truncated"`
	TotalMatched int      `json:"total_matched"`
	MaxReadBytes int      `json:"max_read_bytes"`
}

type SFTPResetResult struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
}

type resolvedUserPath struct {
	userRoot string
	relSlash string
	absPath  string
}

func (s *PanelService) resolveUserPath(username, rawRel string, allowRoot bool) (resolvedUserPath, error) {
	if err := executor.ValidateUsername(username); err != nil {
		return resolvedUserPath{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}
	if strings.ContainsRune(rawRel, 0) || strings.ContainsRune(rawRel, '\\') {
		return resolvedUserPath{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Path contains invalid characters")
	}

	segments, err := parseCleanRelSegments(rawRel)
	if err != nil {
		return resolvedUserPath{}, err
	}
	if len(segments) == 0 && !allowRoot {
		return resolvedUserPath{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target path must not be root")
	}
	if len(segments) > 0 && (segments[0] == ".logs" || segments[0] == ".tmp") {
		return resolvedUserPath{}, newAppError(http.StatusForbidden, "PATH_FORBIDDEN", "Access to internal directory is forbidden")
	}

	userRoot, err := s.resolveVerifiedUserRoot(username)
	if err != nil {
		return resolvedUserPath{}, err
	}

	cur := userRoot
	for _, seg := range segments {
		cur = filepath.Join(cur, seg)
		info, lerr := os.Lstat(cur)
		if lerr == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				return resolvedUserPath{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
			}
			continue
		}
		if !errors.Is(lerr, os.ErrNotExist) {
			return resolvedUserPath{}, fmt.Errorf("stat path component: %w", lerr)
		}
	}

	relSlash := strings.Join(segments, "/")
	absPath := userRoot
	if relSlash != "" {
		absPath = filepath.Join(userRoot, filepath.FromSlash(relSlash))
	}
	if absPath != userRoot && !strings.HasPrefix(absPath, userRoot+string(os.PathSeparator)) {
		return resolvedUserPath{}, newAppError(http.StatusForbidden, "PATH_FORBIDDEN", "Path escapes user home directory")
	}

	if err := verifyDeepestAncestorContainment(userRoot, absPath); err != nil {
		return resolvedUserPath{}, err
	}

	return resolvedUserPath{
		userRoot: userRoot,
		relSlash: relSlash,
		absPath:  absPath,
	}, nil
}

func (s *PanelService) resolveVerifiedUserRoot(username string) (string, error) {
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return "", fmt.Errorf("resolve data dir: %w", err)
	}
	if realBase, evalErr := filepath.EvalSymlinks(baseDir); evalErr == nil {
		baseDir = realBase
	} else if !errors.Is(evalErr, os.ErrNotExist) {
		return "", fmt.Errorf("resolve data dir symlinks: %w", evalErr)
	}

	userRoot := filepath.Join(baseDir, username)
	if !strings.HasPrefix(userRoot, baseDir+string(os.PathSeparator)) {
		return "", newAppError(http.StatusForbidden, "PATH_FORBIDDEN", "User root escapes data directory")
	}
	if info, lerr := os.Lstat(userRoot); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return "", newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "User home directory cannot be a symlink")
		}
		realRoot, evalErr := filepath.EvalSymlinks(userRoot)
		if evalErr != nil {
			return "", fmt.Errorf("resolve user root symlinks: %w", evalErr)
		}
		if realRoot != userRoot {
			return "", newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "User home directory resolves outside sandbox")
		}
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return "", fmt.Errorf("stat user root: %w", lerr)
	}

	return userRoot, nil
}

func parseCleanRelSegments(rawRel string) ([]string, error) {
	trimmed := strings.TrimSpace(rawRel)
	trimmed = strings.Trim(trimmed, "/")
	if trimmed == "" || trimmed == "." {
		return nil, nil
	}

	rawSegs := strings.Split(trimmed, "/")
	segments := make([]string, 0, len(rawSegs))
	for _, seg := range rawSegs {
		if seg == "" || seg == "." {
			continue
		}
		if seg == ".." {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Path traversal is not allowed")
		}
		segments = append(segments, seg)
	}
	return segments, nil
}

func verifyDeepestAncestorContainment(userRoot, absPath string) error {
	probe := absPath
	for {
		resolved, err := filepath.EvalSymlinks(probe)
		if err == nil {
			if resolved != userRoot && !strings.HasPrefix(resolved, userRoot+string(os.PathSeparator)) {
				return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Resolved path escapes user home directory")
			}
			return nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("verify path containment: %w", err)
		}
		if probe == userRoot {
			return nil
		}
		parent := filepath.Dir(probe)
		if parent == probe {
			return newAppError(http.StatusForbidden, "PATH_FORBIDDEN", "Path escapes user home directory")
		}
		probe = parent
	}
}

func openUserRoot(userRoot string, createIfMissing bool) (*os.Root, error) {
	if createIfMissing {
		if err := os.MkdirAll(userRoot, 0o750); err != nil {
			return nil, fmt.Errorf("create user root: %w", err)
		}
	}
	root, err := os.OpenRoot(userRoot)
	if err != nil {
		return nil, err
	}
	return root, nil
}

func closeRoot(root *os.Root) {
	if err := root.Close(); err != nil {
		slog.Warn("failed to close os.Root", "error", err)
	}
}

func rootRel(relSlash string) string {
	if relSlash == "" {
		return "."
	}
	return relSlash
}

func apiDisplayPath(relSlash string) string {
	if relSlash == "" {
		return "/"
	}
	return "/" + relSlash
}

func (s *PanelService) ListFiles(_ context.Context, user store.User, rawPath string) (FileListResponse, error) {
	res, err := s.resolveUserPath(user.Username, rawPath, true)
	if err != nil {
		return FileListResponse{}, err
	}

	root, err := openUserRoot(res.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) && res.relSlash == "" {
			return FileListResponse{Path: "/", Entries: []FileEntry{}}, nil
		}
		if errors.Is(err, os.ErrNotExist) {
			return FileListResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Directory not found")
		}
		return FileListResponse{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	targetRel := rootRel(res.relSlash)
	info, err := root.Lstat(targetRel)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return FileListResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Directory not found")
		}
		return FileListResponse{}, fmt.Errorf("stat directory: %w", err)
	}
	if !info.IsDir() {
		return FileListResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Path is not a directory")
	}

	dirEntries, err := fs.ReadDir(root.FS(), targetRel)
	if err != nil {
		return FileListResponse{}, fmt.Errorf("read directory: %w", err)
	}

	entries := make([]FileEntry, 0, len(dirEntries))
	for _, de := range dirEntries {
		name := de.Name()
		if res.relSlash == "" && (name == ".logs" || name == ".tmp") {
			continue
		}
		if de.Type()&os.ModeSymlink != 0 {
			continue
		}
		entryRel := path.Join(res.relSlash, name)
		if res.relSlash == "" {
			entryRel = name
		}
		entryInfo, lerr := root.Lstat(entryRel)
		if lerr != nil || entryInfo.Mode()&os.ModeSymlink != 0 {
			continue
		}
		entryType := "file"
		size := entryInfo.Size()
		if entryInfo.IsDir() {
			entryType = "dir"
			size = 0
		}
		entries = append(entries, FileEntry{
			Name:    name,
			Path:    apiDisplayPath(entryRel),
			Type:    entryType,
			Size:    size,
			ModTime: entryInfo.ModTime().UTC().Format(time.RFC3339),
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Type != entries[j].Type {
			return entries[i].Type == "dir"
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})

	return FileListResponse{
		Path:    apiDisplayPath(res.relSlash),
		Entries: entries,
	}, nil
}

func (s *PanelService) GetFileContent(_ context.Context, user store.User, rawPath string) (resp FileContentResponse, retErr error) {
	res, err := s.resolveUserPath(user.Username, rawPath, false)
	if err != nil {
		return FileContentResponse{}, err
	}

	root, err := openUserRoot(res.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return FileContentResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "File not found")
		}
		return FileContentResponse{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	info, err := root.Lstat(res.relSlash)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return FileContentResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "File not found")
		}
		return FileContentResponse{}, fmt.Errorf("stat file: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return FileContentResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if info.IsDir() {
		return FileContentResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot edit a directory")
	}
	if !info.Mode().IsRegular() {
		return FileContentResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files can be opened")
	}
	if info.Size() > MaxEditableFileBytes {
		return FileContentResponse{}, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "File exceeds 1 MB editable limit")
	}

	f, err := root.Open(res.relSlash)
	if err != nil {
		return FileContentResponse{}, fmt.Errorf("open file: %w", err)
	}
	defer func() {
		if closeErr := f.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close file: %w", closeErr)
		}
	}()

	data, err := io.ReadAll(io.LimitReader(f, MaxEditableFileBytes+1))
	if err != nil {
		return FileContentResponse{}, fmt.Errorf("read file: %w", err)
	}
	if len(data) > MaxEditableFileBytes {
		return FileContentResponse{}, newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "File exceeds 1 MB editable limit")
	}
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return FileContentResponse{}, newAppError(http.StatusUnprocessableEntity, "BINARY_FILE", "File is binary or not valid UTF-8")
	}

	return FileContentResponse{
		Path:    apiDisplayPath(res.relSlash),
		Content: string(data),
		Size:    len(data),
	}, nil
}

func (s *PanelService) SaveFileContent(ctx context.Context, user store.User, input SaveFileContentInput, ip string) (int, string, error) {
	if user.Plan == nil {
		return 0, "", newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}
	if len(input.Content) > MaxEditableFileBytes {
		return 0, "", newAppError(http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Content exceeds 1 MB editable limit")
	}
	if strings.IndexByte(input.Content, 0) >= 0 || !utf8.ValidString(input.Content) {
		return 0, "", newAppError(http.StatusUnprocessableEntity, "BINARY_FILE", "Content must be valid UTF-8 text")
	}

	res, err := s.resolveUserPath(user.Username, input.Path, false)
	if err != nil {
		return 0, "", err
	}

	root, err := openUserRoot(res.userRoot, true)
	if err != nil {
		return 0, "", fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	parentRel := rootRel(path.Dir(res.relSlash))
	if path.Dir(res.relSlash) == "." {
		parentRel = "."
	}
	parentInfo, err := root.Lstat(parentRel)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, "", newAppError(http.StatusNotFound, "NOT_FOUND", "Parent directory not found")
		}
		return 0, "", fmt.Errorf("stat parent directory: %w", err)
	}
	if parentInfo.Mode()&os.ModeSymlink != 0 {
		return 0, "", newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !parentInfo.IsDir() {
		return 0, "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Parent path is not a directory")
	}

	var existingSize int64
	if info, lerr := root.Lstat(res.relSlash); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return 0, "", newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if info.IsDir() {
			return 0, "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target path is a directory")
		}
		existingSize = info.Size()
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return 0, "", fmt.Errorf("stat target file: %w", lerr)
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return 0, "", lockErr
	}
	defer releaseFileLock()

	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return 0, "", err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	projected := usedBytes - existingSize + int64(len(input.Content))
	if projected > quotaBytes {
		return 0, "", newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	if _, err := atomicWriteInRoot(root, res.relSlash, func(dst *os.File) error {
		if _, writeErr := dst.WriteString(input.Content); writeErr != nil {
			return fmt.Errorf("write file %s: %w", res.relSlash, writeErr)
		}
		return nil
	}); err != nil {
		return 0, "", err
	}

	displayPath := apiDisplayPath(res.relSlash)
	return len(input.Content), displayPath, nil
}

func (s *PanelService) CreateDir(ctx context.Context, user store.User, input CreateDirInput, ip string) (FileEntry, error) {
	name := strings.TrimSpace(input.Name)
	if err := validateEntryName(name); err != nil {
		return FileEntry{}, err
	}

	parentRes, err := s.resolveUserPath(user.Username, input.Path, true)
	if err != nil {
		return FileEntry{}, err
	}
	combinedRel := name
	if parentRes.relSlash != "" {
		combinedRel = parentRes.relSlash + "/" + name
	}
	targetRes, err := s.resolveUserPath(user.Username, combinedRel, false)
	if err != nil {
		return FileEntry{}, err
	}

	root, err := openUserRoot(targetRes.userRoot, true)
	if err != nil {
		return FileEntry{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	parentInfo, err := root.Lstat(rootRel(parentRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return FileEntry{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Parent directory not found")
		}
		return FileEntry{}, fmt.Errorf("stat parent directory: %w", err)
	}
	if !parentInfo.IsDir() {
		return FileEntry{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Parent path is not a directory")
	}

	if _, lerr := root.Lstat(targetRes.relSlash); lerr == nil {
		return FileEntry{}, newAppError(http.StatusConflict, "CONFLICT", "A file or folder with that name already exists")
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return FileEntry{}, fmt.Errorf("check destination directory: %w", lerr)
	}

	// #nosec G301 -- 0770 is required for shared hostpanel group/ACL access with LXD client user (other bits are 0)
	if err := root.Mkdir(targetRes.relSlash, 0o770); err != nil {
		return FileEntry{}, fmt.Errorf("create directory %s: %w", targetRes.relSlash, err)
	}
	info, err := root.Lstat(targetRes.relSlash)
	if err != nil {
		return FileEntry{}, fmt.Errorf("stat created directory: %w", err)
	}

	displayPath := apiDisplayPath(targetRes.relSlash)
	if err := s.recordAuditWithType(ctx, user.ID, "file.mkdir", "file", displayPath, "", ip); err != nil {
		return FileEntry{}, err
	}
	return FileEntry{
		Name:    name,
		Path:    displayPath,
		Type:    "dir",
		Size:    0,
		ModTime: info.ModTime().UTC().Format(time.RFC3339),
	}, nil
}

func (s *PanelService) RenameFile(ctx context.Context, user store.User, input RenameFileInput, ip string) (string, error) {
	srcRes, err := s.resolveUserPath(user.Username, input.From, false)
	if err != nil {
		return "", err
	}
	dstRes, err := s.resolveUserPath(user.Username, input.To, false)
	if err != nil {
		return "", err
	}

	root, err := openUserRoot(srcRes.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", newAppError(http.StatusNotFound, "NOT_FOUND", "Source path not found")
		}
		return "", fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	if err := s.moveEntry(root, srcRes.relSlash, dstRes.relSlash); err != nil {
		return "", err
	}

	dstDisplay := apiDisplayPath(dstRes.relSlash)
	details := fmt.Sprintf("from=%s to=%s", apiDisplayPath(srcRes.relSlash), dstDisplay)
	if err := s.recordAuditWithType(ctx, user.ID, "file.rename", "file", dstDisplay, details, ip); err != nil {
		return "", err
	}
	return dstDisplay, nil
}

func (s *PanelService) BulkMoveFiles(ctx context.Context, user store.User, input BulkMoveInput, ip string) (int, error) {
	if len(input.Paths) == 0 {
		return 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "At least one path is required")
	}
	destRes, err := s.resolveUserPath(user.Username, input.DestDir, true)
	if err != nil {
		return 0, err
	}

	root, err := openUserRoot(destRes.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return 0, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	destInfo, err := root.Lstat(rootRel(destRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return 0, fmt.Errorf("stat destination directory: %w", err)
	}
	if !destInfo.IsDir() {
		return 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Destination must be a directory")
	}

	type movePair struct {
		src string
		dst string
	}
	pairs := make([]movePair, 0, len(input.Paths))
	seenDst := make(map[string]struct{}, len(input.Paths))

	for _, rawSrc := range input.Paths {
		srcRes, rerr := s.resolveUserPath(user.Username, rawSrc, false)
		if rerr != nil {
			return 0, rerr
		}
		baseName := path.Base(srcRes.relSlash)
		dstRel := baseName
		if destRes.relSlash != "" {
			dstRel = destRes.relSlash + "/" + baseName
		}
		dstRes, derr := s.resolveUserPath(user.Username, dstRel, false)
		if derr != nil {
			return 0, derr
		}
		if _, dup := seenDst[dstRes.relSlash]; dup {
			return 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate target path %q", apiDisplayPath(dstRes.relSlash)))
		}
		seenDst[dstRes.relSlash] = struct{}{}
		if err := validateMovePair(root, srcRes.relSlash, dstRes.relSlash); err != nil {
			return 0, err
		}
		pairs = append(pairs, movePair{src: srcRes.relSlash, dst: dstRes.relSlash})
	}

	for _, pair := range pairs {
		if err := root.Rename(pair.src, pair.dst); err != nil {
			return 0, fmt.Errorf("move %s to %s: %w", pair.src, pair.dst, err)
		}
	}

	details := fmt.Sprintf("count=%d dest=%s", len(pairs), apiDisplayPath(destRes.relSlash))
	if err := s.recordAuditWithType(ctx, user.ID, "file.move", "file", apiDisplayPath(destRes.relSlash), details, ip); err != nil {
		return 0, err
	}
	return len(pairs), nil
}

func (s *PanelService) moveEntry(root *os.Root, srcRel, dstRel string) error {
	if err := validateMovePair(root, srcRel, dstRel); err != nil {
		return err
	}
	if err := root.Rename(srcRel, dstRel); err != nil {
		return fmt.Errorf("rename %s to %s: %w", srcRel, dstRel, err)
	}
	return nil
}

func validateMovePair(root *os.Root, srcRel, dstRel string) error {
	srcInfo, err := root.Lstat(srcRel)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", fmt.Sprintf("Source %q not found", apiDisplayPath(srcRel)))
		}
		return fmt.Errorf("stat source %s: %w", srcRel, err)
	}
	if srcInfo.Mode()&os.ModeSymlink != 0 {
		return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if srcRel == dstRel {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Source and destination are identical")
	}
	if srcInfo.IsDir() && strings.HasPrefix(dstRel, srcRel+"/") {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot move a directory into itself")
	}

	dstParent := path.Dir(dstRel)
	if dstParent == "." {
		dstParent = ""
	}
	parentInfo, err := root.Lstat(rootRel(dstParent))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Destination parent directory not found")
		}
		return fmt.Errorf("stat destination parent: %w", err)
	}
	if parentInfo.Mode()&os.ModeSymlink != 0 {
		return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !parentInfo.IsDir() {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Destination parent is not a directory")
	}

	if _, err := root.Lstat(dstRel); err == nil {
		return newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("Destination %q already exists", apiDisplayPath(dstRel)))
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("stat destination: %w", err)
	}
	return nil
}

func (s *PanelService) DeleteFiles(ctx context.Context, user store.User, paths []string, ip string) (int, error) {
	if len(paths) == 0 {
		return 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "At least one path is required")
	}

	resolved := make([]resolvedUserPath, 0, len(paths))
	for _, rawPath := range paths {
		res, err := s.resolveUserPath(user.Username, rawPath, false)
		if err != nil {
			return 0, err
		}
		resolved = append(resolved, res)
	}

	root, err := openUserRoot(resolved[0].userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, newAppError(http.StatusNotFound, "NOT_FOUND", "Path not found")
		}
		return 0, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	for _, res := range resolved {
		info, lerr := root.Lstat(res.relSlash)
		if lerr != nil {
			if errors.Is(lerr, os.ErrNotExist) {
				return 0, newAppError(http.StatusNotFound, "NOT_FOUND", fmt.Sprintf("Path %q not found", apiDisplayPath(res.relSlash)))
			}
			return 0, fmt.Errorf("stat path for delete: %w", lerr)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return 0, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
	}

	for _, res := range resolved {
		if err := root.RemoveAll(res.relSlash); err != nil {
			return 0, fmt.Errorf("delete %s: %w", res.relSlash, err)
		}
	}

	targetSummary := apiDisplayPath(resolved[0].relSlash)
	if len(resolved) > 1 {
		targetSummary = fmt.Sprintf("%d items", len(resolved))
	}
	if err := s.recordAuditWithType(ctx, user.ID, "file.delete", "file", targetSummary, fmt.Sprintf("count=%d", len(resolved)), ip); err != nil {
		return 0, err
	}
	return len(resolved), nil
}

func EffectiveMaxUploadMB(plan *store.Plan) int {
	if plan == nil || plan.MaxUploadMB <= 0 {
		return 0
	}
	if plan.MaxUploadMB > MaxUploadCapMB {
		return MaxUploadCapMB
	}
	return plan.MaxUploadMB
}

func (s *PanelService) UploadFiles(ctx context.Context, user store.User, rawDir string, fileHeaders []*multipart.FileHeader, ip string) (UploadResult, error) {
	if user.Plan == nil {
		return UploadResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}
	maxUploadMB := EffectiveMaxUploadMB(user.Plan)
	if maxUploadMB <= 0 {
		return UploadResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "Uploads are not permitted on current plan")
	}
	if len(fileHeaders) == 0 {
		return UploadResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "At least one file is required")
	}

	dirRes, err := s.resolveUserPath(user.Username, rawDir, true)
	if err != nil {
		return UploadResult{}, err
	}

	root, err := openUserRoot(dirRes.userRoot, true)
	if err != nil {
		return UploadResult{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	dirInfo, err := root.Lstat(rootRel(dirRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return UploadResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Target directory not found")
		}
		return UploadResult{}, fmt.Errorf("stat upload directory: %w", err)
	}
	if !dirInfo.IsDir() {
		return UploadResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Upload path is not a directory")
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return UploadResult{}, lockErr
	}
	defer releaseFileLock()

	maxUploadBytes := int64(maxUploadMB) * 1024 * 1024
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return UploadResult{}, err
	}

	type uploadTarget struct {
		fh       *multipart.FileHeader
		name     string
		relSlash string
		oldSize  int64
		existed  bool
	}
	targets := make([]uploadTarget, 0, len(fileHeaders))
	seenTargets := make(map[string]struct{}, len(fileHeaders))
	var declaredTotal int64
	var existingReclaimed int64

	for _, fh := range fileHeaders {
		base := strings.TrimSpace(filepath.Base(strings.ReplaceAll(fh.Filename, "\\", "/")))
		if validateErr := validateEntryName(base); validateErr != nil {
			return UploadResult{}, validateErr
		}
		targetRel := base
		if dirRes.relSlash != "" {
			targetRel = dirRes.relSlash + "/" + base
		}
		targetRes, rerr := s.resolveUserPath(user.Username, targetRel, false)
		if rerr != nil {
			return UploadResult{}, rerr
		}
		if _, dup := seenTargets[targetRes.relSlash]; dup {
			return UploadResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate upload target %q", apiDisplayPath(targetRes.relSlash)))
		}
		seenTargets[targetRes.relSlash] = struct{}{}

		var oldSize int64
		var existed bool
		if existingInfo, lerr := root.Lstat(targetRes.relSlash); lerr == nil {
			if existingInfo.Mode()&os.ModeSymlink != 0 {
				return UploadResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
			}
			if existingInfo.IsDir() {
				return UploadResult{}, newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("%q is an existing directory", base))
			}
			oldSize = existingInfo.Size()
			existed = true
			existingReclaimed += oldSize
		} else if !errors.Is(lerr, os.ErrNotExist) {
			return UploadResult{}, fmt.Errorf("stat upload target: %w", lerr)
		}

		if fh.Size > 0 {
			declaredTotal += fh.Size
		}
		targets = append(targets, uploadTarget{
			fh:       fh,
			name:     base,
			relSlash: targetRes.relSlash,
			oldSize:  oldSize,
			existed:  existed,
		})
	}

	if declaredTotal > maxUploadBytes {
		return UploadResult{}, newAppError(http.StatusRequestEntityTooLarge, "UPLOAD_TOO_LARGE", fmt.Sprintf("Upload exceeds %d MB limit", maxUploadMB))
	}
	if usedBytes-existingReclaimed+declaredTotal > quotaBytes {
		return UploadResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	createdNew := make([]string, 0, len(targets))
	uploaded := make([]FileEntry, 0, len(targets))
	var batchWritten int64
	rollbackCreated := func() {
		for _, rel := range createdNew {
			if rmErr := root.Remove(rel); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("rollback uploaded file failed", "path", rel, "error", rmErr)
			}
		}
	}

	for _, t := range targets {
		remainingUpload := maxUploadBytes - batchWritten
		remainingQuota := quotaBytes - (usedBytes - existingReclaimed + batchWritten)
		streamLimit := remainingUpload
		if remainingQuota < streamLimit {
			streamLimit = remainingQuota
		}
		if streamLimit < 0 {
			rollbackCreated()
			return UploadResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
		}

		written, modTime, copyErr := writeMultipartTarget(root, t.fh, t.relSlash, streamLimit, maxUploadBytes-batchWritten < remainingQuota)
		if copyErr != nil {
			if !t.existed {
				createdNew = append(createdNew, t.relSlash)
			}
			rollbackCreated()
			return UploadResult{}, copyErr
		}
		if !t.existed {
			createdNew = append(createdNew, t.relSlash)
		}
		batchWritten += written
		uploaded = append(uploaded, FileEntry{
			Name:    t.name,
			Path:    apiDisplayPath(t.relSlash),
			Type:    "file",
			Size:    written,
			ModTime: modTime.UTC().Format(time.RFC3339),
		})
	}

	dirDisplay := apiDisplayPath(dirRes.relSlash)
	details := fmt.Sprintf("count=%d bytes=%d", len(uploaded), batchWritten)
	if err := s.recordAuditWithType(ctx, user.ID, "file.upload", "file", dirDisplay, details, ip); err != nil {
		return UploadResult{}, err
	}
	return UploadResult{Path: dirDisplay, Files: uploaded}, nil
}

func atomicWriteInRoot(root *os.Root, targetRel string, writeFn func(dst *os.File) error) (os.FileInfo, error) {
	return atomicWriteInRootWithMode(root, targetRel, 0o660, writeFn)
}

func atomicWriteInRootWithMode(root *os.Root, targetRel string, mode os.FileMode, writeFn func(dst *os.File) error) (os.FileInfo, error) {
	if info, lerr := root.Lstat(targetRel); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if info.IsDir() {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target path is a directory")
		}
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return nil, fmt.Errorf("stat target file %s: %w", targetRel, lerr)
	}

	parentDir := path.Dir(targetRel)
	var (
		tmpRel  string
		tmpFile *os.File
	)
	for range atomicTempAttempts {
		var randBuf [12]byte
		if _, err := rand.Read(randBuf[:]); err != nil {
			return nil, fmt.Errorf("generate temp filename: %w", err)
		}
		tmpName := atomicTempPrefix + hex.EncodeToString(randBuf[:])
		if parentDir == "." || parentDir == "" {
			tmpRel = tmpName
		} else {
			tmpRel = parentDir + "/" + tmpName
		}
		// #nosec G302 -- 0660/0640 is required for shared hostpanel group/ACL access with LXD client user (other bits are 0)
		f, openErr := root.OpenFile(tmpRel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if openErr == nil {
			tmpFile = f
			break
		}
		if errors.Is(openErr, os.ErrExist) {
			continue
		}
		return nil, fmt.Errorf("create temp file %s: %w", tmpRel, openErr)
	}
	if tmpFile == nil {
		return nil, fmt.Errorf("unable to create unique temp file for %s", targetRel)
	}

	committed := false
	defer func() {
		if !committed {
			if rmErr := root.Remove(tmpRel); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("cleanup temp file failed", "path", tmpRel, "error", rmErr)
			}
		}
	}()

	if writeErr := writeFn(tmpFile); writeErr != nil {
		if closeErr := tmpFile.Close(); closeErr != nil {
			slog.Warn("close temp file after write error failed", "path", tmpRel, "error", closeErr)
		}
		return nil, writeErr
	}
	if mode == 0o640 {
		// #nosec G302 -- 0640 is required for shared hostpanel group read access with LXD client user (other bits are 0)
		if chmodErr := tmpFile.Chmod(0o640); chmodErr != nil {
			if closeErr := tmpFile.Close(); closeErr != nil {
				slog.Warn("close temp file after chmod error failed", "path", tmpRel, "error", closeErr)
			}
			return nil, fmt.Errorf("chmod temp file %s: %w", tmpRel, chmodErr)
		}
	}
	if closeErr := tmpFile.Close(); closeErr != nil {
		return nil, fmt.Errorf("close temp file %s: %w", tmpRel, closeErr)
	}

	if info, lerr := root.Lstat(targetRel); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if info.IsDir() {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target path is a directory")
		}
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return nil, fmt.Errorf("re-stat target file %s: %w", targetRel, lerr)
	}

	if err := root.Rename(tmpRel, targetRel); err != nil {
		return nil, fmt.Errorf("replace file %s: %w", targetRel, err)
	}
	committed = true

	info, err := root.Lstat(targetRel)
	if err != nil {
		return nil, fmt.Errorf("stat replaced file %s: %w", targetRel, err)
	}
	return info, nil
}

func writeMultipartTarget(root *os.Root, fh *multipart.FileHeader, relSlash string, streamLimit int64, uploadLimitStricter bool) (written int64, modTime time.Time, retErr error) {
	src, err := fh.Open()
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("open multipart file: %w", err)
	}
	defer func() {
		if closeErr := src.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close multipart source: %w", closeErr)
		}
	}()

	var n int64
	info, err := atomicWriteInRoot(root, relSlash, func(dst *os.File) error {
		copied, copyErr := io.Copy(dst, io.LimitReader(src, streamLimit+1))
		if copyErr != nil {
			return fmt.Errorf("write uploaded file: %w", copyErr)
		}
		if copied > streamLimit {
			if uploadLimitStricter {
				return newAppError(http.StatusRequestEntityTooLarge, "UPLOAD_TOO_LARGE", "Upload exceeds plan upload limit")
			}
			return newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", "Upload exceeds remaining disk quota")
		}
		n = copied
		return nil
	})
	if err != nil {
		return 0, time.Time{}, err
	}
	return n, info.ModTime(), nil
}

func (s *PanelService) ExtractArchive(ctx context.Context, user store.User, input ExtractArchiveInput, ip string) (resOut ExtractResult, retErr error) {
	if user.Plan == nil {
		return ExtractResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}

	zipRes, err := s.resolveUserPath(user.Username, input.ZipPath, false)
	if err != nil {
		return ExtractResult{}, err
	}
	destInput := input.DestDir
	if strings.TrimSpace(destInput) == "" {
		destInput = "/"
	}
	destRes, err := s.resolveUserPath(user.Username, destInput, true)
	if err != nil {
		return ExtractResult{}, err
	}

	root, err := openUserRoot(zipRes.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ExtractResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "ZIP archive not found")
		}
		return ExtractResult{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	zipInfo, err := root.Lstat(zipRes.relSlash)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ExtractResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "ZIP archive not found")
		}
		return ExtractResult{}, fmt.Errorf("stat zip archive: %w", err)
	}
	if zipInfo.Mode()&os.ModeSymlink != 0 {
		return ExtractResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if zipInfo.IsDir() {
		return ExtractResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "zip_path must point to a file")
	}
	if !zipInfo.Mode().IsRegular() {
		return ExtractResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "zip_path must point to a regular file")
	}

	destInfo, err := root.Lstat(rootRel(destRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ExtractResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return ExtractResult{}, fmt.Errorf("stat destination directory: %w", err)
	}
	if !destInfo.IsDir() {
		return ExtractResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "dest_dir must be a directory")
	}

	zipFile, err := root.Open(zipRes.relSlash)
	if err != nil {
		return ExtractResult{}, fmt.Errorf("open zip archive: %w", err)
	}
	defer func() {
		if closeErr := zipFile.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close zip archive: %w", closeErr)
		}
	}()

	zr, err := zip.NewReader(zipFile, zipInfo.Size())
	if err != nil {
		return ExtractResult{}, newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Invalid or corrupted ZIP archive")
	}
	if len(zr.File) > maxZipEntries {
		return ExtractResult{}, newAppError(http.StatusRequestEntityTooLarge, "ARCHIVE_TOO_LARGE", fmt.Sprintf("ZIP archive exceeds maximum entry count (%d)", maxZipEntries))
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return ExtractResult{}, lockErr
	}
	defer releaseFileLock()

	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return ExtractResult{}, err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	remainingQuota := quotaBytes - usedBytes
	if remainingQuota <= 0 {
		return ExtractResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	planned, err := s.planZipEntries(user.Username, destRes, zr.File, remainingQuota, user.Plan.DiskQuotaMB)
	if err != nil {
		return ExtractResult{}, err
	}

	createdRel, filesExtracted, bytesExtracted, err := extractPlannedEntries(root, planned, remainingQuota, user.Plan.DiskQuotaMB)
	if err != nil {
		for i := len(createdRel) - 1; i >= 0; i-- {
			if rmErr := root.Remove(createdRel[i]); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("rollback zip entry failed", "path", createdRel[i], "error", rmErr)
			}
		}
		return ExtractResult{}, err
	}

	destDisplay := apiDisplayPath(destRes.relSlash)
	details := fmt.Sprintf("zip=%s dest=%s files=%d bytes=%d", apiDisplayPath(zipRes.relSlash), destDisplay, filesExtracted, bytesExtracted)
	if err := s.recordAuditWithType(ctx, user.ID, "file.extract", "file", destDisplay, details, ip); err != nil {
		return ExtractResult{}, err
	}
	return ExtractResult{
		DestDir:        destDisplay,
		FilesExtracted: filesExtracted,
		BytesExtracted: bytesExtracted,
	}, nil
}

type plannedZipEntry struct {
	zf       *zip.File
	relSlash string
	isDir    bool
}

func (s *PanelService) planZipEntries(username string, destRes resolvedUserPath, files []*zip.File, remainingQuota int64, diskQuotaMB int) ([]plannedZipEntry, error) {
	planned := make([]plannedZipEntry, 0, len(files))
	var declaredSum int64

	for _, zf := range files {
		mode := zf.Mode()
		if mode&os.ModeSymlink != 0 {
			return nil, newAppError(http.StatusBadRequest, "ZIP_SYMLINK_FORBIDDEN", fmt.Sprintf("ZIP entry %q is a forbidden symlink", zf.Name))
		}
		if mode&(os.ModeDevice|os.ModeNamedPipe|os.ModeSocket|os.ModeCharDevice) != 0 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("ZIP entry %q has unsupported file type", zf.Name))
		}
		if strings.ContainsRune(zf.Name, 0) || strings.ContainsRune(zf.Name, '\\') || strings.HasPrefix(zf.Name, "/") {
			return nil, newAppError(http.StatusBadRequest, "ZIP_SLIP", fmt.Sprintf("ZIP entry %q has forbidden path", zf.Name))
		}

		segs, err := parseCleanRelSegments(zf.Name)
		if err != nil {
			return nil, newAppError(http.StatusBadRequest, "ZIP_SLIP", fmt.Sprintf("ZIP entry %q escapes destination", zf.Name))
		}
		if len(segs) == 0 {
			continue
		}

		entryRel := strings.Join(segs, "/")
		if destRes.relSlash != "" {
			entryRel = destRes.relSlash + "/" + entryRel
		}
		targetRes, err := s.resolveUserPath(username, entryRel, false)
		if err != nil {
			return nil, err
		}
		if targetRes.absPath != destRes.absPath && !strings.HasPrefix(targetRes.absPath, destRes.absPath+string(os.PathSeparator)) {
			return nil, newAppError(http.StatusBadRequest, "ZIP_SLIP", fmt.Sprintf("ZIP entry %q escapes destination directory", zf.Name))
		}

		info := zf.FileInfo()
		isDir := info.IsDir()
		if !isDir {
			sz := info.Size()
			if sz < 0 || sz > remainingQuota || declaredSum > remainingQuota-sz {
				return nil, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("ZIP archive exceeds remaining disk quota (%d MB limit)", diskQuotaMB))
			}
			declaredSum += sz
		}

		planned = append(planned, plannedZipEntry{
			zf:       zf,
			relSlash: targetRes.relSlash,
			isDir:    isDir,
		})
	}
	return planned, nil
}

func extractPlannedEntries(root *os.Root, entries []plannedZipEntry, remainingQuota int64, diskQuotaMB int) ([]string, int, int64, error) {
	createdRel := make([]string, 0, len(entries))
	var filesExtracted int
	var bytesExtracted int64

	ensureDir := func(dirRel string) error {
		if dirRel == "" || dirRel == "." {
			return nil
		}
		segs := strings.Split(dirRel, "/")
		cur := ""
		for _, seg := range segs {
			if cur == "" {
				cur = seg
			} else {
				cur += "/" + seg
			}
			info, lerr := root.Lstat(cur)
			if lerr == nil {
				if info.Mode()&os.ModeSymlink != 0 {
					return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
				}
				if !info.IsDir() {
					return newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("Path %q exists as a file", apiDisplayPath(cur)))
				}
				continue
			}
			if !errors.Is(lerr, os.ErrNotExist) {
				return fmt.Errorf("stat extract parent %s: %w", cur, lerr)
			}
			// #nosec G301 -- 0770 is required for shared hostpanel group/ACL access with LXD client user (other bits are 0)
			if err := root.Mkdir(cur, 0o770); err != nil {
				return fmt.Errorf("mkdir extract dir %s: %w", cur, err)
			}
			createdRel = append(createdRel, cur)
		}
		return nil
	}

	for _, item := range entries {
		if item.isDir {
			if err := ensureDir(item.relSlash); err != nil {
				return createdRel, filesExtracted, bytesExtracted, err
			}
			continue
		}

		parent := path.Dir(item.relSlash)
		if parent != "." {
			if err := ensureDir(parent); err != nil {
				return createdRel, filesExtracted, bytesExtracted, err
			}
		}

		var existed bool
		if info, lerr := root.Lstat(item.relSlash); lerr == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				return createdRel, filesExtracted, bytesExtracted, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
			}
			if info.IsDir() {
				return createdRel, filesExtracted, bytesExtracted, newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("Cannot overwrite directory %q with file", apiDisplayPath(item.relSlash)))
			}
			existed = true
		} else if !errors.Is(lerr, os.ErrNotExist) {
			return createdRel, filesExtracted, bytesExtracted, fmt.Errorf("stat zip destination: %w", lerr)
		}

		left := remainingQuota - bytesExtracted
		if left < 0 {
			return createdRel, filesExtracted, bytesExtracted, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("ZIP archive exceeds remaining disk quota (%d MB limit)", diskQuotaMB))
		}

		n, writeErr := writeZipEntryFile(root, item.zf, item.relSlash, left, diskQuotaMB)
		if !existed && writeErr == nil {
			createdRel = append(createdRel, item.relSlash)
		}
		if writeErr != nil {
			return createdRel, filesExtracted, bytesExtracted, writeErr
		}
		bytesExtracted += n
		filesExtracted++
	}

	return createdRel, filesExtracted, bytesExtracted, nil
}

func writeZipEntryFile(root *os.Root, zf *zip.File, relSlash string, remainingQuota int64, diskQuotaMB int) (written int64, retErr error) {
	rc, err := zf.Open()
	if err != nil {
		return 0, fmt.Errorf("open zip entry %s: %w", zf.Name, err)
	}
	defer func() {
		if closeErr := rc.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close zip entry %s: %w", zf.Name, closeErr)
		}
	}()

	var n int64
	if _, err := atomicWriteInRoot(root, relSlash, func(dst *os.File) error {
		copied, copyErr := io.Copy(dst, io.LimitReader(rc, remainingQuota+1))
		if copyErr != nil {
			return fmt.Errorf("extract %s: %w", zf.Name, copyErr)
		}
		if copied > remainingQuota {
			return newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("ZIP archive exceeds remaining disk quota (%d MB limit)", diskQuotaMB))
		}
		n = copied
		return nil
	}); err != nil {
		return 0, err
	}
	return n, nil
}

type DownloadFileHandle struct {
	Root       *os.Root
	File       *os.File
	Name       string
	ModTime    time.Time
	IsDir      bool
	zipEntries []rootZipEntry
}

func (d *DownloadFileHandle) Close() error {
	var firstErr error
	if d.File != nil {
		firstErr = d.File.Close()
	}
	if d.Root != nil {
		if err := d.Root.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (d *DownloadFileHandle) WriteZipTo(w io.Writer) error {
	_, err := writeRootZipEntries(d.Root, d.zipEntries, w)
	return err
}

func (s *PanelService) OpenDownloadFile(_ context.Context, user store.User, rawPath string) (*DownloadFileHandle, error) {
	res, err := s.resolveUserPath(user.Username, rawPath, false)
	if err != nil {
		return nil, err
	}

	root, err := openUserRoot(res.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, newAppError(http.StatusNotFound, "NOT_FOUND", "File not found")
		}
		return nil, fmt.Errorf("open user root: %w", err)
	}

	info, err := root.Lstat(res.relSlash)
	if err != nil {
		closeRoot(root)
		if errors.Is(err, os.ErrNotExist) {
			return nil, newAppError(http.StatusNotFound, "NOT_FOUND", "File not found")
		}
		return nil, fmt.Errorf("stat file for download: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		closeRoot(root)
		return nil, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if info.IsDir() {
		entries, walkErr := collectRootZipEntries(root, res.relSlash, path.Base(res.relSlash), 0)
		if walkErr != nil {
			closeRoot(root)
			return nil, walkErr
		}
		return &DownloadFileHandle{
			Root:       root,
			Name:       path.Base(res.relSlash),
			ModTime:    info.ModTime(),
			IsDir:      true,
			zipEntries: entries,
		}, nil
	}
	if !info.Mode().IsRegular() {
		closeRoot(root)
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files can be downloaded")
	}

	f, err := root.Open(res.relSlash)
	if err != nil {
		closeRoot(root)
		return nil, fmt.Errorf("open download file: %w", err)
	}

	return &DownloadFileHandle{
		Root:    root,
		File:    f,
		Name:    path.Base(res.relSlash),
		ModTime: info.ModTime(),
	}, nil
}

type rootZipEntry struct {
	relSlash string
	zipName  string
	isDir    bool
	info     os.FileInfo
}

type quotaWriter struct {
	w           io.Writer
	limit       int64
	written     int64
	diskQuotaMB int
}

func (q *quotaWriter) Write(p []byte) (int, error) {
	if q.written+int64(len(p)) > q.limit {
		return 0, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Compressed archive exceeds remaining disk quota (%d MB limit)", q.diskQuotaMB))
	}
	n, err := q.w.Write(p)
	q.written += int64(n)
	return n, err
}

func walkInRoot(root *os.Root, relPath string, visit func(rel string, info os.FileInfo) error) error {
	info, err := root.Lstat(relPath)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return nil
	}
	if err := visit(relPath, info); err != nil {
		return err
	}
	if !info.IsDir() {
		return nil
	}

	dirFile, err := root.Open(relPath)
	if err != nil {
		return fmt.Errorf("open directory %s: %w", relPath, err)
	}
	entries, readErr := dirFile.ReadDir(-1)
	if closeErr := dirFile.Close(); closeErr != nil {
		slog.Warn("close directory during root walk failed", "path", relPath, "error", closeErr)
	}
	if readErr != nil {
		return fmt.Errorf("read directory %s: %w", relPath, readErr)
	}

	sort.Slice(entries, func(i, j int) bool {
		return entries[i].Name() < entries[j].Name()
	})
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, atomicTempPrefix) {
			continue
		}
		if err := walkInRoot(root, relPath+"/"+name, visit); err != nil {
			return err
		}
	}
	return nil
}

func collectRootZipEntries(root *os.Root, srcRel, zipPrefix string, currentCount int) ([]rootZipEntry, error) {
	var out []rootZipEntry
	err := walkInRoot(root, srcRel, func(rel string, info os.FileInfo) error {
		if currentCount+len(out)+1 > maxZipEntries {
			return newAppError(http.StatusRequestEntityTooLarge, "ARCHIVE_TOO_LARGE", fmt.Sprintf("Archive exceeds maximum entry count (%d)", maxZipEntries))
		}
		zipName := zipPrefix
		if rel != srcRel {
			zipName = zipPrefix + "/" + strings.TrimPrefix(rel, srcRel+"/")
		}
		out = append(out, rootZipEntry{
			relSlash: rel,
			zipName:  zipName,
			isDir:    info.IsDir(),
			info:     info,
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func writeRootZipEntries(root *os.Root, entries []rootZipEntry, dst io.Writer) (filesArchived int, retErr error) {
	zw := zip.NewWriter(dst)
	closed := false
	defer func() {
		if !closed {
			if closeErr := zw.Close(); closeErr != nil && retErr == nil {
				retErr = closeErr
			}
		}
	}()

	for _, entry := range entries {
		info, err := root.Lstat(entry.relSlash)
		if err != nil {
			return filesArchived, fmt.Errorf("stat archive entry %s: %w", entry.relSlash, err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return filesArchived, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if !entry.isDir && !info.Mode().IsRegular() {
			return filesArchived, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files can be archived")
		}
		hdr, err := zip.FileInfoHeader(info)
		if err != nil {
			return filesArchived, fmt.Errorf("build zip header for %s: %w", entry.relSlash, err)
		}
		if entry.isDir {
			hdr.Name = strings.TrimSuffix(entry.zipName, "/") + "/"
			hdr.Method = zip.Store
			if _, err := zw.CreateHeader(hdr); err != nil {
				return filesArchived, fmt.Errorf("write zip dir header %s: %w", entry.zipName, err)
			}
			continue
		}

		hdr.Name = entry.zipName
		hdr.Method = zip.Deflate
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return filesArchived, fmt.Errorf("write zip file header %s: %w", entry.zipName, err)
		}
		f, err := root.Open(entry.relSlash)
		if err != nil {
			return filesArchived, fmt.Errorf("open file for zip %s: %w", entry.relSlash, err)
		}
		_, copyErr := io.Copy(w, f)
		closeErr := f.Close()
		if copyErr != nil {
			return filesArchived, fmt.Errorf("compress %s: %w", entry.relSlash, copyErr)
		}
		if closeErr != nil {
			return filesArchived, fmt.Errorf("close file after zip %s: %w", entry.relSlash, closeErr)
		}
		filesArchived++
	}

	closed = true
	if err := zw.Close(); err != nil {
		return filesArchived, err
	}
	return filesArchived, nil
}

func (s *PanelService) CompressFiles(ctx context.Context, user store.User, input CompressFilesInput, ip string) (CompressResult, error) {
	if user.Plan == nil {
		return CompressResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}
	if len(input.Paths) == 0 {
		return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "At least one path is required")
	}

	archiveName := strings.TrimSpace(input.ArchiveName)
	if err := validateEntryName(archiveName); err != nil {
		return CompressResult{}, err
	}
	if strings.HasPrefix(archiveName, atomicTempPrefix) {
		return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Reserved archive name")
	}
	if !strings.HasSuffix(strings.ToLower(archiveName), ".zip") {
		archiveName += ".zip"
	}
	if strings.EqualFold(archiveName, ".zip") {
		return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Archive name is required")
	}

	destInput := input.DestDir
	if strings.TrimSpace(destInput) == "" {
		destInput = "/"
	}
	destRes, err := s.resolveUserPath(user.Username, destInput, true)
	if err != nil {
		return CompressResult{}, err
	}

	root, err := openUserRoot(destRes.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return CompressResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return CompressResult{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	destInfo, err := root.Lstat(rootRel(destRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return CompressResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return CompressResult{}, fmt.Errorf("stat destination directory: %w", err)
	}
	if destInfo.Mode()&os.ModeSymlink != 0 {
		return CompressResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !destInfo.IsDir() {
		return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Destination must be a directory")
	}

	archiveRel := archiveName
	if destRes.relSlash != "" {
		archiveRel = destRes.relSlash + "/" + archiveName
	}
	archiveRes, err := s.resolveUserPath(user.Username, archiveRel, false)
	if err != nil {
		return CompressResult{}, err
	}
	if _, lerr := root.Lstat(archiveRes.relSlash); lerr == nil {
		return CompressResult{}, newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("Archive %q already exists", apiDisplayPath(archiveRes.relSlash)))
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return CompressResult{}, fmt.Errorf("stat archive destination: %w", lerr)
	}

	var allEntries []rootZipEntry
	seenSrc := make(map[string]struct{}, len(input.Paths))
	seenTopNames := make(map[string]struct{}, len(input.Paths))
	for _, rawSrc := range input.Paths {
		srcRes, rerr := s.resolveUserPath(user.Username, rawSrc, false)
		if rerr != nil {
			return CompressResult{}, rerr
		}
		if _, dup := seenSrc[srcRes.relSlash]; dup {
			return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate source path %q", apiDisplayPath(srcRes.relSlash)))
		}
		seenSrc[srcRes.relSlash] = struct{}{}

		topName := path.Base(srcRes.relSlash)
		if _, dup := seenTopNames[topName]; dup {
			return CompressResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate archive entry name %q", topName))
		}
		seenTopNames[topName] = struct{}{}

		srcInfo, serr := root.Lstat(srcRes.relSlash)
		if serr != nil {
			if errors.Is(serr, os.ErrNotExist) {
				return CompressResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", fmt.Sprintf("Source %q not found", apiDisplayPath(srcRes.relSlash)))
			}
			return CompressResult{}, fmt.Errorf("stat source %s: %w", srcRes.relSlash, serr)
		}
		if srcInfo.Mode()&os.ModeSymlink != 0 {
			return CompressResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}

		collected, cerr := collectRootZipEntries(root, srcRes.relSlash, topName, len(allEntries))
		if cerr != nil {
			return CompressResult{}, cerr
		}
		allEntries = append(allEntries, collected...)
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return CompressResult{}, lockErr
	}
	defer releaseFileLock()

	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return CompressResult{}, err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	remainingQuota := quotaBytes - usedBytes
	if remainingQuota <= 0 {
		return CompressResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Disk quota exceeded (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	var filesArchived int
	archiveInfo, err := atomicWriteInRoot(root, archiveRes.relSlash, func(dst *os.File) error {
		qw := &quotaWriter{
			w:           dst,
			limit:       remainingQuota,
			diskQuotaMB: user.Plan.DiskQuotaMB,
		}
		n, zerr := writeRootZipEntries(root, allEntries, qw)
		filesArchived = n
		return zerr
	})
	if err != nil {
		return CompressResult{}, err
	}

	archiveDisplay := apiDisplayPath(archiveRes.relSlash)
	details := fmt.Sprintf("archive=%s count=%d files=%d size=%d", archiveDisplay, len(input.Paths), filesArchived, archiveInfo.Size())
	if err := s.recordAuditWithType(ctx, user.ID, "file.compress", "file", archiveDisplay, details, ip); err != nil {
		return CompressResult{}, err
	}
	return CompressResult{
		Path:          archiveDisplay,
		Name:          archiveName,
		Size:          archiveInfo.Size(),
		FilesArchived: filesArchived,
	}, nil
}

type plannedCopyItem struct {
	srcRel string
	dstRel string
	isDir  bool
}

func nextDuplicateName(root *os.Root, destRel, baseName string, isDir bool, reserved map[string]struct{}) (string, error) {
	stem := baseName
	ext := ""
	if !isDir {
		e := path.Ext(baseName)
		s := strings.TrimSuffix(baseName, e)
		if s != "" {
			stem = s
			ext = e
		}
	}

	for n := 1; n <= 1000; n++ {
		var candidateName string
		if n == 1 {
			candidateName = stem + " (salinan)" + ext
		} else {
			candidateName = fmt.Sprintf("%s (salinan %d)%s", stem, n, ext)
		}
		candidateRel := candidateName
		if destRel != "" {
			candidateRel = destRel + "/" + candidateName
		}
		if _, taken := reserved[candidateRel]; taken {
			continue
		}
		if _, err := root.Lstat(candidateRel); errors.Is(err, os.ErrNotExist) {
			return candidateRel, nil
		} else if err != nil {
			return "", fmt.Errorf("stat duplicate candidate %s: %w", candidateRel, err)
		}
	}
	return "", newAppError(http.StatusConflict, "CONFLICT", "Too many duplicate copies exist in this directory")
}

func copyFileInRoot(root *os.Root, srcRel, dstRel string, remainingQuota int64, diskQuotaMB int) (written int64, retErr error) {
	srcInfo, err := root.Lstat(srcRel)
	if err != nil {
		return 0, fmt.Errorf("stat source file %s: %w", srcRel, err)
	}
	if srcInfo.Mode()&os.ModeSymlink != 0 {
		return 0, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !srcInfo.Mode().IsRegular() {
		return 0, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files can be copied")
	}

	src, err := root.Open(srcRel)
	if err != nil {
		return 0, fmt.Errorf("open source file %s: %w", srcRel, err)
	}
	defer func() {
		if closeErr := src.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close source file %s: %w", srcRel, closeErr)
		}
	}()

	var n int64
	if _, err := atomicWriteInRoot(root, dstRel, func(dst *os.File) error {
		copied, copyErr := io.Copy(dst, io.LimitReader(src, remainingQuota+1))
		if copyErr != nil {
			return fmt.Errorf("copy %s to %s: %w", srcRel, dstRel, copyErr)
		}
		if copied > remainingQuota {
			return newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Copy exceeds remaining disk quota (%d MB limit)", diskQuotaMB))
		}
		n = copied
		return nil
	}); err != nil {
		return 0, err
	}
	return n, nil
}

func (s *PanelService) BulkCopyFiles(ctx context.Context, user store.User, input BulkCopyInput, ip string) (BulkCopyResult, error) {
	if user.Plan == nil {
		return BulkCopyResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}
	if len(input.Paths) == 0 {
		return BulkCopyResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "At least one path is required")
	}

	destInput := input.DestDir
	if strings.TrimSpace(destInput) == "" {
		destInput = "/"
	}
	destRes, err := s.resolveUserPath(user.Username, destInput, true)
	if err != nil {
		return BulkCopyResult{}, err
	}

	root, err := openUserRoot(destRes.userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return BulkCopyResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return BulkCopyResult{}, fmt.Errorf("open user root: %w", err)
	}
	defer closeRoot(root)

	destInfo, err := root.Lstat(rootRel(destRes.relSlash))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return BulkCopyResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Destination directory not found")
		}
		return BulkCopyResult{}, fmt.Errorf("stat destination directory: %w", err)
	}
	if destInfo.Mode()&os.ModeSymlink != 0 {
		return BulkCopyResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
	}
	if !destInfo.IsDir() {
		return BulkCopyResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Destination must be a directory")
	}

	var (
		plannedItems []plannedCopyItem
		topDstPaths  []string
		totalEntries int
		totalBytes   int64
	)
	seenSrc := make(map[string]struct{}, len(input.Paths))
	reservedDst := make(map[string]struct{}, len(input.Paths))

	for _, rawSrc := range input.Paths {
		srcRes, rerr := s.resolveUserPath(user.Username, rawSrc, false)
		if rerr != nil {
			return BulkCopyResult{}, rerr
		}
		if _, dup := seenSrc[srcRes.relSlash]; dup {
			return BulkCopyResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate source path %q", apiDisplayPath(srcRes.relSlash)))
		}
		seenSrc[srcRes.relSlash] = struct{}{}

		srcInfo, serr := root.Lstat(srcRes.relSlash)
		if serr != nil {
			if errors.Is(serr, os.ErrNotExist) {
				return BulkCopyResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", fmt.Sprintf("Source %q not found", apiDisplayPath(srcRes.relSlash)))
			}
			return BulkCopyResult{}, fmt.Errorf("stat source %s: %w", srcRes.relSlash, serr)
		}
		if srcInfo.Mode()&os.ModeSymlink != 0 {
			return BulkCopyResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if srcInfo.IsDir() && (destRes.relSlash == srcRes.relSlash || strings.HasPrefix(destRes.relSlash, srcRes.relSlash+"/")) {
			return BulkCopyResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot copy a directory into itself")
		}

		srcParent := path.Dir(srcRes.relSlash)
		if srcParent == "." {
			srcParent = ""
		}

		baseName := path.Base(srcRes.relSlash)
		var dstTopRel string
		if destRes.relSlash == srcParent {
			dupRel, derr := nextDuplicateName(root, destRes.relSlash, baseName, srcInfo.IsDir(), reservedDst)
			if derr != nil {
				return BulkCopyResult{}, derr
			}
			dstTopRel = dupRel
		} else {
			dstTopRel = baseName
			if destRes.relSlash != "" {
				dstTopRel = destRes.relSlash + "/" + baseName
			}
		}

		dstRes, derr := s.resolveUserPath(user.Username, dstTopRel, false)
		if derr != nil {
			return BulkCopyResult{}, derr
		}
		if _, dup := reservedDst[dstRes.relSlash]; dup {
			return BulkCopyResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Duplicate target path %q", apiDisplayPath(dstRes.relSlash)))
		}
		if destRes.relSlash != srcParent {
			if _, lerr := root.Lstat(dstRes.relSlash); lerr == nil {
				return BulkCopyResult{}, newAppError(http.StatusConflict, "CONFLICT", fmt.Sprintf("Destination %q already exists", apiDisplayPath(dstRes.relSlash)))
			} else if !errors.Is(lerr, os.ErrNotExist) {
				return BulkCopyResult{}, fmt.Errorf("stat destination: %w", lerr)
			}
		}
		reservedDst[dstRes.relSlash] = struct{}{}
		topDstPaths = append(topDstPaths, apiDisplayPath(dstRes.relSlash))

		walkErr := walkInRoot(root, srcRes.relSlash, func(rel string, info os.FileInfo) error {
			totalEntries++
			if totalEntries > maxZipEntries {
				return newAppError(http.StatusRequestEntityTooLarge, "TOO_MANY_ENTRIES", fmt.Sprintf("Copy exceeds maximum entry count (%d)", maxZipEntries))
			}
			itemDstRel := dstRes.relSlash
			if rel != srcRes.relSlash {
				itemDstRel = dstRes.relSlash + "/" + strings.TrimPrefix(rel, srcRes.relSlash+"/")
			}
			if !info.IsDir() {
				totalBytes += info.Size()
			}
			plannedItems = append(plannedItems, plannedCopyItem{
				srcRel: rel,
				dstRel: itemDstRel,
				isDir:  info.IsDir(),
			})
			return nil
		})
		if walkErr != nil {
			return BulkCopyResult{}, walkErr
		}
	}

	releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
	if lockErr != nil {
		return BulkCopyResult{}, lockErr
	}
	defer releaseFileLock()

	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return BulkCopyResult{}, err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	remainingQuota := quotaBytes - usedBytes
	if totalBytes > remainingQuota {
		return BulkCopyResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Copy exceeds remaining disk quota (%d MB limit)", user.Plan.DiskQuotaMB))
	}

	var (
		createdRel  []string
		copiedBytes int64
	)
	rollback := func() {
		for i := len(createdRel) - 1; i >= 0; i-- {
			if rmErr := root.Remove(createdRel[i]); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("rollback copied entry failed", "path", createdRel[i], "error", rmErr)
			}
		}
	}

	for _, item := range plannedItems {
		if item.isDir {
			// #nosec G301 -- 0770 is required for shared hostpanel group/ACL access with LXD client user (other bits are 0)
			if err := root.Mkdir(item.dstRel, 0o770); err != nil {
				rollback()
				return BulkCopyResult{}, fmt.Errorf("create dir %s: %w", item.dstRel, err)
			}
			createdRel = append(createdRel, item.dstRel)
			continue
		}

		n, copyErr := copyFileInRoot(root, item.srcRel, item.dstRel, remainingQuota-copiedBytes, user.Plan.DiskQuotaMB)
		if copyErr != nil {
			rollback()
			return BulkCopyResult{}, copyErr
		}
		copiedBytes += n
		createdRel = append(createdRel, item.dstRel)
	}

	details := fmt.Sprintf("count=%d dest=%s bytes=%d", len(topDstPaths), apiDisplayPath(destRes.relSlash), copiedBytes)
	if err := s.recordAuditWithType(ctx, user.ID, "file.copy", "file", apiDisplayPath(destRes.relSlash), details, ip); err != nil {
		return BulkCopyResult{}, err
	}
	return BulkCopyResult{
		Copied: len(topDstPaths),
		Paths:  topDstPaths,
	}, nil
}

var (
	ansiEscapePattern         = regexp.MustCompile(`\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])`)
	apacheErrorLevelPattern   = regexp.MustCompile(`(?i)\[[^\]\n]*:(error|crit|alert|emerg|warn|warning|notice|info)\]`)
	errorKeywordPattern       = regexp.MustCompile(`(?i)\b(fatal|parse error|uncaught|exception|critical|emerg|alert|error)\b`)
	warningKeywordPattern     = regexp.MustCompile(`(?i)\b(warning|warn|deprecated)\b`)
	noticeKeywordPattern      = regexp.MustCompile(`(?i)\b(notice|strict standards)\b`)
	apacheCombinedStatusRegex = regexp.MustCompile(`"(?:\\.|[^"\\])*"\s+(\d{3})\s+(?:\d+|-)(?:\s|$)`)
)

func sanitizeLogLine(line string) string {
	cleaned := ansiEscapePattern.ReplaceAllString(line, "")
	var b strings.Builder
	b.Grow(len(cleaned))
	for _, r := range cleaned {
		if r == '\t' {
			b.WriteRune(r)
			continue
		}
		if (r >= 0x202A && r <= 0x202E) || (r >= 0x2066 && r <= 0x2069) {
			continue
		}
		if unicode.IsPrint(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func classifyErrorLogLevel(line string) string {
	if matches := apacheErrorLevelPattern.FindStringSubmatch(line); len(matches) == 2 {
		switch strings.ToLower(matches[1]) {
		case "error", "crit", "alert", "emerg":
			return "error"
		case "warn", "warning":
			return "warning"
		case "notice", "info":
			return "notice"
		}
	}
	if errorKeywordPattern.MatchString(line) {
		return "error"
	}
	if warningKeywordPattern.MatchString(line) {
		return "warning"
	}
	if noticeKeywordPattern.MatchString(line) {
		return "notice"
	}
	return ""
}

func matchAccessStatusGroup(line, group string) bool {
	if group == "" || group == "all" {
		return true
	}
	matches := apacheCombinedStatusRegex.FindStringSubmatch(line)
	if len(matches) != 2 {
		return false
	}
	code, err := strconv.Atoi(matches[1])
	if err != nil {
		return false
	}
	switch group {
	case "2xx3xx":
		return code >= 200 && code <= 399
	case "4xx":
		return code >= 400 && code <= 499
	case "5xx":
		return code >= 500 && code <= 599
	default:
		return false
	}
}

func emptyLogResponse(logType, subdomain, source string) ErrorLogResponse {
	return ErrorLogResponse{
		Type:         logType,
		Subdomain:    subdomain,
		Source:       source,
		Lines:        []string{},
		Content:      "",
		Exists:       false,
		Available:    false,
		Truncated:    false,
		TotalMatched: 0,
		MaxReadBytes: maxErrorLogReadBytes,
	}
}

func (s *PanelService) GetLogs(ctx context.Context, user store.User, q LogQuery) (resp ErrorLogResponse, retErr error) {
	logType := strings.ToLower(strings.TrimSpace(q.Type))
	if logType == "" {
		logType = "error"
	}
	if logType != "error" && logType != "access" {
		return ErrorLogResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "type must be 'error' or 'access'")
	}

	maxLines := q.Lines
	if maxLines <= 0 {
		maxLines = DefaultErrorLogLines
	}
	if maxLines > MaxErrorLogLines {
		maxLines = MaxErrorLogLines
	}

	level := strings.ToLower(strings.TrimSpace(q.Level))
	if level == "" {
		level = "all"
	}
	switch level {
	case "all", "error", "warning", "notice":
	default:
		return ErrorLogResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "level must be all, error, warning, or notice")
	}

	status := strings.ToLower(strings.TrimSpace(q.Status))
	if status == "" {
		status = "all"
	}
	switch status {
	case "all", "2xx3xx", "4xx", "5xx":
	default:
		return ErrorLogResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "status must be all, 2xx3xx, 4xx, or 5xx")
	}

	search := strings.TrimSpace(q.Query)
	if utf8.RuneCountInString(search) > maxLogQueryChars {
		return ErrorLogResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "query filter must be 200 characters or fewer")
	}
	searchLower := strings.ToLower(search)

	sub := strings.ToLower(strings.TrimSpace(q.Subdomain))
	if sub != "" {
		if err := executor.ValidateSubdomain(sub); err != nil {
			return ErrorLogResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		}
		if _, err := s.store.GetUserDomainBySubdomain(ctx, user.ID, sub); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return ErrorLogResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Subdomain not found")
			}
			return ErrorLogResponse{}, fmt.Errorf("verify subdomain ownership: %w", err)
		}
	}

	var logRel string
	if logType == "error" {
		logRel = ".logs/error.log"
	} else {
		if sub == "" {
			domains, err := s.store.ListUserDomains(ctx, user.ID)
			if err != nil {
				return ErrorLogResponse{}, fmt.Errorf("list user domains for access log: %w", err)
			}
			if len(domains) == 0 {
				return emptyLogResponse(logType, "", ""), nil
			}
			sub = domains[0].Subdomain
		}
		logRel = ".logs/" + sub + "-access.log"
	}

	userRoot, err := s.resolveVerifiedUserRoot(user.Username)
	if err != nil {
		return ErrorLogResponse{}, err
	}
	root, err := openUserRoot(userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return emptyLogResponse(logType, sub, logRel), nil
		}
		return ErrorLogResponse{}, fmt.Errorf("open user root for log: %w", err)
	}
	defer closeRoot(root)

	logsInfo, err := root.Lstat(".logs")
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return emptyLogResponse(logType, sub, logRel), nil
		}
		return ErrorLogResponse{}, fmt.Errorf("stat .logs: %w", err)
	}
	if logsInfo.Mode()&os.ModeSymlink != 0 || !logsInfo.IsDir() {
		return ErrorLogResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid .logs directory")
	}

	info, err := root.Lstat(logRel)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return emptyLogResponse(logType, sub, logRel), nil
		}
		return ErrorLogResponse{}, fmt.Errorf("stat %s: %w", logRel, err)
	}
	if info.Mode()&os.ModeSymlink != 0 || info.IsDir() || !info.Mode().IsRegular() {
		return ErrorLogResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid log file target")
	}

	logsDirAbs, err := filepath.EvalSymlinks(filepath.Join(userRoot, ".logs"))
	if err != nil {
		return ErrorLogResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid .logs directory")
	}
	targetAbs, err := filepath.EvalSymlinks(filepath.Join(userRoot, filepath.FromSlash(logRel)))
	if err != nil {
		return ErrorLogResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid log file target")
	}
	if filepath.Dir(targetAbs) != logsDirAbs || !strings.HasPrefix(targetAbs, logsDirAbs+string(os.PathSeparator)) {
		return ErrorLogResponse{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Log target escapes .logs directory")
	}

	f, err := root.Open(logRel)
	if err != nil {
		return ErrorLogResponse{}, fmt.Errorf("open %s: %w", logRel, err)
	}
	defer func() {
		if closeErr := f.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close %s: %w", logRel, closeErr)
		}
	}()

	size := info.Size()
	var offset int64
	if size > maxErrorLogReadBytes {
		offset = size - maxErrorLogReadBytes
		if _, err := f.Seek(offset, io.SeekStart); err != nil {
			return ErrorLogResponse{}, fmt.Errorf("seek %s: %w", logRel, err)
		}
	}

	rawBytes, err := io.ReadAll(io.LimitReader(f, maxErrorLogReadBytes))
	if err != nil {
		return ErrorLogResponse{}, fmt.Errorf("read %s: %w", logRel, err)
	}

	truncated := offset > 0
	if offset > 0 {
		if nl := bytes.IndexByte(rawBytes, '\n'); nl >= 0 {
			rawBytes = rawBytes[nl+1:]
		} else {
			rawBytes = nil
		}
	}

	text := strings.TrimRight(string(rawBytes), "\r\n")
	if text == "" {
		return ErrorLogResponse{
			Type:         logType,
			Subdomain:    sub,
			Source:       logRel,
			Lines:        []string{},
			Content:      "",
			Exists:       true,
			Available:    true,
			Truncated:    truncated,
			TotalMatched: 0,
			MaxReadBytes: maxErrorLogReadBytes,
		}, nil
	}

	rawLines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	filtered := make([]string, 0, len(rawLines))
	for _, rawLine := range rawLines {
		line := sanitizeLogLine(rawLine)
		if searchLower != "" && !strings.Contains(strings.ToLower(line), searchLower) {
			continue
		}
		if logType == "error" && level != "all" {
			if classifyErrorLogLevel(line) != level {
				continue
			}
		}
		if logType == "access" && status != "all" {
			if !matchAccessStatusGroup(line, status) {
				continue
			}
		}
		filtered = append(filtered, line)
	}

	totalMatched := len(filtered)
	if len(filtered) > maxLines {
		filtered = filtered[len(filtered)-maxLines:]
		truncated = true
	}

	return ErrorLogResponse{
		Type:         logType,
		Subdomain:    sub,
		Source:       logRel,
		Lines:        filtered,
		Content:      strings.Join(filtered, "\n"),
		Exists:       true,
		Available:    true,
		Truncated:    truncated,
		TotalMatched: totalMatched,
		MaxReadBytes: maxErrorLogReadBytes,
	}, nil
}

func (s *PanelService) ClearErrorLog(ctx context.Context, user store.User, ip string) error {
	userRoot, err := s.resolveVerifiedUserRoot(user.Username)
	if err != nil {
		return err
	}
	root, err := openUserRoot(userRoot, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("open user root for clear log: %w", err)
	}
	defer closeRoot(root)

	logsInfo, err := root.Lstat(".logs")
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("stat .logs: %w", err)
	}
	if logsInfo.Mode()&os.ModeSymlink != 0 || !logsInfo.IsDir() {
		return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid .logs directory")
	}

	logRel := ".logs/error.log"
	info, err := root.Lstat(logRel)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("stat error.log: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 || info.IsDir() {
		return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Invalid error.log target")
	}

	// #nosec G302 -- 0660 matches shared hostpanel group/ACL policy (other bits are 0; O_CREATE is not set)
	f, err := root.OpenFile(logRel, os.O_WRONLY|os.O_TRUNC, 0o660)
	if err != nil {
		return fmt.Errorf("truncate error.log: %w", err)
	}
	if closeErr := f.Close(); closeErr != nil {
		return fmt.Errorf("close truncated error.log: %w", closeErr)
	}

	return s.recordAuditWithType(ctx, user.ID, "log.clear", "log", ".logs/error.log", "", ip)
}

func (s *PanelService) ResetSFTPPassword(ctx context.Context, user store.User, ip string) (SFTPResetResult, error) {
	if user.Role != store.UserRoleUser || user.Status != store.UserStatusActive || strings.TrimSpace(user.Username) == "" {
		return SFTPResetResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "Active client account required")
	}
	if !s.cfg.SFTPEnabled {
		return SFTPResetResult{}, newAppError(http.StatusForbidden, "FEATURE_DISABLED", "SFTP access is disabled on this server")
	}

	password, err := generateRandomPassword(generatedPasswordLength)
	if err != nil {
		return SFTPResetResult{}, err
	}

	if err := s.exec.ResetSFTPPassword(ctx, user.Username, password); err != nil {
		if errors.Is(err, executor.ErrFeatureDisabled) {
			return SFTPResetResult{}, newAppError(http.StatusForbidden, "FEATURE_DISABLED", "SFTP access is disabled on this server")
		}
		return SFTPResetResult{}, fmt.Errorf("reset sftp password for %s: %w", user.Username, err)
	}

	if err := s.recordAuditWithType(ctx, user.ID, "sftp.reset_password", "user", strconv.FormatInt(user.ID, 10), "username="+user.Username, ip); err != nil {
		return SFTPResetResult{}, err
	}
	return SFTPResetResult{
		Username: user.Username,
		Password: password,
		Host:     s.cfg.SFTPHost,
		Port:     s.cfg.SFTPPort,
	}, nil
}

func validateEntryName(name string) error {
	if name == "" || name == "." || name == ".." {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid file or folder name")
	}
	if strings.ContainsAny(name, "/\\\x00") {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Name contains forbidden path characters")
	}
	return nil
}
