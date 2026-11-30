# Phase 10 — Deployment and Production Readiness

This guide prepares MajiFix for deployment. It does not deploy to an account on your behalf. Hosting credentials, a verified domain, a production Neon database and provider access must be supplied by the project owner.

## Supported deployment paths

- Vercel: use the included `vercel.json` and connect the repository.
- Docker: build the included multi-stage `Dockerfile` and run `docker-compose.production.yml` behind a TLS reverse proxy.
- Other Node.js hosts: use Node.js 22.12 or newer, pnpm 10.28.0, `pnpm build`, then `pnpm start:production`.

Do not run the local `docker-compose.yml` PostgreSQL service in production. Production uses managed PostgreSQL such as Neon.

## Neon connection setup

1. Keep `production` isolated from the Neon `test` branch.
2. Use the production branch connection string for `DATABASE_URL`. Neon pooled URLs are suitable for application traffic. Keep `sslmode=require` in the URL.
3. Set `DIRECT_URL` to the direct (non-pooler) endpoint for migration commands. `prisma.config.ts` prefers `DIRECT_URL` when supplied and falls back to `DATABASE_URL` for local development.
4. Never use the test branch connection string in the production host, or the production connection string in tests.
5. Enable Neon backups/PITR as supported by your plan and document the retention window.

## Production environment variables

Set these in the hosting provider's encrypted environment-variable settings. Never commit real values.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Production Neon pooled PostgreSQL URL with TLS |
| `DIRECT_URL` | Migration step | Direct Neon PostgreSQL URL for Prisma migrations |
| `BETTER_AUTH_SECRET` | Yes | Unique random secret, at least 32 characters |
| `BETTER_AUTH_URL` | Yes | Canonical HTTPS application origin |
| `NEXT_PUBLIC_APP_URL` | Yes | Same canonical HTTPS origin |
| `RESEND_API_KEY` | Yes | Live Resend API key |
| `RESEND_FROM_EMAIL` | Yes | Sender identity on a verified domain |
| `NOTIFICATION_WORKER_SECRET` | Yes | Separate random secret, at least 32 characters |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Optional | Explicit comma-separated additional trusted origins |
| Retention variables | Optional | Reviewed retention values documented in `OPERATIONS.md` |

Generate separate secrets, for example with `openssl rand -base64 48`. Do not reuse the auth secret as the worker secret. Do not expose secrets through `NEXT_PUBLIC_` variables.

Run the production configuration preflight after setting the values:

```bash
pnpm preflight:production
```

It checks the remote TLS-enabled PostgreSQL URL, HTTPS origins, matching canonical origins, secret strength and Resend configuration. It does not test credentials against external providers.

## Source-control prerequisites

The repository includes `pnpm-lock.yaml` and the existing `prisma/migrations/` history. Review and preserve both as part of each release. The lockfile pins the dependency graph used by CI and deployment builds.

```bash
pnpm install --frozen-lockfile
```

Do not regenerate the lockfile casually. When dependencies change, review the lockfile diff and commit it with the corresponding package manifest changes.

## Migration release procedure

The release process must use the migration files committed with the exact release. Preserve the project's existing initial migration and every later named migration. Never create a replacement baseline just to make deployment pass.

Before the first production release, confirm the committed `prisma/migrations/` history matches the migrations already applied to the production database. Do not run `prisma migrate dev` against production.

For each release:

1. Take/confirm a restorable Neon backup or point-in-time recovery point.
2. Review the migration SQL and test it against the isolated Neon `test` branch first.
3. Set `DIRECT_URL` to the direct production Neon URL and run `pnpm db:deploy` once as a controlled release step.
4. Deploy the exact commit that was tested.
5. Run the smoke checks below.
6. Keep the previous application release available for rollback. Database rollback is a separate, reviewed restore or forward-fix decision; do not assume an application rollback reverses a schema migration.

No Phase 10 schema changes are required and no new migration is created.

## Vercel deployment

1. Push the project to the Git repository.
2. Import it into Vercel as a Next.js project.
3. Set the production environment variables above in Vercel Project Settings.
4. Ensure the build uses the repository's pnpm version. The included configuration sets the Next.js framework and pnpm build command.
5. Deploy to a preview environment first and point it only at a non-production Neon branch.
6. Configure the production custom domain and HTTPS after preview validation.
7. Set the same canonical origin in `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL`.
8. Configure a trusted scheduler to POST to `/api/notifications/dispatch` with `Authorization: Bearer <NOTIFICATION_WORKER_SECRET>`. Do not expose the secret in browser code or public cron query strings.

Vercel deployments require the provider's environment variables and project/domain setup. `vercel.json` does not contain credentials or perform a deployment by itself.

## Docker deployment

Copy `.env.production.example` to `.env.production`, replace every placeholder with real values, and keep `.env.production` out of version control. Build and start:

```bash
docker compose -f docker-compose.production.yml build
docker compose -f docker-compose.production.yml up -d
```

The container binds to `127.0.0.1:3000`; terminate HTTPS at a reverse proxy on the same host. The health check calls `/api/health`. Configure firewall rules so port 3000 is not publicly exposed. The production compose file deliberately does not start a local database.

## CI and release checks

The included GitHub Actions workflow runs dependency installation, Prisma Client generation, TypeScript checking, ESLint, unit tests and a production build on pushes and pull requests. CI uses non-production placeholder values only; it never connects to Neon or sends email.

Locally, run:

```bash
pnpm db:generate
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm release:check` additionally runs the production environment preflight, so use it only when the real production environment variables are available in the shell.

## Health and smoke checks

- `GET /api/health` performs a database readiness query. It returns HTTP 200 when the database responds and HTTP 503 otherwise. It never returns connection strings or raw error details.
- Confirm registration and email verification using a controlled test account.
- Confirm password reset and Resend delivery.
- Confirm administrator activation and role restrictions.
- Confirm water-point creation, fault reporting, technician assignment, repair updates and restoration confirmation.
- Confirm notification email dispatch with the protected scheduler.
- Confirm the privacy page and approved data-controller details before public launch.

## Monitoring and rollback

Monitor hosting logs, HTTP 5xx rates, `/api/health`, Neon connection usage, Resend delivery failures and notification backlog. Alert on repeated health failures and sustained email failures. Avoid logging access tokens, passwords, session cookies, connection strings or full personal records.

For an application incident, stop the rollout, preserve logs, roll back to the last known-good application artifact if compatible with the current schema, and use a reviewed forward migration or tested database restore for data/schema incidents. Test restores on a separate Neon branch before relying on them. Record the incident and recovery point.
