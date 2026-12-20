package service

import (
	"context"
	"errors"
	"path/filepath"
	"regexp"
	"testing"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

var autoUsernamePattern = regexp.MustCompile(`^hp[1-9][0-9]{4}$`)

func openServiceTestStore(t *testing.T) *store.Store {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "service-auth-test.db")
	st, err := store.Open(context.Background(), dbPath)
	if err != nil {
		t.Fatalf("store.Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})
	if err := st.Migrate(context.Background()); err != nil {
		t.Fatalf("store.Migrate() error = %v", err)
	}
	if err := st.Seed(context.Background(), config.Config{
		AppEnv:        config.EnvDev,
		AdminName:     "Administrator",
		AdminUsername: "admin",
		AdminEmail:    "admin@example.test",
		AdminPassword: "AdminPassword123!",
	}); err != nil {
		t.Fatalf("store.Seed() error = %v", err)
	}
	return st
}

func TestGenerateAutoUsernameFormatAndValidity(t *testing.T) {
	t.Parallel()

	for i := 0; i < 500; i++ {
		uname, err := generateAutoUsername()
		if err != nil {
			t.Fatalf("generateAutoUsername() iter %d error = %v", i, err)
		}
		if !autoUsernamePattern.MatchString(uname) {
			t.Fatalf("generated username %q does not match ^hp[1-9][0-9]{4}$", uname)
		}
		if err := executor.ValidateUsername(uname); err != nil {
			t.Fatalf("ValidateUsername(%q) error = %v", uname, err)
		}
	}
}

func TestCompleteOnboardingCollisionRetryAndExhaustion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openServiceTestStore(t)

	plans, err := st.ListActivePlans(ctx)
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}
	planID := plans[0].ID

	// Create an existing user with taken username hp12345.
	taken, err := st.CreateOnboardingUser(ctx, "Taken User", "taken@example.test", "hash")
	if err != nil {
		t.Fatalf("CreateOnboardingUser(taken) error = %v", err)
	}
	if _, err := st.CompleteOnboarding(ctx, taken.ID, "hp12345", planID); err != nil {
		t.Fatalf("CompleteOnboarding(taken) error = %v", err)
	}

	// 1. Retries on ErrUsernameTaken and succeeds on first free candidate.
	u1, err := st.CreateOnboardingUser(ctx, "User One", "u1@example.test", "hash")
	if err != nil {
		t.Fatalf("CreateOnboardingUser(u1) error = %v", err)
	}
	svc := NewAuthService(st, "test-jwt-secret")
	seq := []string{"hp12345", "hp12345", "hp54321"}
	idx := 0
	svc.generateUsername = func() (string, error) {
		val := seq[idx]
		idx++
		return val, nil
	}

	updated, err := svc.CompleteOnboarding(ctx, u1, OnboardingInput{PlanID: planID}, "127.0.0.1")
	if err != nil {
		t.Fatalf("CompleteOnboarding(u1) error = %v", err)
	}
	if updated.Username != "hp54321" || updated.Status != store.UserStatusPending {
		t.Fatalf("unexpected updated user: %+v", updated)
	}
	if idx != 3 {
		t.Fatalf("expected 3 generator attempts, got %d", idx)
	}

	// 2. Exhausts after 10 collisions and returns 500 INTERNAL_ERROR.
	u2, err := st.CreateOnboardingUser(ctx, "User Two", "u2@example.test", "hash")
	if err != nil {
		t.Fatalf("CreateOnboardingUser(u2) error = %v", err)
	}
	attempts := 0
	svc.generateUsername = func() (string, error) {
		attempts++
		return "hp12345", nil
	}
	_, err = svc.CompleteOnboarding(ctx, u2, OnboardingInput{PlanID: planID}, "127.0.0.1")
	var authErr *AuthError
	if !errors.As(err, &authErr) || authErr.Status != 500 || authErr.Code != "INTERNAL_ERROR" {
		t.Fatalf("expected 500 INTERNAL_ERROR on exhaustion, got %v", err)
	}
	if attempts != autoUsernameAttempts {
		t.Fatalf("expected %d attempts on exhaustion, got %d", autoUsernameAttempts, attempts)
	}

	// 3. Non-collision error (invalid plan) fails fast without generating usernames.
	attempts = 0
	svc.generateUsername = func() (string, error) {
		attempts++
		return "hp99999", nil
	}
	_, err = svc.CompleteOnboarding(ctx, u2, OnboardingInput{PlanID: 99999}, "127.0.0.1")
	if !errors.As(err, &authErr) || authErr.Status != 400 || authErr.Code != "INVALID_PLAN" {
		t.Fatalf("expected 400 INVALID_PLAN, got %v", err)
	}
	if attempts != 0 {
		t.Fatalf("expected 0 attempts on invalid plan error, got %d", attempts)
	}
}
