package middleware

import "github.com/labstack/echo/v4"

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type errorEnvelope struct {
	Error errorBody `json:"error"`
}

func writeError(c echo.Context, status int, code, message string) error {
	return c.JSON(status, errorEnvelope{
		Error: errorBody{
			Code:    code,
			Message: message,
		},
	})
}
