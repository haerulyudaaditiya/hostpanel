package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"testing/fstest"

	"hostpanel/internal/store"
)

func TestPublicPlansEndpoint(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false)

	rec := doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/plans = %d (%s), want 200", rec.Code, rec.Body.String())
	}

	var payload struct {
		Data []store.Plan `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal public plans: %v", err)
	}
	if len(payload.Data) != 2 {
		t.Fatalf("len(plans) = %d, want 2", len(payload.Data))
	}
	for i := 1; i < len(payload.Data); i++ {
		if payload.Data[i].PriceIDR < payload.Data[i-1].PriceIDR {
			t.Fatalf("plans not ordered by price_idr ASC: %+v", payload.Data)
		}
	}

	// Deactivating one plan excludes it from the public list.
	p0 := payload.Data[0]
	if _, err := env.store.UpdatePlan(ctx, p0.ID, store.PlanWrite{
		Name:         p0.Name,
		PriceIDR:     p0.PriceIDR,
		MaxDomains:   p0.MaxDomains,
		MaxDatabases: p0.MaxDatabases,
		DiskQuotaMB:  p0.DiskQuotaMB,
		MaxUploadMB:  p0.MaxUploadMB,
		IsActive:     false,
	}); err != nil {
		t.Fatalf("deactivate plan %d: %v", p0.ID, err)
	}

	rec = doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/plans after deactivate = %d (%s)", rec.Code, rec.Body.String())
	}
	payload.Data = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal filtered plans: %v", err)
	}
	if len(payload.Data) != 1 {
		t.Fatalf("len(plans) = %d, want 1", len(payload.Data))
	}
	for _, p := range payload.Data {
		if p.ID == p0.ID {
			t.Fatalf("inactive plan %d leaked into /api/public/plans", p0.ID)
		}
	}

	// Deactivating all plans returns [] rather than null.
	for _, p := range payload.Data {
		if _, err := env.store.UpdatePlan(ctx, p.ID, store.PlanWrite{
			Name:         p.Name,
			PriceIDR:     p.PriceIDR,
			MaxDomains:   p.MaxDomains,
			MaxDatabases: p.MaxDatabases,
			DiskQuotaMB:  p.DiskQuotaMB,
			MaxUploadMB:  p.MaxUploadMB,
			IsActive:     false,
		}); err != nil {
			t.Fatalf("deactivate plan %d: %v", p.ID, err)
		}
	}

	rec = doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/plans empty = %d (%s)", rec.Code, rec.Body.String())
	}
	var rawEnvelope struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rawEnvelope); err != nil {
		t.Fatalf("unmarshal empty plans envelope: %v", err)
	}
	if string(rawEnvelope.Data) != "[]" {
		t.Fatalf("empty plans data = %s, want []", string(rawEnvelope.Data))
	}

	postRec := doAPIRequest(t, env.server, http.MethodPost, "/api/public/plans", map[string]any{"name": "Hack"})
	if postRec.Code != http.StatusMethodNotAllowed && postRec.Code != http.StatusNotFound {
		t.Fatalf("POST /api/public/plans = %d, want 404 or 405", postRec.Code)
	}
}

func TestPublicStatusEndpoint(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false)

	rec := doAPIRequest(t, env.server, http.MethodGet, "/api/public/status", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/status = %d (%s), want 200", rec.Code, rec.Body.String())
	}

	var envelope struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("unmarshal public status: %v", err)
	}
	if len(envelope.Data) != 9 {
		t.Fatalf("expected exactly 9 keys in /api/public/status, got %d: %+v", len(envelope.Data), envelope.Data)
	}
	if envelope.Data["brand_name"] != env.cfg.AppBrandName {
		t.Fatalf("brand_name = %v, want %q", envelope.Data["brand_name"], env.cfg.AppBrandName)
	}
	if envelope.Data["base_domain"] != env.cfg.BaseDomain {
		t.Fatalf("base_domain = %v, want %q", envelope.Data["base_domain"], env.cfg.BaseDomain)
	}
	if envelope.Data["announcement"] != "" {
		t.Fatalf("announcement = %v, want empty string", envelope.Data["announcement"])
	}
	if envelope.Data["google_oauth_enabled"] != false {
		t.Fatalf("google_oauth_enabled = %v, want false", envelope.Data["google_oauth_enabled"])
	}
	if envelope.Data["github_oauth_enabled"] != false {
		t.Fatalf("github_oauth_enabled = %v, want false", envelope.Data["github_oauth_enabled"])
	}
	if envelope.Data["github_app_enabled"] != false {
		t.Fatalf("github_app_enabled = %v, want false", envelope.Data["github_app_enabled"])
	}
	if envelope.Data["turnstile_site_key"] != "" {
		t.Fatalf("turnstile_site_key = %v, want empty string", envelope.Data["turnstile_site_key"])
	}
	if envelope.Data["support_whatsapp_url"] != "" {
		t.Fatalf("support_whatsapp_url = %v, want empty string", envelope.Data["support_whatsapp_url"])
	}
	if envelope.Data["support_email"] != "" {
		t.Fatalf("support_email = %v, want empty string", envelope.Data["support_email"])
	}

	if err := env.store.SetSetting(ctx, store.SettingAnnouncement, "Maintenance tonight"); err != nil {
		t.Fatalf("set announcement: %v", err)
	}
	rec = doAPIRequest(t, env.server, http.MethodGet, "/api/public/status", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/status after update = %d (%s)", rec.Code, rec.Body.String())
	}
	envelope.Data = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("unmarshal updated public status: %v", err)
	}
	if envelope.Data["announcement"] != "Maintenance tonight" {
		t.Fatalf("announcement = %v, want %q", envelope.Data["announcement"], "Maintenance tonight")
	}

	postRec := doAPIRequest(t, env.server, http.MethodPost, "/api/public/status", map[string]string{"announcement": "x"})
	if postRec.Code != http.StatusMethodNotAllowed && postRec.Code != http.StatusNotFound {
		t.Fatalf("POST /api/public/status = %d, want 404 or 405", postRec.Code)
	}

	cfg := env.cfg
	cfg.SupportWhatsAppURL = "https://wa.me/6281234567890"
	cfg.SupportEmail = "help@example.test"
	contactServer := NewServer(cfg, env.store, nil)
	contactRec := doAPIRequest(t, contactServer, http.MethodGet, "/api/public/status", nil)
	if contactRec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/status with contacts = %d (%s), want 200", contactRec.Code, contactRec.Body.String())
	}
	envelope.Data = nil
	if err := json.Unmarshal(contactRec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("unmarshal contact public status: %v", err)
	}
	if envelope.Data["support_whatsapp_url"] != "https://wa.me/6281234567890" {
		t.Fatalf("support_whatsapp_url = %v, want https://wa.me/6281234567890", envelope.Data["support_whatsapp_url"])
	}
	if envelope.Data["support_email"] != "help@example.test" {
		t.Fatalf("support_email = %v, want help@example.test", envelope.Data["support_email"])
	}
}

func TestWebUIStaticAssetsAndSPAFallback(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithWebUIFS(fstest.MapFS{
		"index.html":                   &fstest.MapFile{Data: []byte("<!doctype html><html><body>hostpanel-spa</body></html>")},
		"favicon.svg":                  &fstest.MapFile{Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)},
		"og-image.jpg":                 &fstest.MapFile{Data: []byte("jpgdata")},
		"assets/app.js":                &fstest.MapFile{Data: []byte("console.log('hostpanel');")},
		"assets/app.css":               &fstest.MapFile{Data: []byte("body{margin:0}")},
		"assets/font.woff2":            &fstest.MapFile{Data: []byte("woff2data")},
		"assets/landing-hero-light.webp": &fstest.MapFile{Data: []byte("webpdata")},
		".gitkeep":                     &fstest.MapFile{Data: []byte("secret-keep")},
	}))

	for _, spaPath := range []string{"/", "/panel/domains", "/docs/mulai-cepat", "/.gitkeep"} {
		rec := doAPIRequest(t, env.server, http.MethodGet, spaPath, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", spaPath, rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "hostpanel-spa") {
			t.Fatalf("GET %s body = %q, want SPA index.html", spaPath, rec.Body.String())
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-cache" {
			t.Fatalf("GET %s Cache-Control = %q, want no-cache", spaPath, cc)
		}
	}

	const wantImmutable = "public, max-age=31536000, immutable"
	for _, assetPath := range []string{"/assets/app.js", "/assets/app.css", "/assets/font.woff2"} {
		assetRec := doAPIRequest(t, env.server, http.MethodGet, assetPath, nil)
		if assetRec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", assetPath, assetRec.Code)
		}
		if cc := assetRec.Header().Get("Cache-Control"); cc != wantImmutable {
			t.Fatalf("GET %s Cache-Control = %q, want %q", assetPath, cc, wantImmutable)
		}
	}

	const wantRevalidate = "public, max-age=3600, must-revalidate"
	for _, staticPath := range []string{"/assets/landing-hero-light.webp", "/favicon.svg", "/og-image.jpg"} {
		staticRec := doAPIRequest(t, env.server, http.MethodGet, staticPath, nil)
		if staticRec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", staticPath, staticRec.Code)
		}
		cc := staticRec.Header().Get("Cache-Control")
		if cc != wantRevalidate {
			t.Fatalf("GET %s Cache-Control = %q, want %q", staticPath, cc, wantRevalidate)
		}
		if strings.Contains(cc, "immutable") {
			t.Fatalf("GET %s Cache-Control = %q, must not be immutable", staticPath, cc)
		}
	}

	for _, apiPath := range []string{"/api/tidak-ada", "/api"} {
		apiRec := doAPIRequest(t, env.server, http.MethodGet, apiPath, nil)
		if apiRec.Code != http.StatusNotFound {
			t.Fatalf("GET %s = %d, want 404", apiPath, apiRec.Code)
		}
		if code := decodeErrorCode(t, apiRec); code != "NOT_FOUND" {
			t.Fatalf("GET %s error code = %q, want NOT_FOUND", apiPath, code)
		}
	}

	postAPI := doAPIRequest(t, env.server, http.MethodPost, "/api/tidak-ada", map[string]any{})
	if postAPI.Code != http.StatusNotFound || decodeErrorCode(t, postAPI) != "NOT_FOUND" {
		t.Fatalf("POST /api/tidak-ada = %d (%s), want 404 NOT_FOUND", postAPI.Code, postAPI.Body.String())
	}
}

func TestWebUIGitkeepOnlyDevMode(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false)

	healthRec := doAPIRequest(t, env.server, http.MethodGet, "/api/health", nil)
	if healthRec.Code != http.StatusOK {
		t.Fatalf("GET /api/health = %d, want 200", healthRec.Code)
	}

	api404 := doAPIRequest(t, env.server, http.MethodGet, "/api/tidak-ada", nil)
	if api404.Code != http.StatusNotFound || decodeErrorCode(t, api404) != "NOT_FOUND" {
		t.Fatalf("GET /api/tidak-ada = %d (%s), want 404 NOT_FOUND", api404.Code, api404.Body.String())
	}

	rootRec := doAPIRequest(t, env.server, http.MethodGet, "/", nil)
	if rootRec.Code != http.StatusNotFound || decodeErrorCode(t, rootRec) != "NOT_FOUND" {
		t.Fatalf("GET / without index.html = %d (%s), want 404 NOT_FOUND", rootRec.Code, rootRec.Body.String())
	}
}
