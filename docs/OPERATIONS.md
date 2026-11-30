# Operations Runbook

## Local startup

1. Install Node.js 22.12+ and pnpm 10.28.0.
2. Copy `.env.example` to `.env`; configure a development database and a unique local auth secret.
3. Start local PostgreSQL with `docker compose up -d db`, or use a dedicated Neon development branch.
4. Run `pnpm db:generate`.
5. For an existing migration history run `pnpm db:deploy`. For a brand-new disposable local database only, create a named migration with `pnpm db:migrate --name <descriptive_name>` after reviewing the schema diff.
6. Run `pnpm db:seed` only when synthetic demo records are needed.
7. Run `pnpm dev`.

## Production release checklist

- [ ] Release commit has passed GitHub Actions and local typecheck, lint, unit tests and build.
- [ ] Preview deployment has been tested against the Neon test branch.
- [ ] Production Neon backup/PITR is enabled and a restore has been tested separately.
- [ ] Production environment preflight passes.
- [ ] Existing migration history is present and reviewed; migration SQL was tested against the test branch.
- [ ] `DIRECT_URL` points to the direct production Neon endpoint for migration execution.
- [ ] `pnpm db:deploy` completed once as a controlled release step.
- [ ] Application deployed with the exact tested commit.
- [ ] `/api/health` returns HTTP 200.
- [ ] Authentication, email, permissions, fault reporting and repair/restoration smoke checks pass.
- [ ] Notification scheduler is configured with a private bearer secret.
- [ ] Monitoring, alerts and rollback owner are confirmed.

## Neon environment separation

- `production` is for live users and records only.
- `test` is for automated integration tests and may be reset. It must never be used by a production deployment.
- Development should use a separate branch/database when one is created.
- Keep separate credentials and environment variables for each environment. Never copy production credentials into `.env.test`.

## Scheduled notification delivery

POST to `/api/notifications/dispatch` using `Authorization: Bearer <NOTIFICATION_WORKER_SECRET>`. Use a trusted scheduler, a short interval and a timeout. Monitor non-2xx responses and notification rows stuck in `SENDING` or repeatedly marked `FAILED`. Never put the bearer secret in a URL or client-side configuration.

## Retention maintenance

Run `pnpm db:retention:report` first. Review the report and the data controller's approved retention schedule. Production deletion requires `RETENTION_MAINTENANCE_CONFIRM=DELETE_EXPIRED_DATA` and the explicit `--execute` command. Record approval and execution output. Do not schedule deletion until the policy and legal basis have been approved.

## Incident response

1. Record the incident time, affected service and observable symptoms.
2. Check hosting logs, `/api/health`, Neon status/connection usage and Resend delivery status.
3. Avoid manually editing workflow records. Preserve audit logs and relevant operational evidence.
4. If data integrity is uncertain, stop further mutations and assess the recovery point before restoring.
5. Restore only to a separate branch first and verify the result before any production recovery.
6. Document cause, actions, data-loss window and follow-up work.

## Backups and restore drills

Use managed Neon backups/PITR where available. Set retention based on operational and legal requirements. Run periodic restore drills to a separate branch/database and verify row counts and critical repair workflows. A backup that has never been restored is not a verified recovery plan.
