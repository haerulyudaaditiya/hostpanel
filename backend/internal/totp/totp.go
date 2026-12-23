package totp

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	// #nosec G505 -- RFC 6238 TOTP requires HMAC-SHA1 for authenticator app compatibility
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	PeriodSeconds      = 30
	Digits             = 6
	secretBytesLen     = 20
	RecoveryCodeCount  = 8
	encPrefix          = "v1:"
	keyDomainSeparator = "hostpanel-totp-secret-v1"
	recoveryAlphabet   = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 32 chars (unbiased byte & 31)
)

var (
	base32NoPad = base32.StdEncoding.WithPadding(base32.NoPadding)

	ErrInvalidSecret     = errors.New("invalid totp secret")
	ErrInvalidCiphertext = errors.New("invalid encrypted totp secret")
)

func GenerateSecret() (string, error) {
	buf := make([]byte, secretBytesLen)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate totp secret: %w", err)
	}
	return base32NoPad.EncodeToString(buf), nil
}

func FormatOTPAuthURL(issuer, account, secret string) string {
	label := url.PathEscape(issuer + ":" + account)
	q := url.Values{}
	q.Set("secret", secret)
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", fmt.Sprintf("%d", Digits))
	q.Set("period", fmt.Sprintf("%d", PeriodSeconds))
	return "otpauth://totp/" + label + "?" + q.Encode()
}

func GenerateCode(secret string, at time.Time) (string, error) {
	key, err := decodeSecret(secret)
	if err != nil {
		return "", err
	}
	step := at.UTC().Unix() / PeriodSeconds
	return hotp(key, step), nil
}

func VerifyCode(secret, code string, at time.Time) (int64, bool, error) {
	key, err := decodeSecret(secret)
	if err != nil {
		return 0, false, err
	}
	normalized := normalizeNumericCode(code)
	if len(normalized) != Digits {
		return 0, false, nil
	}

	baseStep := at.UTC().Unix() / PeriodSeconds
	var matchedStep int64
	matched := false
	for delta := int64(-1); delta <= 1; delta++ {
		step := baseStep + delta
		if step < 0 {
			continue
		}
		candidate := hotp(key, step)
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(normalized)) == 1 {
			if !matched {
				matchedStep = step
				matched = true
			}
		}
	}
	return matchedStep, matched, nil
}

func EncryptString(plaintext string, keyMaterial []byte) (string, error) {
	if plaintext == "" {
		return "", ErrInvalidSecret
	}
	aead, err := newAESGCM(keyMaterial)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", fmt.Errorf("generate gcm nonce: %w", err)
	}
	sealed := aead.Seal(nonce, nonce, []byte(plaintext), nil)
	return encPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

func DecryptString(encoded string, keyMaterial []byte) (string, error) {
	if !strings.HasPrefix(encoded, encPrefix) {
		return "", ErrInvalidCiphertext
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(encoded, encPrefix))
	if err != nil {
		return "", ErrInvalidCiphertext
	}
	aead, err := newAESGCM(keyMaterial)
	if err != nil {
		return "", err
	}
	nonceSize := aead.NonceSize()
	if len(raw) <= nonceSize {
		return "", ErrInvalidCiphertext
	}
	nonce := raw[:nonceSize]
	ciphertext := raw[nonceSize:]
	plain, err := aead.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", ErrInvalidCiphertext
	}
	return string(plain), nil
}

func EncryptSecret(secret string, keyMaterial []byte) (string, error) {
	if _, err := decodeSecret(secret); err != nil {
		return "", err
	}
	return EncryptString(strings.ToUpper(strings.TrimSpace(secret)), keyMaterial)
}

func DecryptSecret(encoded string, keyMaterial []byte) (string, error) {
	secret, err := DecryptString(encoded, keyMaterial)
	if err != nil {
		return "", err
	}
	if _, err := decodeSecret(secret); err != nil {
		return "", ErrInvalidCiphertext
	}
	return secret, nil
}

func GenerateRecoveryCodes() ([]string, []string, error) {
	plaintext := make([]string, 0, RecoveryCodeCount)
	hashes := make([]string, 0, RecoveryCodeCount)
	buf := make([]byte, 8)
	for range RecoveryCodeCount {
		if _, err := rand.Read(buf); err != nil {
			return nil, nil, fmt.Errorf("generate recovery code: %w", err)
		}
		var b strings.Builder
		b.Grow(9)
		var norm strings.Builder
		norm.Grow(8)
		for i := range 8 {
			ch := recoveryAlphabet[buf[i]&31]
			if i == 4 {
				b.WriteByte('-')
			}
			b.WriteByte(ch)
			norm.WriteByte(ch)
		}
		plaintext = append(plaintext, b.String())
		hashes = append(hashes, hashRecoveryCode(norm.String()))
	}
	return plaintext, hashes, nil
}

func MatchRecoveryCode(code string, hashes []string) ([]string, bool) {
	norm := normalizeRecoveryCode(code)
	if len(norm) != 8 || len(hashes) == 0 {
		return nil, false
	}
	candidateHash := hashRecoveryCode(norm)
	matchIdx := -1
	for i, stored := range hashes {
		if subtle.ConstantTimeCompare([]byte(strings.ToLower(stored)), []byte(candidateHash)) == 1 {
			if matchIdx == -1 {
				matchIdx = i
			}
		}
	}
	if matchIdx == -1 {
		return nil, false
	}
	remaining := make([]string, 0, len(hashes)-1)
	for i, stored := range hashes {
		if i == matchIdx {
			continue
		}
		remaining = append(remaining, stored)
	}
	return remaining, true
}

func newAESGCM(keyMaterial []byte) (cipher.AEAD, error) {
	h := sha256.New()
	h.Write(keyMaterial)
	h.Write([]byte(":"))
	h.Write([]byte(keyDomainSeparator))
	derived := h.Sum(nil)

	block, err := aes.NewCipher(derived)
	if err != nil {
		return nil, fmt.Errorf("init aes cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("init gcm: %w", err)
	}
	return aead, nil
}

func decodeSecret(secret string) ([]byte, error) {
	cleaned := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(secret), " ", ""))
	if cleaned == "" {
		return nil, ErrInvalidSecret
	}
	key, err := base32NoPad.DecodeString(cleaned)
	if err != nil || len(key) < 10 {
		return nil, ErrInvalidSecret
	}
	return key, nil
}

func hotp(key []byte, step int64) string {
	var counter [8]byte
	// #nosec G115 -- step is derived from non-negative Unix timestamp / 30
	binary.BigEndian.PutUint64(counter[:], uint64(step))

	// #nosec G401 -- RFC 6238 TOTP requires HMAC-SHA1
	mac := hmac.New(sha1.New, key)
	mac.Write(counter[:])
	sum := mac.Sum(nil)

	offset := sum[len(sum)-1] & 0x0f
	binCode := (uint32(sum[offset])&0x7f)<<24 |
		(uint32(sum[offset+1])&0xff)<<16 |
		(uint32(sum[offset+2])&0xff)<<8 |
		(uint32(sum[offset+3]) & 0xff)
	return fmt.Sprintf("%06d", binCode%1_000_000)
}

func normalizeNumericCode(raw string) string {
	var b strings.Builder
	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if ch == ' ' || ch == '-' {
			continue
		}
		if ch < '0' || ch > '9' {
			return ""
		}
		b.WriteByte(ch)
	}
	return b.String()
}

func normalizeRecoveryCode(raw string) string {
	upper := strings.ToUpper(raw)
	var b strings.Builder
	for i := 0; i < len(upper); i++ {
		ch := upper[i]
		if ch == ' ' || ch == '-' {
			continue
		}
		b.WriteByte(ch)
	}
	return b.String()
}

func hashRecoveryCode(normalized string) string {
	sum := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(sum[:])
}
