package totp

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestGenerateVerifyAndSkew(t *testing.T) {
	t.Parallel()

	secret, err := GenerateSecret()
	if err != nil {
		t.Fatalf("GenerateSecret() error = %v", err)
	}
	if len(secret) != 32 || strings.Contains(secret, "=") {
		t.Fatalf("unexpected secret format: %q (len=%d)", secret, len(secret))
	}

	uri := FormatOTPAuthURL("HostPanel", "admin@example.test", secret)
	if !strings.HasPrefix(uri, "otpauth://totp/HostPanel:admin@example.test?") ||
		!strings.Contains(uri, "secret="+secret) ||
		!strings.Contains(uri, "issuer=HostPanel") ||
		!strings.Contains(uri, "algorithm=SHA1") ||
		!strings.Contains(uri, "digits=6") ||
		!strings.Contains(uri, "period=30") {
		t.Fatalf("unexpected otpauth url: %s", uri)
	}

	now := time.Unix(1766424000, 0).UTC()
	code, err := GenerateCode(secret, now)
	if err != nil {
		t.Fatalf("GenerateCode() error = %v", err)
	}
	wantStep := now.Unix() / PeriodSeconds

	// Exact step matches.
	step, ok, err := VerifyCode(secret, code, now)
	if err != nil || !ok || step != wantStep {
		t.Fatalf("exact VerifyCode = (%d, %v, %v), want (%d, true, nil)", step, ok, err, wantStep)
	}

	// Skew -1 and +1 steps match.
	if step, ok, err := VerifyCode(secret, code, now.Add(-30*time.Second)); err != nil || !ok || step != wantStep {
		t.Fatalf("-30s skew VerifyCode = (%d, %v, %v), want (%d, true, nil)", step, ok, err, wantStep)
	}
	if step, ok, err := VerifyCode(secret, code, now.Add(30*time.Second)); err != nil || !ok || step != wantStep {
		t.Fatalf("+30s skew VerifyCode = (%d, %v, %v), want (%d, true, nil)", step, ok, err, wantStep)
	}

	// Beyond ±1 step rejected.
	if _, ok, err := VerifyCode(secret, code, now.Add(-60*time.Second)); err != nil || ok {
		t.Fatalf("-60s skew unexpectedly accepted: ok=%v err=%v", ok, err)
	}
	if _, ok, err := VerifyCode(secret, code, now.Add(60*time.Second)); err != nil || ok {
		t.Fatalf("+60s skew unexpectedly accepted: ok=%v err=%v", ok, err)
	}

	// Wrong/malformed codes rejected.
	for _, bad := range []string{"", "12345", "abcdef", "000000"} {
		if bad == code {
			continue
		}
		if _, ok, err := VerifyCode(secret, bad, now); err != nil || ok {
			t.Fatalf("bad code %q unexpectedly accepted: ok=%v err=%v", bad, ok, err)
		}
	}
}

func TestEncryptDecryptSecretRoundTrip(t *testing.T) {
	t.Parallel()

	secret, err := GenerateSecret()
	if err != nil {
		t.Fatalf("GenerateSecret() error = %v", err)
	}
	key := []byte("super-secret-jwt-key-for-testing-32chars")

	enc, err := EncryptSecret(secret, key)
	if err != nil {
		t.Fatalf("EncryptSecret() error = %v", err)
	}
	if !strings.HasPrefix(enc, "v1:") || strings.Contains(enc, secret) {
		t.Fatalf("unexpected encrypted secret format: %q", enc)
	}

	dec, err := DecryptSecret(enc, key)
	if err != nil {
		t.Fatalf("DecryptSecret() error = %v", err)
	}
	if dec != secret {
		t.Fatalf("decrypted = %q, want %q", dec, secret)
	}

	if _, err := DecryptSecret(enc, []byte("wrong-key-material-for-testing-32chars")); !errors.Is(err, ErrInvalidCiphertext) {
		t.Fatalf("wrong key err = %v, want ErrInvalidCiphertext", err)
	}
	tampered := enc[:len(enc)-2] + "AA"
	if _, err := DecryptSecret(tampered, key); !errors.Is(err, ErrInvalidCiphertext) {
		t.Fatalf("tampered ciphertext err = %v, want ErrInvalidCiphertext", err)
	}
}

func TestEncryptDecryptStringRoundTrip(t *testing.T) {
	t.Parallel()

	rawToken := "gho_aBcDeFg1234567890_XyZ"
	key := []byte("hostpanel-github-oauth-v1:super-secret-jwt-key-32chars")

	if _, err := EncryptString("", key); !errors.Is(err, ErrInvalidSecret) {
		t.Fatalf("empty EncryptString err = %v, want ErrInvalidSecret", err)
	}

	enc, err := EncryptString(rawToken, key)
	if err != nil {
		t.Fatalf("EncryptString() error = %v", err)
	}
	if !strings.HasPrefix(enc, "v1:") || strings.Contains(enc, rawToken) {
		t.Fatalf("unexpected encrypted string format: %q", enc)
	}

	dec, err := DecryptString(enc, key)
	if err != nil {
		t.Fatalf("DecryptString() error = %v", err)
	}
	if dec != rawToken {
		t.Fatalf("decrypted = %q, want %q", dec, rawToken)
	}

	if _, err := DecryptString(enc, []byte("wrong-key-material-for-testing-32chars")); !errors.Is(err, ErrInvalidCiphertext) {
		t.Fatalf("wrong key err = %v, want ErrInvalidCiphertext", err)
	}
	tampered := enc[:len(enc)-2] + "AA"
	if _, err := DecryptString(tampered, key); !errors.Is(err, ErrInvalidCiphertext) {
		t.Fatalf("tampered ciphertext err = %v, want ErrInvalidCiphertext", err)
	}
}

func TestRecoveryCodesSingleUse(t *testing.T) {
	t.Parallel()

	plain, hashes, err := GenerateRecoveryCodes()
	if err != nil {
		t.Fatalf("GenerateRecoveryCodes() error = %v", err)
	}
	if len(plain) != RecoveryCodeCount || len(hashes) != RecoveryCodeCount {
		t.Fatalf("got %d codes / %d hashes, want %d", len(plain), len(hashes), RecoveryCodeCount)
	}
	if len(plain[0]) != 9 || plain[0][4] != '-' {
		t.Fatalf("unexpected recovery code format: %q", plain[0])
	}

	// Lowercase without hyphen matches and removes the matched hash.
	candidate := strings.ToLower(strings.ReplaceAll(plain[2], "-", ""))
	remaining, ok := MatchRecoveryCode(candidate, hashes)
	if !ok || len(remaining) != RecoveryCodeCount-1 {
		t.Fatalf("first MatchRecoveryCode = (len=%d, %v), want (len=%d, true)", len(remaining), ok, RecoveryCodeCount-1)
	}

	// Reusing the same code fails.
	if _, ok := MatchRecoveryCode(plain[2], remaining); ok {
		t.Fatal("reused recovery code unexpectedly accepted")
	}
}
