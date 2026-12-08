.PHONY: dev-backend dev-frontend test check build-frontend build-linux

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && pnpm dev

test:
	@if [ -f backend/go.mod ]; then cd backend && go test -race ./...; else echo "Skip test: backend/go.mod not initialized yet"; fi

check:
	@if [ -f backend/go.mod ]; then cd backend && go vet ./... && golangci-lint run --config ../.golangci.yml ./... && gosec -quiet ./...; else echo "Skip Go checks: backend/go.mod not initialized yet"; fi
	@if ls scripts/*.sh >/dev/null 2>&1; then shellcheck -S warning scripts/*.sh; fi
	@if [ -f frontend/tsconfig.json ]; then cd frontend && pnpm exec tsc --noEmit; fi

build-frontend:
	cd frontend && pnpm install --frozen-lockfile && pnpm build

build-linux: build-frontend
	rm -rf backend/internal/webui/dist
	mkdir -p backend/internal/webui/dist
	cp -r frontend/dist/* backend/internal/webui/dist/
	cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ../dist/hostpanel-linux-amd64 ./cmd/server
