package handler

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

const maxJSONBodyBytes = 1 << 20

type DataResponse struct {
	Data any `json:"data"`
}

type ErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type ErrorResponse struct {
	Error ErrorBody `json:"error"`
}

func WriteData(c echo.Context, status int, data any) error {
	return c.JSON(status, DataResponse{Data: data})
}

func WriteError(c echo.Context, status int, code, message string) error {
	return c.JSON(status, ErrorResponse{
		Error: ErrorBody{
			Code:    code,
			Message: message,
		},
	})
}

func HandleServiceError(c echo.Context, err error) error {
	var authErr *service.AuthError
	if errors.As(err, &authErr) {
		return WriteError(c, authErr.Status, authErr.Code, authErr.Message)
	}
	slog.Error("unhandled service error", "error", err, "path", c.Path())
	return WriteError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal server error")
}

func decodeJSON(c echo.Context, dst any) error {
	return decodeJSONWithLimit(c, dst, maxJSONBodyBytes)
}

func decodeOptionalJSON(c echo.Context, dst any) error {
	if c.Request().Body == nil || c.Request().ContentLength == 0 {
		return nil
	}
	dec := json.NewDecoder(io.LimitReader(c.Request().Body, maxJSONBodyBytes))
	dec.DisallowUnknownFields()

	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		if writeErr := WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid JSON request body"); writeErr != nil {
			return writeErr
		}
		return err
	}

	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		if writeErr := WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Request body must contain a single JSON object"); writeErr != nil {
			return writeErr
		}
		if err != nil {
			return err
		}
		return errors.New("trailing JSON data")
	}
	return nil
}

func decodeJSONWithLimit(c echo.Context, dst any, maxBytes int64) error {
	dec := json.NewDecoder(io.LimitReader(c.Request().Body, maxBytes))
	dec.DisallowUnknownFields()

	if err := dec.Decode(dst); err != nil {
		if writeErr := WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid JSON request body"); writeErr != nil {
			return writeErr
		}
		return err
	}

	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		if writeErr := WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Request body must contain a single JSON object"); writeErr != nil {
			return writeErr
		}
		if err != nil {
			return err
		}
		return errors.New("trailing JSON data")
	}
	return nil
}

func HTTPErrorHandler(err error, c echo.Context) {
	if c.Response().Committed {
		return
	}

	var httpErr *echo.HTTPError
	if errors.As(err, &httpErr) {
		code := "HTTP_ERROR"
		switch httpErr.Code {
		case http.StatusNotFound:
			code = "NOT_FOUND"
		case http.StatusMethodNotAllowed:
			code = "METHOD_NOT_ALLOWED"
		case http.StatusBadRequest:
			code = "BAD_REQUEST"
		case http.StatusUnauthorized:
			code = "UNAUTHORIZED"
		case http.StatusForbidden:
			code = "FORBIDDEN"
		}

		msg := http.StatusText(httpErr.Code)
		if str, ok := httpErr.Message.(string); ok && str != "" {
			msg = str
		}

		if writeErr := WriteError(c, httpErr.Code, code, msg); writeErr != nil {
			slog.Error("failed to write HTTP error response", "error", writeErr)
		}
		return
	}

	slog.Error("unhandled HTTP error", "error", err, "path", c.Path())
	if writeErr := WriteError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal server error"); writeErr != nil {
		slog.Error("failed to write internal error response", "error", writeErr)
	}
}
