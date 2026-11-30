# Phase 10 Acceptance Checklist — Deployment and Production Readiness

## Application and hosting
- [x] Added a database readiness endpoint at `/api/health` with 200/503 responses and no sensitive error details.
- [x] Added a production environment preflight for TLS PostgreSQL, canonical HTTPS origin, strong secrets and Resend configuration.
- [x] Added production startup preflight for the Docker/Node start command.
- [x] Added multi-stage Docker image and production compose file using external managed PostgreSQL.
- [x] Added Vercel project configuration without embedding provider credentials.
- [x] Added GitHub Actions quality workflow for typecheck, lint, unit tests and build.
- [x] Added Neon pooled runtime/direct migration connection guidance.
- [x] Added deployment, release, monitoring, backup, restore and rollback runbooks.
- [x] No schema changes and no new migration required.

## Required before a real production launch
- [ ] Generate and commit `pnpm-lock.yaml`; then switch CI, Vercel and Docker installs to frozen-lockfile mode.
- [ ] Confirm the authoritative `prisma/migrations/` directory is committed. The Phase 9 archive used as the implementation source did not include migration files; restore the user's existing initial and named migrations from the authoritative repository before release.
- [ ] Configure production Neon pooled `DATABASE_URL` with `sslmode=require`.
- [ ] Configure direct, non-pooler `DIRECT_URL` for migration deployment.
- [ ] Configure unique production auth and worker secrets.
- [ ] Verify the Resend sender domain and live API key.
- [ ] Configure the actual Vercel or Docker hosting account and custom domain.
- [ ] Configure HTTPS, DNS, firewall and trusted reverse proxy as applicable.
- [ ] Enable backups/PITR and complete a restore drill.
- [ ] Configure a trusted notification scheduler.
- [ ] Run all local and hosted smoke tests.

## Local verification

```bash
pnpm preflight:production
pnpm db:generate
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Run `pnpm preflight:production` only with real production configuration. Never substitute the production database into CI or automated tests.
