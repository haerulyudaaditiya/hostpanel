package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/store"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

const (
	SessionTTL = 24 * time.Hour

	bcryptCost        = 12
	minPasswordLength = 8
	maxPasswordLength = 72
	jwtIssuer         = "hostpanel"
)

var (
	usernameRe = regexp.MustCompile(`^[a-z][a-z0-9]{2,15}$`)

	reservedUsernames = map[string]struct{}{
		"root":      {},
		"admin":     {},
		"www-data":  {},
		"ubuntu":    {},
		"pma":       {},
		"panel":     {},
		"system":    {},
		"mysql":     {},
		"nobody":    {},
		"sftponly":  {},
		"hosting":   {},
		"hostpanel": {},
	}

	// #nosec G101 -- dummy bcrypt hash used only for constant-time missing-user login checks
	dummyBcryptHash = []byte("$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW")
)

type AuthError struct {
	Status  int
	Code    string
	Message string
}

func (e *AuthError) Error() string {
	return e.Message
}

func newAuthError(status int, code, message string) *AuthError {
	return &AuthError{
		Status:  status,
		Code:    code,
		Message: message,
	}
}

type SessionClaims struct {
	UserID       int64  `json:"uid"`
	Role         string `json:"role"`
	TokenVersion int    `json:"tv"`
	jwt.RegisteredClaims
}

type RegisterInput struct {
	Name     string `json:"name"`
	Username string `json:"username"`
	Email    string `json:"email"`
	Password string `json:"password"`
	PlanID   int64  `json:"plan_id"`
}

type LoginInput struct {
	Identifier string `json:"identifier"`
	Password   string `json:"password"`
}

type ChangePasswordInput struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

type AuthService struct {
	store     *store.Store
	jwtSecret []byte
	now       func() time.Time
}

func NewAuthService(st *store.Store, jwtSecret string) *AuthService {
	return &AuthService{
		store:     st,
		jwtSecret: []byte(jwtSecret),
		now:       time.Now,
	}
}

func (s *AuthService) SignToken(user store.User) (string, error) {
	now := s.now().UTC()
	claims := SessionClaims{
		UserID:       user.ID,
		Role:         user.Role,
		TokenVersion: user.TokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    jwtIssuer,
			Subject:   strconv.FormatInt(user.ID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(SessionTTL)),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.jwtSecret)
	if err != nil {
		return "", fmt.Errorf("sign session token: %w", err)
	}
	return signed, nil
}

func (s *AuthService) ParseToken(tokenStr string) (SessionClaims, error) {
	var claims SessionClaims
	token, err := jwt.ParseWithClaims(
		tokenStr,
		&claims,
		func(_ *jwt.Token) (any, error) {
			return s.jwtSecret, nil
		},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(jwtIssuer),
		jwt.WithTimeFunc(s.now),
	)
	if err != nil || !token.Valid || claims.UserID <= 0 || claims.TokenVersion <= 0 {
		return SessionClaims{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired session")
	}
	return claims, nil
}

func (s *AuthService) AuthenticateClaims(ctx context.Context, claims SessionClaims) (store.User, error) {
	user, err := s.store.GetUserByID(ctx, claims.UserID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Session is no longer valid")
		}
		return store.User{}, err
	}
	if user.TokenVersion != claims.TokenVersion {
		return store.User{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Session has been revoked")
	}
	if user.Status == store.UserStatusSuspended {
		return store.User{}, newAuthError(http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended")
	}
	return user, nil
}

func (s *AuthService) Register(ctx context.Context, input RegisterInput) (store.User, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" || len(name) > 100 {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Name must be between 1 and 100 characters")
	}

	if !usernameRe.MatchString(input.Username) {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Username must be 3 to 16 lowercase alphanumeric characters starting with a letter")
	}
	if _, reserved := reservedUsernames[input.Username]; reserved {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Username is reserved")
	}

	email := strings.ToLower(strings.TrimSpace(input.Email))
	if !isValidEmail(email) {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Valid email address is required")
	}

	if err := validatePassword(input.Password); err != nil {
		return store.User{}, err
	}
	if input.PlanID <= 0 {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Valid plan_id is required")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcryptCost)
	if err != nil {
		return store.User{}, fmt.Errorf("hash password: %w", err)
	}

	user, err := s.store.CreateUser(ctx, name, input.Username, email, string(hash), input.PlanID)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrUsernameTaken):
			return store.User{}, newAuthError(http.StatusConflict, "CONFLICT", "Username is already taken")
		case errors.Is(err, store.ErrEmailTaken):
			return store.User{}, newAuthError(http.StatusConflict, "CONFLICT", "Email is already registered")
		case errors.Is(err, store.ErrPlanNotFound):
			return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Selected plan is invalid or inactive")
		default:
			return store.User{}, err
		}
	}
	return user, nil
}

func (s *AuthService) Login(ctx context.Context, input LoginInput) (store.User, string, error) {
	identifier := strings.ToLower(strings.TrimSpace(input.Identifier))
	if identifier == "" || input.Password == "" || len(input.Password) > maxPasswordLength {
		return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
	}

	user, err := s.store.GetUserByIdentifier(ctx, identifier)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			if cmpErr := bcrypt.CompareHashAndPassword(dummyBcryptHash, []byte(input.Password)); cmpErr != nil {
				return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
			}
			return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
		}
		return store.User{}, "", err
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.Password)); err != nil {
		return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
	}

	if user.Status == store.UserStatusSuspended {
		return store.User{}, "", newAuthError(http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended. Contact an administrator.")
	}

	token, err := s.SignToken(user)
	if err != nil {
		return store.User{}, "", err
	}
	return user, token, nil
}

func (s *AuthService) ChangePassword(ctx context.Context, user store.User, input ChangePasswordInput) (string, error) {
	if input.CurrentPassword == "" || len(input.CurrentPassword) > maxPasswordLength {
		return "", newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
	}
	if err := validatePassword(input.NewPassword); err != nil {
		return "", err
	}
	if input.NewPassword == input.CurrentPassword {
		return "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "New password must differ from current password")
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.CurrentPassword)); err != nil {
		return "", newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcryptCost)
	if err != nil {
		return "", fmt.Errorf("hash new password: %w", err)
	}

	newVersion, err := s.store.UpdateUserPassword(ctx, user.ID, string(hash))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return "", newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Account not found")
		}
		return "", err
	}

	user.TokenVersion = newVersion
	token, err := s.SignToken(user)
	if err != nil {
		return "", err
	}
	return token, nil
}

func validatePassword(password string) error {
	if len(password) < minPasswordLength {
		return newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Password must be at least 8 characters")
	}
	if len(password) > maxPasswordLength {
		return newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Password must be at most 72 bytes")
	}
	return nil
}

func isValidEmail(email string) bool {
	if email == "" || len(email) > 254 {
		return false
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		return false
	}
	_, domain, ok := strings.Cut(email, "@")
	return ok && strings.Contains(domain, ".")
}
