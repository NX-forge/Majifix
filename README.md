# MajiFix

MajiFix helps communities and water-service teams report water-point faults, coordinate repairs and confirm when service has returned. Reports, assessments, assignments, repair updates and restoration confirmations share one auditable workflow.

> **Demo data is synthetic.** Seeded water points, accounts and fault reports are clearly marked examples. They do not represent real assets, field work, pilots or partner commitments.

## What the application includes

- Account registration, email verification, password recovery and session management.
- Role-based access for administrators, operators, technicians and community reporters.
- A searchable water-point registry, map and status history.
- Fault reports with private evidence, duplicate safeguards and per-user submission limits.
- Transparent priority scoring, assessment, approval or rejection, technician assignment and repair tracking.
- Separate community restoration confirmation, audit history, notifications and operational analytics.
- Offline fault-report drafts and a persistent submission queue.

### Offline fault reporting

The fault-report form stores account-scoped drafts and evidence in the browser’s IndexedDB. When a report is submitted without connectivity, it is saved in a persistent queue and submitted automatically when the app can reach the backend. The authenticated app shell starts sync on launch, connectivity recovery, focus and visibility; supported browsers can also use Background Sync. Users can request a sync manually.

Reports show whether they are drafts, pending, syncing, synced, failed or waiting for authentication. A report is shown as submitted only after the server acknowledges it and returns its report reference. The server uses an idempotency key so retries do not create duplicate records.

Offline use has limits: the authenticated report page and permitted water-point choices must first be loaded online. Drafts and evidence stay in the current browser profile, are not encrypted by the application, and may be removed by browser storage cleanup. They do not sync between devices. Use separate browser profiles on shared devices and delete local reports before handing a profile to someone else. See [fault reporting](docs/FAULT_REPORTING.md) and [security](docs/SECURITY.md) for details.

## Technology

- Next.js App Router and React
- TypeScript and Tailwind CSS
- PostgreSQL with Prisma ORM 7 and the PostgreSQL driver adapter
- Better Auth
- Zod
- Vitest and Playwright

## Requirements

- Node.js 22.13 or newer
- pnpm 10.28.0
- PostgreSQL 17 for the included Docker Compose setup, or a compatible PostgreSQL service

## Run locally

1. Install dependencies and create a local environment file:

   ```powershell
   corepack enable
   pnpm install --frozen-lockfile
   Copy-Item .env.example .env
   ```

2. Set `BETTER_AUTH_SECRET` and `NOTIFICATION_WORKER_SECRET` in `.env` to random secrets. For example, generate one with:

   ```bash
   openssl rand -base64 32
   ```

   Set `SEED_DEMO_PASSWORD` if you plan to seed demo data. During local development, verification and recovery email links are printed in the server terminal when Resend is not configured.

3. Start the local PostgreSQL database, generate Prisma Client and apply the committed migrations:

   ```bash
   docker compose up -d db
   pnpm db:generate
   pnpm db:deploy
   ```

   The default database URL in `.env.example` matches the included Compose service. Change `DATABASE_URL` if you use another local database. For Prisma migrations on a hosted database, `DIRECT_URL` can provide the direct, non-pooled connection.

4. Optionally create synthetic demo accounts and records:

   ```bash
   pnpm db:seed
   ```

5. Start the application:

   ```bash
   pnpm dev
   ```

6. Open [http://localhost:3000](http://localhost:3000).

The seed script creates these local demo accounts. All four use the password in `SEED_DEMO_PASSWORD`:

| Role | Email |
| --- | --- |
| Administrator | `admin@demo.majifix.local` |
| Operator | `operator@demo.majifix.local` |
| Technician | `technician@demo.majifix.local` |
| Community reporter | `community@demo.majifix.local` |

Never seed demo accounts into a public production environment.

## Roles and workflow

- **Community reporters** submit faults and follow their own reports. They can confirm restoration for reports they submitted.
- **Operators** manage assigned water points, assess reports and coordinate repairs.
- **Technicians** work on jobs assigned to them and record repair progress. They cannot confirm restoration.
- **Administrators** have platform-wide operational access and manage accounts and roles.

A typical report moves from `REPORTED` through assessment, approval, assignment and repair to `AWAITING_CONFIRMATION`. Only a positive restoration confirmation moves it to `RESTORED` and updates the water point to `OPERATIONAL`. Access and state transitions are enforced on the server.

### First administrator

For a local demo, `pnpm db:seed` creates an active administrator account. For a real environment, register the intended administrator through the app, verify that email, then promote the account from a trusted environment connected to that environment’s database:

```bash
pnpm admin:promote admin@example.com
```

The command requires an already verified account and writes an audit record. The administrator can then activate other verified accounts and assign their roles from Team Access. Never run this command with an untrusted address or expose it through a public route.

## Checks and tests

Run the local quality checks:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm security:audit
```

### PostgreSQL integration tests

Integration tests require a **disposable** PostgreSQL database whose name ends in `_test` or `-test`. Configure `TEST_DATABASE_URL` in `.env.test`, apply the committed migrations to that database, then run:

```bash
pnpm test:integration
```

The test suite refuses database names that do not match the disposable-test suffix. Do not point it at production or a database containing data you need.

### Browser tests

Install Chromium once:

```bash
pnpm exec playwright install chromium
```

The browser tests use `.env.test`. They expect the app at the configured `E2E_BASE_URL` (the example file uses `http://127.0.0.1:3000`), so start `pnpm dev` in one terminal and run this in another:

```bash
pnpm test:e2e
```

Authenticated role and offline-report tests need active, verified test accounts. Account-switch coverage needs two community accounts. The full repair workflow also needs a fresh `E2E_WORKFLOW_FAULT_ID`. Tests that require missing credentials are skipped; a skipped test has not verified that behavior.

## Deployment

Use a Node.js-compatible host and managed PostgreSQL. Set production secrets through the hosting provider’s encrypted environment settings, run `pnpm db:deploy` as a controlled release step, then build and start the app. Never run `prisma migrate dev` against production. Review the detailed [deployment guide](docs/DEPLOYMENT.md) and [operations runbook](docs/OPERATIONS.md) before release.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Authentication and accounts](docs/AUTHENTICATION.md)
- [API and server actions](docs/API.md)
- [Data model](docs/DATA_MODEL.md)
- [Fault reporting and offline behavior](docs/FAULT_REPORTING.md)
- [Repair management](docs/REPAIR_MANAGEMENT.md)
- [Water-point registry](docs/WATER_POINTS.md)
- [Notifications](docs/NOTIFICATIONS.md)
- [Analytics](docs/ANALYTICS.md)
- [Security and local storage](docs/SECURITY.md)
- [Testing strategy](docs/TESTING.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Operations](docs/OPERATIONS.md)
- [User experience and accessibility](docs/USER_EXPERIENCE.md)
- [Privacy notice](/privacy)

MajiFix is an application foundation, not a security certification or a field-validated service. Review access, privacy, data-retention and operational requirements before using real community data.
