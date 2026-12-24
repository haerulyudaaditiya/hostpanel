package service

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

const (
	MaxClientBackups     = 3
	maxBackupNoteLength  = 120
	maxDatabaseDumpBytes = 200 * 1024 * 1024
)

var backupFilenameRe = regexp.MustCompile(`^[a-zA-Z0-9._-]+\.zip$`)

type PanelBackupsResponse struct {
	Backups  []store.ClientBackup `json:"backups"`
	MaxSlots int                  `json:"max_slots"`
}

type CreateBackupInput struct {
	Scope string `json:"scope"`
	Note  string `json:"note"`
}

type RestoreBackupInput struct {
	RestoreFiles     bool `json:"restore_files"`
	RestoreDatabases bool `json:"restore_databases"`
}

type RestoreBackupResult struct {
	RestoredFiles     int      `json:"restored_files"`
	RestoredDatabases []string `json:"restored_databases"`
	SkippedDatabases  []string `json:"skipped_databases"`
}

type BackupDownloadHandle struct {
	File      *os.File
	Filename  string
	SizeBytes int64
	closeRoot func()
}

func (h *BackupDownloadHandle) Close() error {
	var fileErr error
	if h.File != nil {
		fileErr = h.File.Close()
	}
	if h.closeRoot != nil {
		h.closeRoot()
	}
	return fileErr
}

type backupManifest struct {
	Version    int      `json:"version"`
	Username   string   `json:"username"`
	Scope      string   `json:"scope"`
	CreatedAt  string   `json:"created_at"`
	FilesCount int      `json:"files_count"`
	Databases  []string `json:"databases"`
	Note       string   `json:"note,omitempty"`
}

type cappedSQLReader struct {
	r     io.Reader
	limit int64
	read  int64
}

func (c *cappedSQLReader) Read(p []byte) (int, error) {
	if c.limit > 0 {
		remaining := c.limit - c.read
		if remaining <= 0 {
			var probe [1]byte
			n, err := c.r.Read(probe[:])
			if n > 0 {
				return 0, executor.ErrDumpTooLarge
			}
			return 0, err
		}
		if int64(len(p)) > remaining {
			p = p[:remaining]
		}
	}
	n, err := c.r.Read(p)
	c.read += int64(n)
	return n, err
}

func (s *PanelService) databaseDumpLimit() int64 {
	if s.maxDBDumpBytes > 0 {
		return s.maxDBDumpBytes
	}
	return maxDatabaseDumpBytes
}

func (s *PanelService) acquireBackupLock(userID int64) (func(), error) {
	s.backupOpMu.Lock()
	if s.activeBackupUsers == nil {
		s.activeBackupUsers = make(map[int64]bool)
	}
	if s.activeBackupUsers[userID] {
		s.backupOpMu.Unlock()
		return nil, newAppError(http.StatusConflict, "BACKUP_IN_PROGRESS", "Another backup or restore operation is already running")
	}
	s.activeBackupUsers[userID] = true
	s.backupOpMu.Unlock()

	return func() {
		s.backupOpMu.Lock()
		delete(s.activeBackupUsers, userID)
		s.backupOpMu.Unlock()
	}, nil
}

func (s *PanelService) openClientBackupRoot(username string, create bool) (*os.Root, error) {
	if err := executor.ValidateUsername(username); err != nil {
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid account username")
	}
	clientsDir, err := filepath.Abs(filepath.Clean(filepath.Join(s.cfg.BackupDir(), "clients")))
	if err != nil {
		return nil, fmt.Errorf("resolve client backup dir: %w", err)
	}
	userDir := filepath.Clean(filepath.Join(clientsDir, username))
	if !strings.HasPrefix(userDir, clientsDir+string(os.PathSeparator)) {
		return nil, newAppError(http.StatusForbidden, "FORBIDDEN", "Backup path escapes backup directory")
	}
	if create {
		if err := os.MkdirAll(userDir, 0o750); err != nil {
			return nil, fmt.Errorf("create client backup dir: %w", err)
		}
	}
	root, err := os.OpenRoot(userDir)
	if err != nil {
		return nil, err
	}
	return root, nil
}

func (s *PanelService) ListBackups(ctx context.Context, user store.User) (PanelBackupsResponse, error) {
	backups, err := s.store.ListUserBackups(ctx, user.ID)
	if err != nil {
		return PanelBackupsResponse{}, err
	}
	return PanelBackupsResponse{
		Backups:  backups,
		MaxSlots: MaxClientBackups,
	}, nil
}

func (s *PanelService) CreateBackup(ctx context.Context, user store.User, input CreateBackupInput, ip string) (store.ClientBackup, error) {
	scope := strings.ToLower(strings.TrimSpace(input.Scope))
	switch scope {
	case store.BackupScopeFull, store.BackupScopeFiles, store.BackupScopeDatabases:
	default:
		return store.ClientBackup{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "scope must be full, files, or databases")
	}

	note := strings.TrimSpace(input.Note)
	if utf8.RuneCountInString(note) > maxBackupNoteLength {
		return store.ClientBackup{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "note must be 120 characters or fewer")
	}
	if strings.ContainsAny(note, "\x00\r\n") {
		return store.ClientBackup{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "note contains forbidden control characters")
	}

	release, err := s.acquireBackupLock(user.ID)
	if err != nil {
		return store.ClientBackup{}, err
	}
	defer release()

	count, err := s.store.CountUserBackups(ctx, user.ID)
	if err != nil {
		return store.ClientBackup{}, err
	}
	if count >= MaxClientBackups {
		return store.ClientBackup{}, newAppError(http.StatusConflict, "QUOTA_EXCEEDED", fmt.Sprintf("Backup limit reached (%d/%d). Delete an older backup first.", count, MaxClientBackups))
	}

	var dbs []store.ClientDatabase
	if scope == store.BackupScopeFull || scope == store.BackupScopeDatabases {
		dbs, err = s.store.ListUserDatabases(ctx, user.ID)
		if err != nil {
			return store.ClientBackup{}, err
		}
		if scope == store.BackupScopeDatabases && len(dbs) == 0 {
			return store.ClientBackup{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "No databases available to back up")
		}
	}

	var randBuf [3]byte
	if _, err := rand.Read(randBuf[:]); err != nil {
		return store.ClientBackup{}, fmt.Errorf("generate backup suffix: %w", err)
	}
	now := time.Now().UTC()
	filename := fmt.Sprintf("backup-%s-%s-%s.zip", user.Username, now.Format("20060102-150405"), hex.EncodeToString(randBuf[:]))
	tmpName := ".tmp-" + filename

	backupRoot, err := s.openClientBackupRoot(user.Username, true)
	if err != nil {
		return store.ClientBackup{}, err
	}
	defer closeRoot(backupRoot)

	// #nosec G302 -- 0600 restricts client backup archives strictly to the hostpanel service user
	tmpFile, err := backupRoot.OpenFile(tmpName, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return store.ClientBackup{}, fmt.Errorf("create temp backup archive: %w", err)
	}

	committed := false
	defer func() {
		if !committed {
			if rmErr := backupRoot.Remove(tmpName); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("cleanup temp backup archive failed", "filename", tmpName, "error", rmErr)
			}
		}
	}()

	var maxFilesBytes int64
	var diskQuotaMB int
	if user.Plan != nil && user.Plan.DiskQuotaMB > 0 {
		diskQuotaMB = user.Plan.DiskQuotaMB
		maxFilesBytes = int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	}
	zw := zip.NewWriter(tmpFile)
	filesCount := 0
	if scope == store.BackupScopeFull || scope == store.BackupScopeFiles {
		archived, walkErr := s.writeUserFilesToBackupZip(user.Username, zw, maxFilesBytes, diskQuotaMB)
		if walkErr != nil {
			closeBackupWriters(zw, tmpFile)
			return store.ClientBackup{}, walkErr
		}
		filesCount = archived
	}

	dbNames := make([]string, 0, len(dbs))
	dumpLimit := s.databaseDumpLimit()
	for _, db := range dbs {
		w, createErr := zw.CreateHeader(&zip.FileHeader{
			Name:     "databases/" + db.DBName + ".sql",
			Method:   zip.Deflate,
			Modified: now,
		})
		if createErr != nil {
			closeBackupWriters(zw, tmpFile)
			return store.ClientBackup{}, fmt.Errorf("create zip entry for db %s: %w", db.DBName, createErr)
		}
		if dumpErr := s.exec.DumpDatabase(ctx, db.DBName, w, dumpLimit); dumpErr != nil {
			closeBackupWriters(zw, tmpFile)
			if errors.Is(dumpErr, executor.ErrDumpTooLarge) {
				return store.ClientBackup{}, newAppError(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", fmt.Sprintf("Database %s exceeds maximum backup size", db.DBName))
			}
			return store.ClientBackup{}, fmt.Errorf("dump database %s: %w", db.DBName, dumpErr)
		}
		dbNames = append(dbNames, db.DBName)
	}
	sort.Strings(dbNames)

	manifestBytes, err := json.MarshalIndent(backupManifest{
		Version:    1,
		Username:   user.Username,
		Scope:      scope,
		CreatedAt:  now.Format(time.RFC3339),
		FilesCount: filesCount,
		Databases:  dbNames,
		Note:       note,
	}, "", "  ")
	if err != nil {
		closeBackupWriters(zw, tmpFile)
		return store.ClientBackup{}, fmt.Errorf("marshal backup manifest: %w", err)
	}
	mw, err := zw.CreateHeader(&zip.FileHeader{
		Name:     "manifest.json",
		Method:   zip.Deflate,
		Modified: now,
	})
	if err != nil {
		closeBackupWriters(zw, tmpFile)
		return store.ClientBackup{}, fmt.Errorf("create manifest entry: %w", err)
	}
	if _, err := mw.Write(manifestBytes); err != nil {
		closeBackupWriters(zw, tmpFile)
		return store.ClientBackup{}, fmt.Errorf("write manifest entry: %w", err)
	}

	if err := zw.Close(); err != nil {
		if closeErr := tmpFile.Close(); closeErr != nil {
			slog.Warn("close temp backup file after zip error", "error", closeErr)
		}
		return store.ClientBackup{}, fmt.Errorf("finalize backup zip: %w", err)
	}
	if err := tmpFile.Chmod(0o600); err != nil {
		if closeErr := tmpFile.Close(); closeErr != nil {
			slog.Warn("close temp backup file after chmod error", "error", closeErr)
		}
		return store.ClientBackup{}, fmt.Errorf("chmod backup archive: %w", err)
	}
	info, err := tmpFile.Stat()
	if err != nil {
		if closeErr := tmpFile.Close(); closeErr != nil {
			slog.Warn("close temp backup file after stat error", "error", closeErr)
		}
		return store.ClientBackup{}, fmt.Errorf("stat backup archive: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return store.ClientBackup{}, fmt.Errorf("close backup archive: %w", err)
	}
	if err := backupRoot.Rename(tmpName, filename); err != nil {
		return store.ClientBackup{}, fmt.Errorf("commit backup archive: %w", err)
	}
	committed = true

	dbJSONBytes, err := json.Marshal(dbNames)
	if err != nil {
		if rmErr := backupRoot.Remove(filename); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			slog.Warn("cleanup backup after json error failed", "filename", filename, "error", rmErr)
		}
		return store.ClientBackup{}, fmt.Errorf("encode backup databases: %w", err)
	}

	created, err := s.store.CreateClientBackup(ctx, store.ClientBackupCreate{
		UserID:        user.ID,
		Filename:      filename,
		Scope:         scope,
		SizeBytes:     info.Size(),
		FilesCount:    filesCount,
		DatabasesJSON: string(dbJSONBytes),
		Note:          note,
	})
	if err != nil {
		if rmErr := backupRoot.Remove(filename); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			slog.Warn("cleanup backup after db insert error failed", "filename", filename, "error", rmErr)
		}
		return store.ClientBackup{}, err
	}

	details := fmt.Sprintf("backup=%s scope=%s files=%d dbs=%d size=%d", created.Filename, created.Scope, created.FilesCount, len(dbNames), created.SizeBytes)
	if err := s.recordAudit(ctx, user.ID, "backup.create", "backup", created.ID, details, ip); err != nil {
		return store.ClientBackup{}, err
	}
	return created, nil
}

func (s *PanelService) writeUserFilesToBackupZip(username string, zw *zip.Writer, maxFilesBytes int64, diskQuotaMB int) (int, error) {
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return 0, fmt.Errorf("resolve data dir: %w", err)
	}
	userRoot := filepath.Clean(filepath.Join(baseDir, username))
	if !strings.HasPrefix(userRoot, baseDir+string(os.PathSeparator)) {
		return 0, newAppError(http.StatusForbidden, "FORBIDDEN", "User root escapes data directory")
	}
	if _, statErr := os.Stat(userRoot); errors.Is(statErr, os.ErrNotExist) {
		return 0, nil
	} else if statErr != nil {
		return 0, fmt.Errorf("stat user root: %w", statErr)
	}

	root, err := openUserRoot(userRoot, false)
	if err != nil {
		return 0, err
	}
	defer closeRoot(root)

	topDir, err := root.Open(".")
	if err != nil {
		return 0, fmt.Errorf("open user root: %w", err)
	}
	topEntries, readErr := topDir.ReadDir(-1)
	if closeErr := topDir.Close(); closeErr != nil {
		slog.Warn("close user root dir failed", "username", username, "error", closeErr)
	}
	if readErr != nil {
		return 0, fmt.Errorf("read user root: %w", readErr)
	}
	sort.Slice(topEntries, func(i, j int) bool {
		return topEntries[i].Name() < topEntries[j].Name()
	})

	totalEntries := 0
	filesCount := 0
	var archivedBytes int64
	for _, entry := range topEntries {
		name := entry.Name()
		if name == ".logs" || name == ".tmp" || strings.HasPrefix(name, atomicTempPrefix) {
			continue
		}
		var collected []rootZipEntry
		walkErr := walkInRoot(root, name, func(rel string, info os.FileInfo) error {
			if totalEntries+len(collected)+1 > maxZipEntries {
				return newAppError(http.StatusRequestEntityTooLarge, "ARCHIVE_TOO_LARGE", fmt.Sprintf("Backup exceeds maximum entry count (%d)", maxZipEntries))
			}
			collected = append(collected, rootZipEntry{
				relSlash: rel,
				zipName:  "files/" + rel,
				isDir:    info.IsDir(),
				info:     info,
			})
			return nil
		})
		if walkErr != nil {
			return filesCount, walkErr
		}
		totalEntries += len(collected)

		for _, item := range collected {
			info, lerr := root.Lstat(item.relSlash)
			if lerr != nil {
				return filesCount, fmt.Errorf("stat backup entry %s: %w", item.relSlash, lerr)
			}
			if info.Mode()&os.ModeSymlink != 0 {
				return filesCount, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
			}
			if !item.isDir && !info.Mode().IsRegular() {
				return filesCount, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Only regular files can be backed up")
			}
			hdr, hdrErr := zip.FileInfoHeader(info)
			if hdrErr != nil {
				return filesCount, fmt.Errorf("build zip header for %s: %w", item.relSlash, hdrErr)
			}
			if item.isDir {
				hdr.Name = strings.TrimSuffix(item.zipName, "/") + "/"
				hdr.Method = zip.Store
				if _, err := zw.CreateHeader(hdr); err != nil {
					return filesCount, fmt.Errorf("write zip dir %s: %w", item.zipName, err)
				}
				continue
			}
			hdr.Name = item.zipName
			hdr.Method = zip.Deflate
			w, createErr := zw.CreateHeader(hdr)
			if createErr != nil {
				return filesCount, fmt.Errorf("write zip file header %s: %w", item.zipName, createErr)
			}
			src, openErr := root.Open(item.relSlash)
			if openErr != nil {
				return filesCount, fmt.Errorf("open backup source %s: %w", item.relSlash, openErr)
			}
			var reader io.Reader = src
			remaining := maxFilesBytes - archivedBytes
			if maxFilesBytes > 0 {
				if remaining < 0 {
					if closeErr := src.Close(); closeErr != nil {
						slog.Warn("close backup source after quota error", "path", item.relSlash, "error", closeErr)
					}
					return filesCount, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Backup files exceed disk quota (%d MB)", diskQuotaMB))
				}
				reader = io.LimitReader(src, remaining+1)
			}
			copied, copyErr := io.Copy(w, reader)
			closeErr := src.Close()
			if copyErr != nil {
				return filesCount, fmt.Errorf("archive file %s: %w", item.relSlash, copyErr)
			}
			if closeErr != nil {
				return filesCount, fmt.Errorf("close backup source %s: %w", item.relSlash, closeErr)
			}
			if maxFilesBytes > 0 && copied > remaining {
				return filesCount, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Backup files exceed disk quota (%d MB)", diskQuotaMB))
			}
			archivedBytes += copied
			filesCount++
		}
	}
	return filesCount, nil
}

func (s *PanelService) OpenBackupDownload(ctx context.Context, user store.User, backupID int64) (*BackupDownloadHandle, error) {
	if backupID <= 0 {
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid backup id")
	}
	b, err := s.store.GetUserBackupByID(ctx, user.ID, backupID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup not found")
		}
		return nil, err
	}
	if !backupFilenameRe.MatchString(b.Filename) || strings.Contains(b.Filename, "..") {
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid backup filename")
	}
	backupRoot, err := s.openClientBackupRoot(user.Username, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup archive not found")
		}
		return nil, err
	}
	info, err := backupRoot.Lstat(b.Filename)
	if err != nil {
		closeRoot(backupRoot)
		if errors.Is(err, os.ErrNotExist) {
			return nil, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup archive not found")
		}
		return nil, fmt.Errorf("stat backup archive: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		closeRoot(backupRoot)
		return nil, newAppError(http.StatusForbidden, "FORBIDDEN", "Invalid backup archive")
	}
	f, err := backupRoot.Open(b.Filename)
	if err != nil {
		closeRoot(backupRoot)
		return nil, fmt.Errorf("open backup archive: %w", err)
	}
	return &BackupDownloadHandle{
		File:      f,
		Filename:  b.Filename,
		SizeBytes: info.Size(),
		closeRoot: func() { closeRoot(backupRoot) },
	}, nil
}

func (s *PanelService) RestoreBackup(ctx context.Context, user store.User, backupID int64, input RestoreBackupInput, ip string) (RestoreBackupResult, error) {
	if user.Plan == nil {
		return RestoreBackupResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}
	if backupID <= 0 {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid backup id")
	}
	if !input.RestoreFiles && !input.RestoreDatabases {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Select files or databases to restore")
	}

	release, err := s.acquireBackupLock(user.ID)
	if err != nil {
		return RestoreBackupResult{}, err
	}
	defer release()

	if input.RestoreFiles {
		releaseFileLock, lockErr := s.acquireFileWriteLock(user.ID)
		if lockErr != nil {
			return RestoreBackupResult{}, lockErr
		}
		defer releaseFileLock()
	}

	b, err := s.store.GetUserBackupByID(ctx, user.ID, backupID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return RestoreBackupResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup not found")
		}
		return RestoreBackupResult{}, err
	}
	if input.RestoreFiles && b.Scope == store.BackupScopeDatabases {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "This backup does not include files")
	}
	if input.RestoreDatabases && b.Scope == store.BackupScopeFiles {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "This backup does not include databases")
	}
	if !backupFilenameRe.MatchString(b.Filename) || strings.Contains(b.Filename, "..") {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid backup filename")
	}

	backupRoot, err := s.openClientBackupRoot(user.Username, false)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return RestoreBackupResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup archive not found")
		}
		return RestoreBackupResult{}, err
	}
	defer closeRoot(backupRoot)

	info, err := backupRoot.Lstat(b.Filename)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return RestoreBackupResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Backup archive not found")
		}
		return RestoreBackupResult{}, fmt.Errorf("stat backup archive: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return RestoreBackupResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "Invalid backup archive")
	}
	archiveFile, err := backupRoot.Open(b.Filename)
	if err != nil {
		return RestoreBackupResult{}, fmt.Errorf("open backup archive: %w", err)
	}
	defer func() {
		if closeErr := archiveFile.Close(); closeErr != nil {
			slog.Warn("close backup archive failed", "filename", b.Filename, "error", closeErr)
		}
	}()

	zr, err := zip.NewReader(archiveFile, info.Size())
	if err != nil {
		return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive is corrupted")
	}
	if len(zr.File) > maxZipEntries+256 {
		return RestoreBackupResult{}, newAppError(http.StatusRequestEntityTooLarge, "ARCHIVE_TOO_LARGE", "Backup archive exceeds maximum entry count")
	}

	ownedDBs := make(map[string]struct{})
	if input.RestoreDatabases {
		dbs, listErr := s.store.ListUserDatabases(ctx, user.ID)
		if listErr != nil {
			return RestoreBackupResult{}, listErr
		}
		for _, db := range dbs {
			ownedDBs[db.DBName] = struct{}{}
		}
	}

	type fileRestoreEntry struct {
		zf      *zip.File
		relPath string
		isDir   bool
	}
	type dbRestoreEntry struct {
		zf     *zip.File
		dbName string
	}

	var (
		fileEntries       []fileRestoreEntry
		dbEntries         []dbRestoreEntry
		skippedDBs        []string
		archiveFilesBytes int64
		overwriteBytes    int64
		usedBytes         int64
		quotaBytes        int64
		existingRoot      *os.Root
	)
	if user.Plan.DiskQuotaMB <= 0 {
		return RestoreBackupResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", "Disk quota is not available on current plan")
	}
	quotaBytes = int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	dumpLimit := s.databaseDumpLimit()
	if input.RestoreFiles {
		var calcErr error
		usedBytes, calcErr = s.calculateUserDiskBytes(user.Username)
		if calcErr != nil {
			return RestoreBackupResult{}, calcErr
		}
		userRoot, rootErr := s.resolveVerifiedUserRoot(user.Username)
		if rootErr != nil {
			return RestoreBackupResult{}, rootErr
		}
		uRoot, openErr := openUserRoot(userRoot, false)
		if openErr == nil {
			existingRoot = uRoot
			defer closeRoot(existingRoot)
		} else if !errors.Is(openErr, os.ErrNotExist) {
			return RestoreBackupResult{}, openErr
		}
	}

	seenRestoreFiles := make(map[string]struct{})
	// Pass 1: validate every entry before mutating files or databases.
	for _, zf := range zr.File {
		if zf.Mode()&os.ModeSymlink != 0 {
			return RestoreBackupResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Backup archive contains forbidden symlink")
		}
		switch {
		case input.RestoreFiles && strings.HasPrefix(zf.Name, "files/"):
			rawRel := strings.TrimPrefix(zf.Name, "files/")
			rawRel = strings.TrimSuffix(rawRel, "/")
			if rawRel == "" {
				continue
			}
			cleanRel, validErr := validateBackupFileRelPath(rawRel)
			if validErr != nil {
				return RestoreBackupResult{}, validErr
			}
			isDir := zf.FileInfo().IsDir()
			if existingRoot != nil {
				parent := path.Dir(cleanRel)
				if parent != "." && parent != "" {
					anc := ""
					for _, seg := range strings.Split(parent, "/") {
						if anc == "" {
							anc = seg
						} else {
							anc += "/" + seg
						}
						ancInfo, lerr := existingRoot.Lstat(anc)
						if lerr == nil {
							if ancInfo.Mode()&os.ModeSymlink != 0 {
								return RestoreBackupResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
							}
							if !ancInfo.IsDir() {
								return RestoreBackupResult{}, newAppError(http.StatusConflict, "CONFLICT", "Restore target conflicts with an existing file")
							}
						} else if !errors.Is(lerr, os.ErrNotExist) {
							return RestoreBackupResult{}, fmt.Errorf("stat existing restore ancestor %s: %w", anc, lerr)
						}
					}
				}
			}
			if isDir {
				if existingRoot != nil {
					if exInfo, lerr := existingRoot.Lstat(cleanRel); lerr == nil {
						if exInfo.Mode()&os.ModeSymlink != 0 {
							return RestoreBackupResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
						}
						if !exInfo.IsDir() {
							return RestoreBackupResult{}, newAppError(http.StatusConflict, "CONFLICT", "Restore target conflicts with an existing file")
						}
					} else if !errors.Is(lerr, os.ErrNotExist) {
						return RestoreBackupResult{}, fmt.Errorf("stat existing restore target %s: %w", cleanRel, lerr)
					}
				}
			} else {
				// #nosec G115 -- quotaBytes is positive after DiskQuotaMB > 0 check
				if zf.UncompressedSize64 > uint64(quotaBytes) {
					return RestoreBackupResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Restored files exceed disk quota (%d MB)", user.Plan.DiskQuotaMB))
				}
				// #nosec G115 -- bounded by positive quotaBytes above
				entrySize := int64(zf.UncompressedSize64)
				if archiveFilesBytes > quotaBytes-entrySize {
					return RestoreBackupResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Restored files exceed disk quota (%d MB)", user.Plan.DiskQuotaMB))
				}
				archiveFilesBytes += entrySize
				if existingRoot != nil {
					if _, seen := seenRestoreFiles[cleanRel]; !seen {
						seenRestoreFiles[cleanRel] = struct{}{}
						if exInfo, lerr := existingRoot.Lstat(cleanRel); lerr == nil {
							if exInfo.Mode()&os.ModeSymlink != 0 {
								return RestoreBackupResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
							}
							if exInfo.IsDir() {
								return RestoreBackupResult{}, newAppError(http.StatusConflict, "CONFLICT", "Restore target conflicts with an existing directory")
							}
							if exInfo.Mode().IsRegular() {
								overwriteBytes += exInfo.Size()
							}
						} else if !errors.Is(lerr, os.ErrNotExist) {
							return RestoreBackupResult{}, fmt.Errorf("stat existing restore target %s: %w", cleanRel, lerr)
						}
					}
				}
			}
			fileEntries = append(fileEntries, fileRestoreEntry{zf: zf, relPath: cleanRel, isDir: isDir})

		case input.RestoreDatabases && strings.HasPrefix(zf.Name, "databases/"):
			rawName := strings.TrimPrefix(zf.Name, "databases/")
			if rawName == "" || zf.FileInfo().IsDir() {
				continue
			}
			if strings.ContainsAny(rawName, "/\\") || !strings.HasSuffix(rawName, ".sql") {
				return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive contains invalid database entry")
			}
			dbName := strings.TrimSuffix(rawName, ".sql")
			if err := executor.ValidateDBIdentifier(dbName); err != nil {
				return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive contains invalid database identifier")
			}
			if _, ok := ownedDBs[dbName]; !ok {
				skippedDBs = append(skippedDBs, dbName)
				continue
			}
			// #nosec G115 -- dumpLimit is always positive
			if zf.UncompressedSize64 > uint64(dumpLimit) {
				return RestoreBackupResult{}, newAppError(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", fmt.Sprintf("Database dump %s exceeds maximum allowed size", dbName))
			}
			dbEntries = append(dbEntries, dbRestoreEntry{zf: zf, dbName: dbName})
		}
	}

	if input.RestoreFiles && len(fileEntries) > 0 {
		baseUsed := usedBytes - overwriteBytes
		if baseUsed < 0 {
			baseUsed = 0
		}
		if baseUsed+archiveFilesBytes > quotaBytes {
			return RestoreBackupResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Restored files exceed disk quota (%d MB)", user.Plan.DiskQuotaMB))
		}
	}

	// Pass 2: apply validated file restores atomically inside os.Root.
	restoredFiles := 0
	if input.RestoreFiles && len(fileEntries) > 0 {
		userRoot, rootErr := s.resolveVerifiedUserRoot(user.Username)
		if rootErr != nil {
			return RestoreBackupResult{}, rootErr
		}
		uRoot, openErr := openUserRoot(userRoot, true)
		if openErr != nil {
			return RestoreBackupResult{}, openErr
		}
		defer closeRoot(uRoot)

		currentUsed := usedBytes

		for _, entry := range fileEntries {
			if entry.isDir {
				if mkErr := ensureDirInRoot(uRoot, entry.relPath); mkErr != nil {
					return RestoreBackupResult{}, mkErr
				}
				continue
			}
			parent := path.Dir(entry.relPath)
			if parent != "." && parent != "" {
				if mkErr := ensureDirInRoot(uRoot, parent); mkErr != nil {
					return RestoreBackupResult{}, mkErr
				}
			}
			var existingSize int64
			if exInfo, lerr := uRoot.Lstat(entry.relPath); lerr == nil {
				if exInfo.Mode()&os.ModeSymlink != 0 {
					return RestoreBackupResult{}, newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
				}
				if exInfo.IsDir() {
					return RestoreBackupResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target path is a directory")
				}
				if exInfo.Mode().IsRegular() {
					existingSize = exInfo.Size()
				}
			} else if !errors.Is(lerr, os.ErrNotExist) {
				return RestoreBackupResult{}, fmt.Errorf("stat restore target %s: %w", entry.relPath, lerr)
			}
			baseForFile := currentUsed - existingSize
			if baseForFile < 0 {
				baseForFile = 0
			}
			remaining := quotaBytes - baseForFile
			if remaining < 0 {
				return RestoreBackupResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Restored files exceed disk quota (%d MB)", user.Plan.DiskQuotaMB))
			}
			rc, openEntryErr := entry.zf.Open()
			if openEntryErr != nil {
				return RestoreBackupResult{}, fmt.Errorf("open zip entry %s: %w", entry.relPath, openEntryErr)
			}
			writtenInfo, writeErr := atomicWriteInRoot(uRoot, entry.relPath, func(dst *os.File) error {
				n, copyErr := io.Copy(dst, io.LimitReader(rc, remaining+1))
				if copyErr != nil {
					return copyErr
				}
				if n > remaining {
					return newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Restored files exceed disk quota (%d MB)", user.Plan.DiskQuotaMB))
				}
				return nil
			})
			closeErr := rc.Close()
			if writeErr != nil {
				return RestoreBackupResult{}, writeErr
			}
			if closeErr != nil {
				return RestoreBackupResult{}, fmt.Errorf("close zip entry %s: %w", entry.relPath, closeErr)
			}
			currentUsed = baseForFile + writtenInfo.Size()
			restoredFiles++
		}
	}

	// Pass 3: restore only databases still owned by the authenticated user.
	restoredDBs := make([]string, 0, len(dbEntries))
	for _, entry := range dbEntries {
		rc, openEntryErr := entry.zf.Open()
		if openEntryErr != nil {
			return RestoreBackupResult{}, fmt.Errorf("open db dump %s: %w", entry.dbName, openEntryErr)
		}
		restoreErr := s.exec.RestoreDatabase(ctx, entry.dbName, &cappedSQLReader{r: rc, limit: dumpLimit})
		closeErr := rc.Close()
		if restoreErr != nil {
			if errors.Is(restoreErr, executor.ErrDumpTooLarge) {
				return RestoreBackupResult{}, newAppError(http.StatusRequestEntityTooLarge, "BACKUP_TOO_LARGE", fmt.Sprintf("Database dump %s exceeds maximum allowed size", entry.dbName))
			}
			return RestoreBackupResult{}, fmt.Errorf("restore database %s: %w", entry.dbName, restoreErr)
		}
		if closeErr != nil {
			return RestoreBackupResult{}, fmt.Errorf("close db dump %s: %w", entry.dbName, closeErr)
		}
		restoredDBs = append(restoredDBs, entry.dbName)
	}

	if skippedDBs == nil {
		skippedDBs = make([]string, 0)
	}
	details := fmt.Sprintf("backup=%s files=%d restored_dbs=%d skipped_dbs=%d", b.Filename, restoredFiles, len(restoredDBs), len(skippedDBs))
	if err := s.recordAudit(ctx, user.ID, "backup.restore", "backup", b.ID, details, ip); err != nil {
		return RestoreBackupResult{}, err
	}
	return RestoreBackupResult{
		RestoredFiles:     restoredFiles,
		RestoredDatabases: restoredDBs,
		SkippedDatabases:  skippedDBs,
	}, nil
}

func (s *PanelService) DeleteBackup(ctx context.Context, user store.User, backupID int64, ip string) error {
	if backupID <= 0 {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid backup id")
	}

	release, err := s.acquireBackupLock(user.ID)
	if err != nil {
		return err
	}
	defer release()

	b, err := s.store.GetUserBackupByID(ctx, user.ID, backupID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Backup not found")
		}
		return err
	}

	if backupFilenameRe.MatchString(b.Filename) && !strings.Contains(b.Filename, "..") {
		backupRoot, rootErr := s.openClientBackupRoot(user.Username, false)
		if rootErr == nil {
			if rmErr := backupRoot.Remove(b.Filename); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				closeRoot(backupRoot)
				return fmt.Errorf("remove backup file %s: %w", b.Filename, rmErr)
			}
			closeRoot(backupRoot)
		} else if !errors.Is(rootErr, os.ErrNotExist) {
			return rootErr
		}
	}

	if err := s.store.DeleteClientBackup(ctx, user.ID, b.ID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Backup not found")
		}
		return err
	}

	return s.recordAudit(ctx, user.ID, "backup.delete", "backup", b.ID, "backup="+b.Filename, ip)
}

func validateBackupFileRelPath(raw string) (string, error) {
	if raw == "" || strings.ContainsAny(raw, "\x00\\") || strings.HasPrefix(raw, "/") {
		return "", newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive contains invalid file path")
	}
	parts := strings.Split(raw, "/")
	for _, seg := range parts {
		if seg == "" || seg == "." || seg == ".." {
			return "", newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive contains unsafe file path")
		}
	}
	top := parts[0]
	if top == ".logs" || top == ".tmp" || strings.HasPrefix(top, atomicTempPrefix) {
		return "", newAppError(http.StatusForbidden, "FORBIDDEN", "Backup archive targets protected internal directory")
	}
	cleaned := path.Clean(raw)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.HasPrefix(cleaned, "/") {
		return "", newAppError(http.StatusBadRequest, "INVALID_ARCHIVE", "Backup archive contains unsafe file path")
	}
	return cleaned, nil
}

func ensureDirInRoot(root *os.Root, relDir string) error {
	cur := ""
	for _, seg := range strings.Split(relDir, "/") {
		if seg == "" || seg == "." {
			continue
		}
		if cur == "" {
			cur = seg
		} else {
			cur = cur + "/" + seg
		}
		info, err := root.Lstat(cur)
		if errors.Is(err, os.ErrNotExist) {
			// #nosec G301 -- 0770 is required for shared hostpanel group/ACL access with LXD client user (other bits are 0)
			if mkErr := root.Mkdir(cur, 0o770); mkErr != nil {
				return fmt.Errorf("create directory %s: %w", cur, mkErr)
			}
			continue
		}
		if err != nil {
			return fmt.Errorf("stat directory %s: %w", cur, err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return newAppError(http.StatusForbidden, "SYMLINK_FORBIDDEN", "Symlinks are not allowed")
		}
		if !info.IsDir() {
			return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target parent path is not a directory")
		}
	}
	return nil
}

func closeBackupWriters(zw *zip.Writer, f *os.File) {
	if err := zw.Close(); err != nil {
		slog.Warn("close zip writer after error failed", "error", err)
	}
	if err := f.Close(); err != nil {
		slog.Warn("close temp backup file after error failed", "error", err)
	}
}
