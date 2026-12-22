package handler

import (
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

const (
	multipartMemoryBytes   = 8 << 20
	multipartOverheadBytes = 256 << 10
	fileTransferTimeout    = 5 * time.Minute
)

func (h *PanelHandler) ListFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.ListFiles(c.Request().Context(), user, c.QueryParam("path"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) GetFileContent(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.GetFileContent(c.Request().Context(), user, c.QueryParam("path"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) SaveFileContent(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.SaveFileContentInput
	if err := decodeJSONWithLimit(c, &input, service.MaxEditableFileBytes+64*1024); err != nil {
		return err
	}

	size, savedPath, err := h.panel.SaveFileContent(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"path": savedPath,
		"size": size,
	})
}

func (h *PanelHandler) CreateDir(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateDirInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	entry, err := h.panel.CreateDir(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"entry": entry})
}

func (h *PanelHandler) RenameFile(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.RenameFileInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	destPath, err := h.panel.RenameFile(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"path": destPath})
}

func (h *PanelHandler) BulkMoveFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.BulkMoveInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	moved, err := h.panel.BulkMoveFiles(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]int{"moved": moved})
}

func (h *PanelHandler) BulkDeleteFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.BulkDeleteInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	deleted, err := h.panel.DeleteFiles(c.Request().Context(), user, input.Paths, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]int{"deleted": deleted})
}

func (h *PanelHandler) DeleteFile(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var paths []string
	if raw := c.QueryParam("path"); strings.TrimSpace(raw) != "" {
		paths = []string{raw}
	} else if c.Request().ContentLength != 0 {
		var body struct {
			Path  string   `json:"path"`
			Paths []string `json:"paths"`
		}
		if err := decodeJSON(c, &body); err != nil {
			return err
		}
		if len(body.Paths) > 0 {
			paths = body.Paths
		} else if strings.TrimSpace(body.Path) != "" {
			paths = []string{body.Path}
		}
	}

	deleted, err := h.panel.DeleteFiles(c.Request().Context(), user, paths, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]int{"deleted": deleted})
}

func (h *PanelHandler) UploadFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	maxUploadMB := service.EffectiveMaxUploadMB(user.Plan)
	if maxUploadMB <= 0 {
		return WriteError(c, http.StatusForbidden, "FORBIDDEN", "Uploads are not permitted on current plan")
	}

	maxBodyBytes := int64(maxUploadMB)*1024*1024 + multipartOverheadBytes
	c.Request().Body = http.MaxBytesReader(c.Response(), c.Request().Body, maxBodyBytes)

	rc := http.NewResponseController(c.Response())
	deadline := time.Now().Add(fileTransferTimeout)
	if err := rc.SetReadDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend file upload read deadline failed", "error", err)
	}
	if err := rc.SetWriteDeadline(deadline); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend file upload write deadline failed", "error", err)
	}

	if err := c.Request().ParseMultipartForm(multipartMemoryBytes); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return WriteError(c, http.StatusRequestEntityTooLarge, "UPLOAD_TOO_LARGE", fmt.Sprintf("Upload exceeds %d MB limit", maxUploadMB))
		}
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid multipart upload request")
	}
	defer func() {
		if mf := c.Request().MultipartForm; mf != nil {
			if rmErr := mf.RemoveAll(); rmErr != nil {
				slog.Warn("cleanup multipart temp files failed", "error", rmErr)
			}
		}
	}()

	form := c.Request().MultipartForm
	var fileHeaders []*multipart.FileHeader
	for _, field := range []string{"files", "files[]", "file"} {
		fileHeaders = append(fileHeaders, form.File[field]...)
	}

	targetDir := c.QueryParam("path")
	if vals := form.Value["path"]; len(vals) > 0 {
		targetDir = vals[0]
	}

	res, err := h.panel.UploadFiles(c.Request().Context(), user, targetDir, fileHeaders, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, res)
}

func (h *PanelHandler) ExtractArchive(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.ExtractArchiveInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.panel.ExtractArchive(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) CompressFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CompressFilesInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend compress write deadline failed", "error", err)
	}

	res, err := h.panel.CompressFiles(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, res)
}

func (h *PanelHandler) BulkCopyFiles(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.BulkCopyInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend bulk copy write deadline failed", "error", err)
	}

	res, err := h.panel.BulkCopyFiles(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) DownloadFile(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	dl, err := h.panel.OpenDownloadFile(c.Request().Context(), user, c.QueryParam("path"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	defer func() {
		if closeErr := dl.Close(); closeErr != nil {
			slog.Warn("close download file failed", "error", closeErr)
		}
	}()

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend file download write deadline failed", "error", err)
	}

	if dl.IsDir {
		archiveName := dl.Name + ".zip"
		disposition := mime.FormatMediaType("attachment", map[string]string{"filename": archiveName})
		if disposition == "" {
			disposition = "attachment"
		}
		headers := c.Response().Header()
		headers.Set("Content-Type", "application/zip")
		headers.Set("Content-Disposition", disposition)
		headers.Set("X-Content-Type-Options", "nosniff")
		c.Response().WriteHeader(http.StatusOK)
		if err := dl.WriteZipTo(c.Response()); err != nil {
			slog.Warn("stream directory zip failed", "path", c.QueryParam("path"), "error", err)
		}
		return nil
	}

	disposition := mime.FormatMediaType("attachment", map[string]string{"filename": dl.Name})
	if disposition == "" {
		disposition = "attachment"
	}
	headers := c.Response().Header()
	headers.Set("Content-Disposition", disposition)
	headers.Set("X-Content-Type-Options", "nosniff")
	return c.Stream(http.StatusOK, "application/octet-stream", dl.File)
}

func (h *PanelHandler) GetErrorLog(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	lines := service.DefaultErrorLogLines
	if rawLines := strings.TrimSpace(c.QueryParam("lines")); rawLines != "" {
		parsed, err := strconv.Atoi(rawLines)
		if err != nil || parsed <= 0 {
			return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "lines must be a positive integer")
		}
		lines = parsed
	}

	logType := strings.TrimSpace(c.QueryParam("type"))
	if logType == "" && c.Path() == "/api/panel/logs/error" {
		logType = "error"
	}

	query := service.LogQuery{
		Type:      logType,
		Subdomain: c.QueryParam("subdomain"),
		Lines:     lines,
		Query:     c.QueryParam("q"),
		Level:     c.QueryParam("level"),
		Status:    c.QueryParam("status"),
	}

	res, err := h.panel.GetLogs(c.Request().Context(), user, query)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) ClearErrorLog(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	if err := h.panel.ClearErrorLog(c.Request().Context(), user, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "cleared"})
}

func (h *PanelHandler) ResetSFTPPassword(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.ResetSFTPPassword(c.Request().Context(), user, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}
