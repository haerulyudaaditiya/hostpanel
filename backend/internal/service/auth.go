package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"net/http"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/oauth"
	"hostpanel/internal/store"
	"hostpanel/internal/totp"
	"hostpanel/internal/turnstile"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

const (
	SessionTTL          = 24 * time.Hour
	ImpersonationTTL    = 60 * time.Minute
	Challenge2FATTL     = 5 * time.Minute
	OAuthStateTTL       = 10 * time.Minute
	ChallengePurpose2FA = "2fa_challenge"
	verifyEmailTTL      = 24 * time.Hour
	resetPasswordTTL    = 30 * time.Minute
	emailResendCooldown = 60 * time.Second
	max2FAFailures      = 5
	window2FAFailure    = 5 * time.Minute

	bcryptCost           = 12
	minPasswordLength    = 8
	maxPasswordLength    = 72
	autoUsernameMin      = 10000
	autoUsernameRange    = 90000 // [10000, 99999]
	autoUsernameAttempts = 10
	OAuthProviderGoogle    = "google"
	OAuthProviderGitHub    = "github"
	OAuthProviderGitHubApp = "github_app"
	OAuthModeLogin         = "login"
	OAuthModeLink          = "link"
	OAuthModeInstall       = "install"

	jwtIssuer      = "hostpanel"
	oauthJWTIssuer = "hostpanel-oauth"
)

// #nosec G101 -- dummy bcrypt hash used only for constant-time missing-user/no-password login checks
var dummyBcryptHash = []byte("$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW")

type AuthError = AppError

type impersonatorCtxKey struct{}

func WithImpersonator(ctx context.Context, info *ImpersonatorInfo) context.Context {
	if info == nil {
		return ctx
	}
	return context.WithValue(ctx, impersonatorCtxKey{}, info)
}

func ImpersonatorFromContext(ctx context.Context) (*ImpersonatorInfo, bool) {
	info, ok := ctx.Value(impersonatorCtxKey{}).(*ImpersonatorInfo)
	return info, ok && info != nil
}

func newAuthError(status int, code, message string) *AuthError {
	return newAppError(status, code, message)
}

type SessionClaims struct {
	UserID                   int64  `json:"uid"`
	Role                     string `json:"role"`
	TokenVersion             int    `json:"tv"`
	Purpose                  string `json:"purpose,omitempty"`
	ImpersonatorID           int64  `json:"imp_uid,omitempty"`
	ImpersonatorTokenVersion int    `json:"imp_tv,omitempty"`
	jwt.RegisteredClaims
}

type ImpersonatorInfo struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
}

type OAuthStateClaims struct {
	Provider   string `json:"provider"`
	Mode       string `json:"mode"`
	LinkUserID int64  `json:"link_uid,omitempty"`
	State      string `json:"state"`
	Verifier   string `json:"verifier,omitempty"`
	Plan       string `json:"plan,omitempty"`
	jwt.RegisteredClaims
}

type RegisterInput struct {
	Name           string `json:"name"`
	Email          string `json:"email"`
	Password       string `json:"password"`
	TurnstileToken string `json:"turnstile_token"`
}

type OnboardingInput struct {
	PlanID int64 `json:"plan_id"`
	Months int   `json:"months"`
}

type VerifyEmailInput struct {
	Token string `json:"token"`
}

type ForgotPasswordInput struct {
	Email          string `json:"email"`
	TurnstileToken string `json:"turnstile_token"`
}

type ResetPasswordInput struct {
	Token       string `json:"token"`
	NewPassword string `json:"new_password"`
}

type LoginInput struct {
	Email          string `json:"email"`
	Password       string `json:"password"`
	TurnstileToken string `json:"turnstile_token"`
}

type ChangePasswordInput struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

type LoginResult struct {
	User           *store.User
	SessionToken   string
	Requires2FA    bool
	ChallengeToken string
}

type OAuthLoginResult struct {
	User        store.User
	Token       string
	Requires2FA bool
	IsNew       bool
}

type Verify2FALoginInput struct {
	ChallengeToken string `json:"challenge_token"`
	Code           string `json:"code"`
}

type Setup2FAResult struct {
	Secret     string `json:"secret"`
	OTPAuthURL string `json:"otpauth_url"`
}

type Enable2FAInput struct {
	CurrentPassword string `json:"current_password"`
	Code            string `json:"code"`
}

type Enable2FAResult struct {
	TOTPEnabled   bool     `json:"totp_enabled"`
	RecoveryCodes []string `json:"recovery_codes"`
}

type Disable2FAInput struct {
	CurrentPassword string `json:"current_password"`
	Code            string `json:"code"`
}

type AuthDeps struct {
	AppOrigin string
	Mailer    mailer.Mailer
	Turnstile turnstile.Verifier
	Google    oauth.GoogleProvider
	GitHub    oauth.GitHubProvider
	GitHubApp oauth.GitHubAppProvider
	Now       func() time.Time
}

type totpFailureWindow struct {
	count   int
	resetAt time.Time
}

type AuthService struct {
	store            *store.Store
	jwtSecret        []byte
	appOrigin        string
	mailer           mailer.Mailer
	turnstile        turnstile.Verifier
	google           oauth.GoogleProvider
	github           oauth.GitHubProvider
	githubApp        oauth.GitHubAppProvider
	now              func() time.Time
	generateUsername func() (string, error)
	totpFailMu       sync.Mutex
	totpFailures     map[int64]totpFailureWindow
}

func NewAuthService(st *store.Store, jwtSecret string, deps ...AuthDeps) *AuthService {
	var d AuthDeps
	if len(deps) > 0 {
		d = deps[0]
	}
	if d.Mailer == nil {
		d.Mailer = mailer.NewDevLogMailer("HostPanel")
	}
	if d.Turnstile == nil {
		d.Turnstile = turnstile.NoopVerifier{}
	}
	nowFn := d.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &AuthService{
		store:            st,
		jwtSecret:        []byte(jwtSecret),
		appOrigin:        strings.TrimRight(strings.TrimSpace(d.AppOrigin), "/"),
		mailer:           d.Mailer,
		turnstile:        d.Turnstile,
		google:           d.Google,
		github:           d.GitHub,
		githubApp:        d.GitHubApp,
		now:              nowFn,
		generateUsername: generateAutoUsername,
		totpFailures:     make(map[int64]totpFailureWindow),
	}
}

func (s *AuthService) GoogleOAuthEnabled() bool {
	return s.google != nil && s.google.Enabled()
}

func (s *AuthService) GoogleAuthURL(state, codeChallenge string) string {
	return s.google.AuthURL(state, codeChallenge)
}

func (s *AuthService) GitHubOAuthEnabled() bool {
	return s.github != nil && s.github.Enabled()
}

func (s *AuthService) GitHubAuthURL(state string) string {
	return s.github.AuthURL(state)
}

func (s *AuthService) GitHubAppEnabled() bool {
	return s.githubApp != nil && s.githubApp.Enabled()
}

func (s *AuthService) GitHubAppInstallURL(state string) string {
	return s.githubApp.InstallURL(state)
}

func (s *AuthService) githubTokenKey() []byte {
	return []byte("hostpanel-github-oauth-v1:" + string(s.jwtSecret))
}

func (s *AuthService) SignToken(user store.User) (string, error) {
	return s.signSessionClaims(user, 0, 0, SessionTTL)
}

func (s *AuthService) SignImpersonationToken(target, actor store.User) (string, error) {
	return s.signSessionClaims(target, actor.ID, actor.TokenVersion, ImpersonationTTL)
}

func (s *AuthService) signSessionClaims(user store.User, impersonatorID int64, impersonatorTV int, ttl time.Duration) (string, error) {
	now := s.now().UTC()
	claims := SessionClaims{
		UserID:                   user.ID,
		Role:                     user.Role,
		TokenVersion:             user.TokenVersion,
		ImpersonatorID:           impersonatorID,
		ImpersonatorTokenVersion: impersonatorTV,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    jwtIssuer,
			Subject:   strconv.FormatInt(user.ID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.jwtSecret)
	if err != nil {
		return "", fmt.Errorf("sign session token: %w", err)
	}
	return signed, nil
}

func (s *AuthService) Sign2FAChallenge(user store.User) (string, error) {
	now := s.now().UTC()
	claims := SessionClaims{
		UserID:       user.ID,
		Role:         user.Role,
		TokenVersion: user.TokenVersion,
		Purpose:      ChallengePurpose2FA,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    jwtIssuer,
			Subject:   strconv.FormatInt(user.ID, 10),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(Challenge2FATTL)),
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.jwtSecret)
	if err != nil {
		return "", fmt.Errorf("sign 2fa challenge token: %w", err)
	}
	return signed, nil
}

func (s *AuthService) Parse2FAChallenge(tokenStr string) (SessionClaims, error) {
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
		return SessionClaims{}, newAuthError(http.StatusUnauthorized, "INVALID_CHALLENGE", "2FA verification session is invalid or expired")
	}
	if claims.Purpose != ChallengePurpose2FA || claims.ImpersonatorID != 0 {
		return SessionClaims{}, newAuthError(http.StatusUnauthorized, "INVALID_CHALLENGE", "2FA verification session is invalid or expired")
	}
	return claims, nil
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
	if claims.Purpose != "" {
		return SessionClaims{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired session")
	}
	if claims.ImpersonatorID < 0 ||
		(claims.ImpersonatorID > 0 && claims.ImpersonatorTokenVersion <= 0) ||
		(claims.ImpersonatorID == 0 && claims.ImpersonatorTokenVersion != 0) {
		return SessionClaims{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired session")
	}
	return claims, nil
}

func (s *AuthService) SignOAuthState(state, verifier, plan string) (string, error) {
	return s.SignGoogleOAuthState(state, verifier, OAuthModeLogin, plan, 0)
}

func (s *AuthService) SignGoogleOAuthState(state, verifier, mode, plan string, linkUserID int64) (string, error) {
	return s.signOAuthStateClaims(OAuthStateClaims{
		Provider:   OAuthProviderGoogle,
		Mode:       mode,
		LinkUserID: linkUserID,
		State:      state,
		Verifier:   verifier,
		Plan:       plan,
	})
}

func (s *AuthService) SignGitHubOAuthState(state, mode, plan string, linkUserID int64) (string, error) {
	return s.signOAuthStateClaims(OAuthStateClaims{
		Provider:   OAuthProviderGitHub,
		Mode:       mode,
		LinkUserID: linkUserID,
		State:      state,
		Plan:       plan,
	})
}

func (s *AuthService) SignGitHubAppState(state string, linkUserID int64) (string, error) {
	return s.signOAuthStateClaims(OAuthStateClaims{
		Provider:   OAuthProviderGitHubApp,
		Mode:       OAuthModeInstall,
		LinkUserID: linkUserID,
		State:      state,
	})
}

func (s *AuthService) signOAuthStateClaims(claims OAuthStateClaims) (string, error) {
	now := s.now().UTC()
	claims.RegisteredClaims = jwt.RegisteredClaims{
		Issuer:    oauthJWTIssuer,
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(OAuthStateTTL)),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(s.jwtSecret)
	if err != nil {
		return "", fmt.Errorf("sign oauth state: %w", err)
	}
	return signed, nil
}

func (s *AuthService) ParseOAuthState(tokenStr string) (OAuthStateClaims, error) {
	var claims OAuthStateClaims
	token, err := jwt.ParseWithClaims(
		tokenStr,
		&claims,
		func(_ *jwt.Token) (any, error) {
			return s.jwtSecret, nil
		},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(oauthJWTIssuer),
		jwt.WithTimeFunc(s.now),
	)
	if err != nil || !token.Valid || claims.State == "" {
		return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
	}
	switch claims.Provider {
	case OAuthProviderGoogle:
		if claims.Verifier == "" {
			return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
		}
		switch claims.Mode {
		case OAuthModeLogin:
			if claims.LinkUserID != 0 {
				return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
			}
		case OAuthModeLink:
			if claims.LinkUserID <= 0 {
				return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
			}
		default:
			return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
		}
	case OAuthProviderGitHub:
		switch claims.Mode {
		case OAuthModeLogin:
			if claims.LinkUserID != 0 {
				return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
			}
		case OAuthModeLink:
			if claims.LinkUserID <= 0 {
				return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
			}
		default:
			return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
		}
	case OAuthProviderGitHubApp:
		if claims.Mode != OAuthModeInstall || claims.LinkUserID <= 0 {
			return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
		}
	default:
		return OAuthStateClaims{}, newAuthError(http.StatusBadRequest, "OAUTH_FAILED", "Invalid or expired OAuth state")
	}
	return claims, nil
}

func (s *AuthService) AuthenticateClaims(ctx context.Context, claims SessionClaims) (store.User, error) {
	user, _, err := s.AuthenticateSession(ctx, claims)
	return user, err
}

func (s *AuthService) AuthenticateSession(ctx context.Context, claims SessionClaims) (store.User, *ImpersonatorInfo, error) {
	user, err := s.store.GetUserByID(ctx, claims.UserID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, nil, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Session is no longer valid")
		}
		return store.User{}, nil, err
	}
	if user.TokenVersion != claims.TokenVersion {
		return store.User{}, nil, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Session has been revoked")
	}

	if claims.ImpersonatorID > 0 {
		if user.Role != store.UserRoleUser || user.Status != store.UserStatusActive {
			return store.User{}, nil, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Impersonation session is no longer valid")
		}
		admin, adminErr := s.store.GetUserByID(ctx, claims.ImpersonatorID)
		if adminErr != nil {
			if errors.Is(adminErr, store.ErrNotFound) {
				return store.User{}, nil, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Impersonation session has been revoked")
			}
			return store.User{}, nil, adminErr
		}
		if admin.Role != store.UserRoleAdmin || admin.Status != store.UserStatusActive || admin.TokenVersion != claims.ImpersonatorTokenVersion {
			return store.User{}, nil, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Impersonation session has been revoked")
		}
		return user, &ImpersonatorInfo{ID: admin.ID, Username: admin.Username}, nil
	}

	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		return store.User{}, nil, newAuthError(http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended")
	}
	return user, nil, nil
}

func (s *AuthService) StartImpersonation(ctx context.Context, actor store.User, targetID int64, ip string) (store.User, string, error) {
	if targetID <= 0 {
		return store.User{}, "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid user id")
	}
	if actor.Role != store.UserRoleAdmin || actor.Status != store.UserStatusActive {
		return store.User{}, "", newAuthError(http.StatusForbidden, "FORBIDDEN", "Administrator access required")
	}
	if actor.ID == targetID {
		return store.User{}, "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot impersonate your own account")
	}

	target, err := s.store.GetUserByID(ctx, targetID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, "", newAuthError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return store.User{}, "", err
	}
	if target.Role != store.UserRoleUser {
		return store.User{}, "", newAuthError(http.StatusForbidden, "FORBIDDEN", "Cannot impersonate an administrator account")
	}
	if target.Status != store.UserStatusActive {
		return store.User{}, "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Only active user accounts can be impersonated")
	}

	token, err := s.SignImpersonationToken(target, actor)
	if err != nil {
		return store.User{}, "", err
	}
	actorID := actor.ID
	targetUserID := target.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "admin.impersonate_start",
		TargetType:   "user",
		TargetID:     strconv.FormatInt(target.ID, 10),
		Details:      "target_username=" + target.Username,
		IPAddress:    ip,
	}); err != nil {
		return store.User{}, "", err
	}
	return target, token, nil
}

func (s *AuthService) StopImpersonation(ctx context.Context, impersonatorID int64, target store.User, ip string) (store.User, string, error) {
	admin, err := s.store.GetUserByID(ctx, impersonatorID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, "", newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Impersonation session has been revoked")
		}
		return store.User{}, "", err
	}
	if admin.Role != store.UserRoleAdmin || admin.Status != store.UserStatusActive {
		return store.User{}, "", newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Impersonation session has been revoked")
	}

	token, err := s.SignToken(admin)
	if err != nil {
		return store.User{}, "", err
	}
	actorID := admin.ID
	targetUserID := target.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "admin.impersonate_stop",
		TargetType:   "user",
		TargetID:     strconv.FormatInt(target.ID, 10),
		Details:      "target_username=" + target.Username,
		IPAddress:    ip,
	}); err != nil {
		return store.User{}, "", err
	}
	return admin, token, nil
}

func (s *AuthService) Register(ctx context.Context, input RegisterInput, ip string) (store.User, string, error) {
	if err := s.verifyTurnstile(ctx, input.TurnstileToken, ip); err != nil {
		return store.User{}, "", err
	}

	name := strings.TrimSpace(input.Name)
	if name == "" || len(name) > 100 {
		return store.User{}, "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Name must be between 1 and 100 characters")
	}

	email := normalizeEmail(input.Email)
	if !isValidEmail(email) {
		return store.User{}, "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Valid email address is required")
	}

	if err := validatePassword(input.Password); err != nil {
		return store.User{}, "", err
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcryptCost)
	if err != nil {
		return store.User{}, "", fmt.Errorf("hash password: %w", err)
	}

	user, err := s.store.CreateOnboardingUser(ctx, name, email, string(hash))
	if err != nil {
		if errors.Is(err, store.ErrEmailTaken) {
			return store.User{}, "", newAuthError(http.StatusConflict, "CONFLICT", "Email is already registered")
		}
		return store.User{}, "", err
	}

	if err := s.issueAndSendVerifyEmail(ctx, user); err != nil {
		slog.Warn("failed to send verification email after registration", "user_id", user.ID, "error", err)
	}

	if err := s.recordAuthAudit(ctx, user.ID, "auth.register", "method=email", ip); err != nil {
		return store.User{}, "", err
	}

	token, err := s.SignToken(user)
	if err != nil {
		return store.User{}, "", err
	}
	return user, token, nil
}

func generateAutoUsername() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(autoUsernameRange))
	if err != nil {
		return "", fmt.Errorf("generate auto username: %w", err)
	}
	username := fmt.Sprintf("hp%d", autoUsernameMin+n.Int64())
	if err := executor.ValidateUsername(username); err != nil {
		return "", fmt.Errorf("validate generated username: %w", err)
	}
	return username, nil
}

func (s *AuthService) CompleteOnboarding(ctx context.Context, user store.User, input OnboardingInput, ip string) (store.User, error) {
	if user.Status != store.UserStatusOnboarding {
		return store.User{}, newAuthError(http.StatusConflict, "INVALID_STATE", "Onboarding has already been completed")
	}
	if input.PlanID <= 0 {
		return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_PLAN", "Valid plan_id is required")
	}
	months := input.Months
	if months == 0 {
		months = 1
	}
	if !isValidBillingMonths(months) {
		return store.User{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "months must be 1, 3, or 6")
	}

	plan, err := s.store.GetActivePlanByID(ctx, input.PlanID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_PLAN", "Selected plan is invalid or inactive")
		}
		return store.User{}, err
	}
	if plan.PriceIDR <= 0 {
		return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_PLAN", "Selected plan has no valid price")
	}
	amountIDR := plan.PriceIDR * months

	gen := s.generateUsername
	if gen == nil {
		gen = generateAutoUsername
	}

	var (
		updated  store.User
		inv      store.Invoice
		username string
	)
	now := s.now().UTC()
	for range autoUsernameAttempts {
		candidate, err := gen()
		if err != nil {
			return store.User{}, err
		}
		if err := executor.ValidateUsername(candidate); err != nil {
			return store.User{}, fmt.Errorf("validate generated username: %w", err)
		}
		invoiceNumber, err := generateInvoiceNumber(now)
		if err != nil {
			return store.User{}, err
		}
		resUser, resInv, err := s.store.CompleteOnboardingWithInvoice(
			ctx, user.ID, candidate, input.PlanID, invoiceNumber, months, amountIDR,
		)
		if err == nil {
			updated = resUser
			inv = resInv
			username = candidate
			break
		}
		if errors.Is(err, store.ErrUsernameTaken) || errors.Is(err, store.ErrInvoiceNumberTaken) {
			continue
		}
		switch {
		case errors.Is(err, store.ErrPlanNotFound):
			return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_PLAN", "Selected plan is invalid or inactive")
		case errors.Is(err, store.ErrInvalidState):
			return store.User{}, newAuthError(http.StatusConflict, "INVALID_STATE", "Onboarding has already been completed")
		default:
			return store.User{}, err
		}
	}
	if username == "" {
		return store.User{}, newAuthError(http.StatusInternalServerError, "INTERNAL_ERROR", "Unable to allocate system username. Please try again.")
	}

	details := fmt.Sprintf("username=%s plan_id=%d months=%d invoice=%s", username, input.PlanID, months, inv.InvoiceNumber)
	if err := s.recordAuthAudit(ctx, user.ID, "auth.onboarding_completed", details, ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AuthService) VerifyEmail(ctx context.Context, rawToken, ip string) (store.User, error) {
	token := strings.TrimSpace(rawToken)
	if token == "" {
		return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_TOKEN", "Verification token is required")
	}

	tokenHash := hashAuthToken(token)
	userID, err := s.store.ConsumeAuthToken(ctx, store.TokenPurposeVerifyEmail, tokenHash, s.now().UTC())
	if err != nil {
		switch {
		case errors.Is(err, store.ErrTokenExpired):
			return store.User{}, newAuthError(http.StatusBadRequest, "TOKEN_EXPIRED", "Verification token has expired")
		case errors.Is(err, store.ErrTokenNotFound), errors.Is(err, store.ErrTokenUsed):
			return store.User{}, newAuthError(http.StatusBadRequest, "INVALID_TOKEN", "Verification token is invalid or already used")
		default:
			return store.User{}, err
		}
	}

	updated, err := s.store.MarkEmailVerified(ctx, userID)
	if err != nil {
		return store.User{}, err
	}
	if err := s.recordAuthAudit(ctx, userID, "auth.email_verified", "", ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AuthService) ResendVerification(ctx context.Context, user store.User) (bool, error) {
	if user.EmailVerified {
		return true, nil
	}
	if err := s.enforceTokenCooldown(ctx, user.ID, store.TokenPurposeVerifyEmail); err != nil {
		return false, err
	}
	if err := s.issueAndSendVerifyEmail(ctx, user); err != nil {
		return false, fmt.Errorf("send verification email: %w", err)
	}
	return false, nil
}

func (s *AuthService) ForgotPassword(ctx context.Context, input ForgotPasswordInput, ip string) error {
	if err := s.verifyTurnstile(ctx, input.TurnstileToken, ip); err != nil {
		return err
	}
	email := normalizeEmail(input.Email)
	if !isValidEmail(email) {
		return newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Valid email address is required")
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		return nil
	}
	if err := s.enforceTokenCooldown(ctx, user.ID, store.TokenPurposeResetPassword); err != nil {
		// Suppress cooldown errors to avoid leaking account existence.
		return nil
	}

	rawToken, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return err
	}
	exp := s.now().UTC().Add(resetPasswordTTL)
	if err := s.store.ReplaceAuthToken(ctx, user.ID, store.TokenPurposeResetPassword, hashAuthToken(rawToken), exp); err != nil {
		return err
	}
	resetURL := s.buildFrontendURL("/reset-password", rawToken)
	if err := s.mailer.SendPasswordReset(ctx, user.Email, user.Name, resetURL); err != nil {
		slog.Warn("failed to send password reset email", "user_id", user.ID, "error", err)
	}
	return nil
}

func (s *AuthService) ResetPassword(ctx context.Context, input ResetPasswordInput, ip string) error {
	token := strings.TrimSpace(input.Token)
	if token == "" {
		return newAuthError(http.StatusBadRequest, "INVALID_TOKEN", "Reset token is required")
	}
	if err := validatePassword(input.NewPassword); err != nil {
		return err
	}

	userID, err := s.store.ConsumeAuthToken(ctx, store.TokenPurposeResetPassword, hashAuthToken(token), s.now().UTC())
	if err != nil {
		switch {
		case errors.Is(err, store.ErrTokenExpired):
			return newAuthError(http.StatusBadRequest, "TOKEN_EXPIRED", "Reset token has expired")
		case errors.Is(err, store.ErrTokenNotFound), errors.Is(err, store.ErrTokenUsed):
			return newAuthError(http.StatusBadRequest, "INVALID_TOKEN", "Reset token is invalid or already used")
		default:
			return err
		}
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcryptCost)
	if err != nil {
		return fmt.Errorf("hash reset password: %w", err)
	}
	if _, err := s.store.UpdateUserPassword(ctx, userID, string(hash)); err != nil {
		return err
	}
	return s.recordAuthAudit(ctx, userID, "auth.password_reset", "", ip)
}

func (s *AuthService) rejectInvalidLogin(ctx context.Context, targetUserID *int64, password, ip string) (LoginResult, error) {
	candidate := password
	if candidate == "" || len(candidate) > maxPasswordLength {
		candidate = "invalid-login-placeholder"
	}
	if cmpErr := bcrypt.CompareHashAndPassword(dummyBcryptHash, []byte(candidate)); cmpErr != nil {
		s.recordFailedLoginAudit(ctx, targetUserID, "invalid_credentials", ip)
		return LoginResult{}, newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
	}
	s.recordFailedLoginAudit(ctx, targetUserID, "invalid_credentials", ip)
	return LoginResult{}, newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
}

func (s *AuthService) Login(ctx context.Context, input LoginInput, ip string) (LoginResult, error) {
	if err := s.verifyTurnstile(ctx, input.TurnstileToken, ip); err != nil {
		return LoginResult{}, err
	}

	email := normalizeEmail(input.Email)
	if !isValidEmail(email) || input.Password == "" || len(input.Password) > maxPasswordLength {
		return s.rejectInvalidLogin(ctx, nil, input.Password, ip)
	}

	user, err := s.store.GetUserByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return s.rejectInvalidLogin(ctx, nil, input.Password, ip)
		}
		return LoginResult{}, err
	}

	if !user.HasPassword {
		return s.rejectInvalidLogin(ctx, &user.ID, input.Password, ip)
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.Password)); err != nil {
		s.recordFailedLoginAudit(ctx, &user.ID, "invalid_credentials", ip)
		return LoginResult{}, newAuthError(http.StatusUnauthorized, "INVALID_CREDENTIALS", "Invalid credentials")
	}

	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		s.recordFailedLoginAudit(ctx, &user.ID, "account_suspended", ip)
		return LoginResult{}, newAuthError(http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended. Contact an administrator.")
	}

	if user.TOTPEnabled {
		challenge, err := s.Sign2FAChallenge(user)
		if err != nil {
			return LoginResult{}, err
		}
		return LoginResult{
			Requires2FA:    true,
			ChallengeToken: challenge,
		}, nil
	}

	token, err := s.SignToken(user)
	if err != nil {
		return LoginResult{}, err
	}
	if err := s.recordAuthAudit(ctx, user.ID, "auth.login", "method=password", ip); err != nil {
		return LoginResult{}, err
	}
	return LoginResult{
		User:         &user,
		SessionToken: token,
	}, nil
}

func (s *AuthService) is2FARateLimited(userID int64) bool {
	now := s.now().UTC()
	s.totpFailMu.Lock()
	defer s.totpFailMu.Unlock()
	entry, ok := s.totpFailures[userID]
	if !ok {
		return false
	}
	if !now.Before(entry.resetAt) {
		delete(s.totpFailures, userID)
		return false
	}
	return entry.count >= max2FAFailures
}

func (s *AuthService) record2FAFailure(userID int64) {
	now := s.now().UTC()
	s.totpFailMu.Lock()
	defer s.totpFailMu.Unlock()
	if len(s.totpFailures) > 1024 {
		for k, v := range s.totpFailures {
			if !now.Before(v.resetAt) {
				delete(s.totpFailures, k)
			}
		}
	}
	entry, ok := s.totpFailures[userID]
	if !ok || !now.Before(entry.resetAt) {
		s.totpFailures[userID] = totpFailureWindow{
			count:   1,
			resetAt: now.Add(window2FAFailure),
		}
		return
	}
	entry.count++
	s.totpFailures[userID] = entry
}

func (s *AuthService) clear2FAFailures(userID int64) {
	s.totpFailMu.Lock()
	defer s.totpFailMu.Unlock()
	delete(s.totpFailures, userID)
}

func (s *AuthService) VerifyLogin2FA(ctx context.Context, input Verify2FALoginInput, ip string) (store.User, string, error) {
	claims, err := s.Parse2FAChallenge(strings.TrimSpace(input.ChallengeToken))
	if err != nil {
		return store.User{}, "", err
	}
	user, err := s.store.GetUserByID(ctx, claims.UserID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CHALLENGE", "2FA verification session is invalid or expired")
		}
		return store.User{}, "", err
	}
	if user.TokenVersion != claims.TokenVersion || !user.TOTPEnabled {
		return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_CHALLENGE", "2FA verification session is invalid or expired")
	}
	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		return store.User{}, "", newAuthError(http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended. Contact an administrator.")
	}
	if s.is2FARateLimited(user.ID) {
		return store.User{}, "", newAuthError(http.StatusTooManyRequests, "RATE_LIMITED", "Too many failed 2FA attempts. Please try again later.")
	}

	method, ok, err := s.verifyAndConsume2FACode(ctx, user, input.Code)
	if err != nil {
		return store.User{}, "", err
	}
	if !ok {
		s.record2FAFailure(user.ID)
		s.recordFailedLoginAudit(ctx, &user.ID, "invalid_2fa", ip)
		return store.User{}, "", newAuthError(http.StatusUnauthorized, "INVALID_2FA_CODE", "Invalid or already used verification code")
	}
	s.clear2FAFailures(user.ID)

	token, err := s.SignToken(user)
	if err != nil {
		return store.User{}, "", err
	}
	if err := s.recordAuthAudit(ctx, user.ID, "auth.login", "method="+method, ip); err != nil {
		return store.User{}, "", err
	}
	return user, token, nil
}

func (s *AuthService) Setup2FA(ctx context.Context, user store.User) (Setup2FAResult, error) {
	if user.TOTPEnabled {
		return Setup2FAResult{}, newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is already enabled")
	}
	secret, err := totp.GenerateSecret()
	if err != nil {
		return Setup2FAResult{}, err
	}
	enc, err := totp.EncryptSecret(secret, s.jwtSecret)
	if err != nil {
		return Setup2FAResult{}, err
	}
	if err := s.store.SetPendingTOTPSecret(ctx, user.ID, enc); err != nil {
		if errors.Is(err, store.ErrInvalidState) {
			return Setup2FAResult{}, newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is already enabled")
		}
		return Setup2FAResult{}, err
	}
	return Setup2FAResult{
		Secret:     secret,
		OTPAuthURL: totp.FormatOTPAuthURL("HostPanel", user.Email, secret),
	}, nil
}

func (s *AuthService) Enable2FA(ctx context.Context, user store.User, input Enable2FAInput, ip string) (Enable2FAResult, error) {
	if user.TOTPEnabled {
		return Enable2FAResult{}, newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is already enabled")
	}
	if user.TOTPSecretEnc == "" {
		return Enable2FAResult{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Start 2FA setup before enabling")
	}
	if user.HasPassword {
		if input.CurrentPassword == "" || len(input.CurrentPassword) > maxPasswordLength {
			return Enable2FAResult{}, newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
		if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.CurrentPassword)); err != nil {
			return Enable2FAResult{}, newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
	}

	secret, err := totp.DecryptSecret(user.TOTPSecretEnc, s.jwtSecret)
	if err != nil {
		return Enable2FAResult{}, newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "Pending 2FA setup is invalid. Please restart setup.")
	}
	matchedStep, ok, err := totp.VerifyCode(secret, input.Code, s.now().UTC())
	if err != nil {
		return Enable2FAResult{}, err
	}
	if !ok {
		return Enable2FAResult{}, newAuthError(http.StatusBadRequest, "INVALID_2FA_CODE", "Invalid authenticator code")
	}

	plainCodes, hashes, err := totp.GenerateRecoveryCodes()
	if err != nil {
		return Enable2FAResult{}, err
	}
	hashesJSON, err := json.Marshal(hashes)
	if err != nil {
		return Enable2FAResult{}, fmt.Errorf("marshal recovery hashes: %w", err)
	}
	if _, err := s.store.EnableTOTP(ctx, user.ID, user.TOTPSecretEnc, string(hashesJSON), matchedStep); err != nil {
		if errors.Is(err, store.ErrInvalidState) {
			return Enable2FAResult{}, newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is already enabled")
		}
		return Enable2FAResult{}, err
	}
	if err := s.recordAuthAudit(ctx, user.ID, "auth.2fa_enable", "", ip); err != nil {
		return Enable2FAResult{}, err
	}
	return Enable2FAResult{
		TOTPEnabled:   true,
		RecoveryCodes: plainCodes,
	}, nil
}

func (s *AuthService) Disable2FA(ctx context.Context, user store.User, input Disable2FAInput, ip string) error {
	if !user.TOTPEnabled {
		return newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is not enabled")
	}
	if user.HasPassword {
		if input.CurrentPassword == "" || len(input.CurrentPassword) > maxPasswordLength {
			return newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
		if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.CurrentPassword)); err != nil {
			return newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
	}

	_, ok, err := s.verifyAndConsume2FACode(ctx, user, input.Code)
	if err != nil {
		return err
	}
	if !ok {
		return newAuthError(http.StatusBadRequest, "INVALID_2FA_CODE", "Invalid or already used verification code")
	}

	if _, err := s.store.DisableTOTP(ctx, user.ID); err != nil {
		if errors.Is(err, store.ErrInvalidState) {
			return newAuthError(http.StatusConflict, "INVALID_STATE", "2FA is not enabled")
		}
		return err
	}
	return s.recordAuthAudit(ctx, user.ID, "auth.2fa_disable", "", ip)
}

func (s *AuthService) verifyAndConsume2FACode(ctx context.Context, user store.User, rawCode string) (string, bool, error) {
	if user.TOTPSecretEnc != "" {
		secret, decErr := totp.DecryptSecret(user.TOTPSecretEnc, s.jwtSecret)
		if decErr == nil {
			matchedStep, ok, verErr := totp.VerifyCode(secret, rawCode, s.now().UTC())
			if verErr != nil {
				return "", false, verErr
			}
			if ok {
				advanced, advErr := s.store.AdvanceTOTPLastStep(ctx, user.ID, matchedStep)
				if advErr != nil {
					return "", false, advErr
				}
				if advanced {
					return "2fa", true, nil
				}
				return "", false, nil
			}
		}
	}

	var storedHashes []string
	if strings.TrimSpace(user.TOTPRecoveryHashes) != "" {
		if err := json.Unmarshal([]byte(user.TOTPRecoveryHashes), &storedHashes); err != nil {
			storedHashes = nil
		}
	}
	remaining, matched := totp.MatchRecoveryCode(rawCode, storedHashes)
	if !matched {
		return "", false, nil
	}
	nextJSON, err := json.Marshal(remaining)
	if err != nil {
		return "", false, fmt.Errorf("marshal remaining recovery hashes: %w", err)
	}
	updated, err := s.store.UpdateTOTPRecoveryHashes(ctx, user.ID, user.TOTPRecoveryHashes, string(nextJSON))
	if err != nil {
		return "", false, err
	}
	if !updated {
		return "", false, nil
	}
	return "2fa_recovery", true, nil
}

func (s *AuthService) ChangePassword(ctx context.Context, user store.User, input ChangePasswordInput, ip string) (string, error) {
	if err := validatePassword(input.NewPassword); err != nil {
		return "", err
	}

	if user.HasPassword {
		if input.CurrentPassword == "" || len(input.CurrentPassword) > maxPasswordLength {
			return "", newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
		if input.NewPassword == input.CurrentPassword {
			return "", newAuthError(http.StatusBadRequest, "VALIDATION_ERROR", "New password must differ from current password")
		}
		if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(input.CurrentPassword)); err != nil {
			return "", newAuthError(http.StatusBadRequest, "INVALID_CURRENT_PASSWORD", "Current password is incorrect")
		}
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
	if err := s.recordAuthAudit(ctx, user.ID, "auth.password_change", "", ip); err != nil {
		return "", err
	}
	return token, nil
}

func (s *AuthService) LogoutAll(ctx context.Context, user store.User, ip string) error {
	if _, err := s.store.BumpTokenVersion(ctx, user.ID); err != nil {
		return err
	}
	return s.recordAuthAudit(ctx, user.ID, "auth.logout_all", "", ip)
}

func (s *AuthService) HandleGoogleCallback(ctx context.Context, code, codeVerifier, ip string) (OAuthLoginResult, string, error) {
	if !s.GoogleOAuthEnabled() {
		return OAuthLoginResult{}, "oauth_disabled", errors.New("google oauth is disabled")
	}

	gUser, err := s.google.ExchangeAndFetchUser(ctx, code, codeVerifier)
	if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}
	if !gUser.EmailVerified {
		return OAuthLoginResult{}, "email_not_verified", errors.New("google email is not verified")
	}

	email := normalizeEmail(gUser.Email)
	user, err := s.store.GetUserByGoogleSub(ctx, gUser.Sub)
	if errors.Is(err, store.ErrNotFound) {
		existing, emailErr := s.store.GetUserByEmail(ctx, email)
		switch {
		case emailErr == nil:
			if existing.Role == store.UserRoleAdmin {
				return OAuthLoginResult{}, "admin_oauth_forbidden", errors.New("admin auto-link forbidden")
			}
			if existing.Status == store.UserStatusSuspended && !existing.IsBillingSuspended() {
				return OAuthLoginResult{}, "account_suspended", errors.New("account is suspended")
			}
			if existing.GoogleLinked && existing.GoogleSub != gUser.Sub {
				return OAuthLoginResult{}, "oauth_conflict", errors.New("email linked to another google account")
			}
			var auditDetails string
			if !existing.EmailVerified {
				if existing.Status != store.UserStatusOnboarding {
					return OAuthLoginResult{}, "oauth_conflict", errors.New("unverified account already completed onboarding")
				}
				user, err = s.store.LinkGoogleAccountUnverified(ctx, existing.ID, gUser.Sub)
				if err != nil {
					if errors.Is(err, store.ErrInvalidState) {
						return OAuthLoginResult{}, "oauth_conflict", err
					}
					return OAuthLoginResult{}, "oauth_failed", err
				}
				auditDetails = "reset_unverified=true"
			} else {
				user, err = s.store.LinkGoogleAccount(ctx, existing.ID, gUser.Sub)
				if err != nil {
					return OAuthLoginResult{}, "oauth_failed", err
				}
			}
			if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.google_linked", auditDetails, ip); auditErr != nil {
				return OAuthLoginResult{}, "oauth_failed", auditErr
			}
		case errors.Is(emailErr, store.ErrNotFound):
			name := strings.TrimSpace(gUser.Name)
			if name == "" {
				name, _, _ = strings.Cut(email, "@")
			}
			if len(name) > 100 {
				name = name[:100]
			}
			user, err = s.store.CreateGoogleUser(ctx, name, email, gUser.Sub)
			if err != nil {
				return OAuthLoginResult{}, "oauth_failed", err
			}
			if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.register", "method=google", ip); auditErr != nil {
				return OAuthLoginResult{}, "oauth_failed", auditErr
			}
		default:
			return OAuthLoginResult{}, "oauth_failed", emailErr
		}
	} else if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}

	if user.Role == store.UserRoleAdmin {
		return OAuthLoginResult{}, "admin_oauth_forbidden", errors.New("admin oauth forbidden")
	}
	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		return OAuthLoginResult{}, "account_suspended", errors.New("account is suspended")
	}
	if user.TOTPEnabled {
		challenge, chErr := s.Sign2FAChallenge(user)
		if chErr != nil {
			return OAuthLoginResult{}, "oauth_failed", chErr
		}
		return OAuthLoginResult{
			User:        user,
			Token:       challenge,
			Requires2FA: true,
		}, "", nil
	}

	token, err := s.SignToken(user)
	if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}
	if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.login", "method=google", ip); auditErr != nil {
		return OAuthLoginResult{}, "oauth_failed", auditErr
	}
	return OAuthLoginResult{
		User:  user,
		Token: token,
	}, "", nil
}

func (s *AuthService) HandleGoogleLinkCallback(ctx context.Context, user store.User, code, codeVerifier, ip string) (store.User, string, error) {
	if !s.GoogleOAuthEnabled() {
		return store.User{}, "disabled", errors.New("google oauth is disabled")
	}

	gUser, err := s.google.ExchangeAndFetchUser(ctx, code, codeVerifier)
	if err != nil {
		return store.User{}, "oauth_failed", err
	}

	existing, err := s.store.GetUserByGoogleSub(ctx, gUser.Sub)
	if err == nil && existing.ID != user.ID {
		return store.User{}, "google_already_linked", errors.New("google account already linked to another user")
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return store.User{}, "oauth_failed", err
	}

	updated, err := s.store.UpdateUserGoogleConnection(ctx, user.ID, gUser.Sub)
	if err != nil {
		if errors.Is(err, store.ErrGoogleSubTaken) {
			return store.User{}, "google_already_linked", err
		}
		return store.User{}, "oauth_failed", err
	}

	if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.google_connected", "", ip); auditErr != nil {
		return store.User{}, "oauth_failed", auditErr
	}
	return updated, "", nil
}

func (s *AuthService) DisconnectGoogle(ctx context.Context, user store.User, ip string) (store.User, error) {
	if !user.GoogleLinked {
		return store.User{}, newAuthError(http.StatusConflict, "INVALID_STATE", "Google account is not connected")
	}
	if !user.HasPassword && !user.GitHubConnected {
		return store.User{}, newAuthError(
			http.StatusBadRequest,
			"LAST_AUTH_METHOD",
			"Atur password terlebih dahulu sebelum memutuskan koneksi Google.",
		)
	}

	updated, err := s.store.ClearUserGoogleConnection(ctx, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Account not found")
		}
		return store.User{}, err
	}

	if err := s.recordAuthAudit(ctx, user.ID, "auth.google_disconnected", "", ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AuthService) HandleGitHubLoginCallback(ctx context.Context, code, ip string) (OAuthLoginResult, string, error) {
	if !s.GitHubOAuthEnabled() {
		return OAuthLoginResult{}, "disabled", errors.New("github oauth is disabled")
	}

	ghUser, err := s.github.ExchangeAndFetchUser(ctx, code)
	if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}
	tokenEnc, err := totp.EncryptString(ghUser.AccessToken, s.githubTokenKey())
	if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}

	isNew := false
	user, err := s.store.GetUserByGitHubID(ctx, ghUser.ID)
	switch {
	case err == nil:
		if user.Role == store.UserRoleAdmin {
			return OAuthLoginResult{}, "admin_sso_blocked", errors.New("admin github sso blocked")
		}
		if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
			return OAuthLoginResult{}, "account_suspended", errors.New("account is suspended")
		}
		user, err = s.store.UpdateUserGitHubConnection(ctx, user.ID, ghUser.ID, ghUser.Username, tokenEnc, ghUser.Scope)
		if err != nil {
			if errors.Is(err, store.ErrGitHubIDTaken) {
				return OAuthLoginResult{}, "github_already_linked", err
			}
			return OAuthLoginResult{}, "oauth_failed", err
		}
	case errors.Is(err, store.ErrNotFound):
		if !ghUser.EmailVerified || strings.TrimSpace(ghUser.Email) == "" {
			return OAuthLoginResult{}, "email_not_verified", errors.New("github email is not verified")
		}
		email := normalizeEmail(ghUser.Email)
		existing, emailErr := s.store.GetUserByEmail(ctx, email)
		switch {
		case emailErr == nil:
			if existing.Role == store.UserRoleAdmin {
				return OAuthLoginResult{}, "admin_sso_blocked", errors.New("admin github sso blocked")
			}
			if existing.Status == store.UserStatusSuspended && !existing.IsBillingSuspended() {
				return OAuthLoginResult{}, "account_suspended", errors.New("account is suspended")
			}
			if existing.GitHubConnected && existing.GitHubID != ghUser.ID {
				return OAuthLoginResult{}, "github_already_linked", errors.New("email linked to another github account")
			}
			auditDetails := "username=" + ghUser.Username
			if !existing.EmailVerified {
				if existing.Status != store.UserStatusOnboarding {
					return OAuthLoginResult{}, "oauth_conflict", errors.New("unverified account already completed onboarding")
				}
				user, err = s.store.LinkGitHubAccountUnverified(ctx, existing.ID, ghUser.ID, ghUser.Username, tokenEnc, ghUser.Scope)
				if err != nil {
					if errors.Is(err, store.ErrInvalidState) {
						return OAuthLoginResult{}, "oauth_conflict", err
					}
					if errors.Is(err, store.ErrGitHubIDTaken) {
						return OAuthLoginResult{}, "github_already_linked", err
					}
					return OAuthLoginResult{}, "oauth_failed", err
				}
				auditDetails += " reset_unverified=true"
			} else {
				user, err = s.store.UpdateUserGitHubConnection(ctx, existing.ID, ghUser.ID, ghUser.Username, tokenEnc, ghUser.Scope)
				if err != nil {
					if errors.Is(err, store.ErrGitHubIDTaken) {
						return OAuthLoginResult{}, "github_already_linked", err
					}
					return OAuthLoginResult{}, "oauth_failed", err
				}
			}
			if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.github_connected", auditDetails, ip); auditErr != nil {
				return OAuthLoginResult{}, "oauth_failed", auditErr
			}
		case errors.Is(emailErr, store.ErrNotFound):
			name := strings.TrimSpace(ghUser.Name)
			if name == "" {
				name = strings.TrimSpace(ghUser.Username)
			}
			if name == "" {
				name, _, _ = strings.Cut(email, "@")
			}
			if len(name) > 100 {
				name = name[:100]
			}
			user, err = s.store.CreateGitHubUser(ctx, name, email, ghUser.ID, ghUser.Username, tokenEnc, ghUser.Scope)
			if err != nil {
				if errors.Is(err, store.ErrGitHubIDTaken) {
					return OAuthLoginResult{}, "github_already_linked", err
				}
				return OAuthLoginResult{}, "oauth_failed", err
			}
			isNew = true
			if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.register", "method=github", ip); auditErr != nil {
				return OAuthLoginResult{}, "oauth_failed", auditErr
			}
		default:
			return OAuthLoginResult{}, "oauth_failed", emailErr
		}
	default:
		return OAuthLoginResult{}, "oauth_failed", err
	}

	if user.Role == store.UserRoleAdmin {
		return OAuthLoginResult{}, "admin_sso_blocked", errors.New("admin github sso blocked")
	}
	if user.Status == store.UserStatusSuspended && !user.IsBillingSuspended() {
		return OAuthLoginResult{}, "account_suspended", errors.New("account is suspended")
	}
	if user.TOTPEnabled {
		challenge, chErr := s.Sign2FAChallenge(user)
		if chErr != nil {
			return OAuthLoginResult{}, "oauth_failed", chErr
		}
		return OAuthLoginResult{
			User:        user,
			Token:       challenge,
			Requires2FA: true,
			IsNew:       isNew,
		}, "", nil
	}

	token, err := s.SignToken(user)
	if err != nil {
		return OAuthLoginResult{}, "oauth_failed", err
	}
	if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.login", "method=github", ip); auditErr != nil {
		return OAuthLoginResult{}, "oauth_failed", auditErr
	}
	return OAuthLoginResult{
		User:  user,
		Token: token,
		IsNew: isNew,
	}, "", nil
}

func (s *AuthService) HandleGitHubLinkCallback(ctx context.Context, user store.User, code, ip string) (store.User, string, error) {
	if !s.GitHubOAuthEnabled() {
		return store.User{}, "disabled", errors.New("github oauth is disabled")
	}

	ghUser, err := s.github.ExchangeAndFetchUser(ctx, code)
	if err != nil {
		return store.User{}, "oauth_failed", err
	}

	existing, err := s.store.GetUserByGitHubID(ctx, ghUser.ID)
	if err == nil && existing.ID != user.ID {
		return store.User{}, "github_already_linked", errors.New("github account already linked to another user")
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return store.User{}, "oauth_failed", err
	}

	tokenEnc, err := totp.EncryptString(ghUser.AccessToken, s.githubTokenKey())
	if err != nil {
		return store.User{}, "oauth_failed", err
	}

	updated, err := s.store.UpdateUserGitHubConnection(ctx, user.ID, ghUser.ID, ghUser.Username, tokenEnc, ghUser.Scope)
	if err != nil {
		if errors.Is(err, store.ErrGitHubIDTaken) {
			return store.User{}, "github_already_linked", err
		}
		return store.User{}, "oauth_failed", err
	}

	if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.github_connected", "username="+ghUser.Username, ip); auditErr != nil {
		return store.User{}, "oauth_failed", auditErr
	}
	return updated, "", nil
}

func (s *AuthService) DisconnectGitHub(ctx context.Context, user store.User, ip string) (store.User, error) {
	if !user.GitHubConnected {
		return store.User{}, newAuthError(http.StatusConflict, "INVALID_STATE", "GitHub account is not connected")
	}
	if !user.HasPassword && !user.GoogleLinked {
		return store.User{}, newAuthError(
			http.StatusBadRequest,
			"LAST_AUTH_METHOD",
			"Atur password terlebih dahulu sebelum memutuskan koneksi GitHub.",
		)
	}

	updated, err := s.store.ClearUserGitHubConnection(ctx, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Account not found")
		}
		return store.User{}, err
	}

	if err := s.recordAuthAudit(ctx, user.ID, "auth.github_disconnected", "", ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AuthService) HandleGitHubAppInstallCallback(ctx context.Context, user store.User, installationID int64, ip string) (store.User, string, error) {
	if !s.GitHubAppEnabled() {
		return store.User{}, "disabled", errors.New("github app is disabled")
	}
	if !user.GitHubConnected || strings.TrimSpace(user.GitHubID) == "" {
		return store.User{}, "github_required", errors.New("connect github account before installing github app")
	}
	if installationID <= 0 {
		return store.User{}, "oauth_failed", errors.New("invalid installation id")
	}

	inst, err := s.githubApp.GetInstallation(ctx, installationID)
	if err != nil {
		return store.User{}, "oauth_failed", err
	}
	if inst.AccountType != "" && !strings.EqualFold(inst.AccountType, "User") {
		return store.User{}, "github_app_owner_mismatch", errors.New("only personal github account installations are supported without app oauth")
	}
	if inst.AccountID <= 0 || strconv.FormatInt(inst.AccountID, 10) != strings.TrimSpace(user.GitHubID) {
		return store.User{}, "github_app_owner_mismatch", errors.New("github app installation does not belong to connected github account")
	}

	existing, err := s.store.GetUserByGitHubInstallationID(ctx, inst.ID)
	if err == nil && existing.ID != user.ID {
		return store.User{}, "github_app_already_linked", errors.New("github app installation already linked to another user")
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return store.User{}, "oauth_failed", err
	}

	updated, err := s.store.UpdateUserGitHubInstallation(ctx, user.ID, inst.ID, inst.AccountLogin)
	if err != nil {
		if errors.Is(err, store.ErrGitHubInstallationTaken) {
			return store.User{}, "github_app_already_linked", err
		}
		return store.User{}, "oauth_failed", err
	}

	if auditErr := s.recordAuthAudit(ctx, user.ID, "auth.github_app_installed", "account="+inst.AccountLogin, ip); auditErr != nil {
		return store.User{}, "oauth_failed", auditErr
	}
	return updated, "", nil
}

func (s *AuthService) DisconnectGitHubApp(ctx context.Context, user store.User, ip string) (store.User, error) {
	if !user.GitHubAppInstalled {
		return store.User{}, newAuthError(http.StatusConflict, "INVALID_STATE", "GitHub App is not installed")
	}

	updated, err := s.store.ClearUserGitHubInstallation(ctx, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAuthError(http.StatusUnauthorized, "UNAUTHORIZED", "Account not found")
		}
		return store.User{}, err
	}

	if err := s.recordAuthAudit(ctx, user.ID, "auth.github_app_disconnected", "", ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AuthService) issueAndSendVerifyEmail(ctx context.Context, user store.User) error {
	rawToken, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return err
	}
	exp := s.now().UTC().Add(verifyEmailTTL)
	if err := s.store.ReplaceAuthToken(ctx, user.ID, store.TokenPurposeVerifyEmail, hashAuthToken(rawToken), exp); err != nil {
		return err
	}
	verifyURL := s.buildFrontendURL("/verify-email", rawToken)
	return s.mailer.SendVerifyEmail(ctx, user.Email, user.Name, verifyURL)
}

func (s *AuthService) enforceTokenCooldown(ctx context.Context, userID int64, purpose string) error {
	createdAt, found, err := s.store.LatestAuthTokenCreatedAt(ctx, userID, purpose)
	if err != nil {
		return err
	}
	if found && s.now().UTC().Sub(createdAt) < emailResendCooldown {
		return newAuthError(http.StatusTooManyRequests, "RATE_LIMITED", "Please wait 60 seconds before requesting another email")
	}
	return nil
}

func (s *AuthService) verifyTurnstile(ctx context.Context, token, remoteIP string) error {
	if err := s.turnstile.Verify(ctx, token, remoteIP); err != nil {
		if errors.Is(err, turnstile.ErrVerificationFailed) {
			return newAuthError(http.StatusBadRequest, "TURNSTILE_FAILED", "Security verification failed. Please try again.")
		}
		return newAuthError(http.StatusBadRequest, "TURNSTILE_FAILED", "Security verification failed. Please try again.")
	}
	return nil
}

func (s *AuthService) recordAuthAudit(ctx context.Context, userID int64, action, details, ip string) error {
	actorID := userID
	targetUserID := userID
	return s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       action,
		TargetType:   "user",
		TargetID:     strconv.FormatInt(userID, 10),
		Details:      details,
		IPAddress:    ip,
	})
}

func (s *AuthService) recordFailedLoginAudit(ctx context.Context, targetUserID *int64, reason, ip string) {
	targetType := "auth"
	targetID := "unknown"
	if targetUserID != nil {
		targetType = "user"
		targetID = strconv.FormatInt(*targetUserID, 10)
	}
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  nil,
		TargetUserID: targetUserID,
		Action:       "auth.login_failed",
		TargetType:   targetType,
		TargetID:     targetID,
		Details:      "reason=" + reason,
		IPAddress:    ip,
	}); err != nil {
		slog.Warn("record failed login audit", "error", err)
	}
}

func (s *AuthService) buildFrontendURL(path, rawToken string) string {
	origin := s.appOrigin
	if origin == "" {
		origin = "http://localhost:5173"
	}
	q := url.Values{}
	q.Set("token", rawToken)
	return origin + path + "?" + q.Encode()
}

func hashAuthToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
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
