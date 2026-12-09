## Summary

<!-- Briefly describe what changed and why. -->

## Verification Checklist

- [ ] `make check` passes (`go vet`, `golangci-lint`, `gosec`, `shellcheck`, `tsc --noEmit`)
- [ ] `make test` passes (`go test -race ./...`)
- [ ] `cd frontend && pnpm build` succeeds
- [ ] `TASKS.md` updated (if applicable)
- [ ] No secrets, `.env` files, or untracked artifacts committed
