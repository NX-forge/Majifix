# Testing Strategy

## Automated checks
- `pnpm typecheck` – TypeScript diagnostics.
- `pnpm lint` – ESLint.
- `pnpm test` – Vitest unit tests.
- `pnpm build` – production build and Prisma generation.

## Phase 2 authentication acceptance scenarios
1. Registration creates a `COMMUNITY` account in `PENDING` status.
2. Public registration cannot set a role or account status.
3. Unverified accounts cannot sign in.
4. Verified but pending accounts cannot create a session.
5. Active, verified accounts can sign in.
6. Suspended accounts cannot create a session.
7. Account suspension revokes all existing sessions.
8. Role changes revoke all existing sessions.
9. The last active administrator cannot be demoted or suspended.
10. An account cannot be activated before email verification.
11. Password reset links expire and reset requests do not disclose account existence.
12. Password reset revokes all active sessions.
13. Password change requires the current password and revokes other sessions.
14. Users can revoke another session that belongs to them.
15. A user cannot revoke a session belonging to another user.
16. Authentication rate limits are stored in PostgreSQL.
17. A community user cannot access another reporter's fault detail or timeline.
18. A technician cannot confirm restoration.
19. A community member can confirm restoration only on their own report.
20. A suspended technician cannot receive a new repair assignment.

## Existing domain acceptance scenarios
1. A visitor cannot open protected dashboard routes.
2. A technician cannot access or update a job assigned to another technician.
3. A fault cannot be approved without assessment notes.
4. A technician cannot skip from `ASSIGNED` directly to `RESTORED`.
5. Repair completion moves to awaiting confirmation, not restored.
6. A positive confirmation sets the report to `RESTORED` and water point to `OPERATIONAL`.
7. A negative confirmation reopens the report.
8. An unavailable or non-technician account cannot receive an assignment.

## Current automated coverage

Vitest contains unit tests for priority scoring and factor snapshots, pure access-control policies, and evidence file validation. The repository still requires database-backed authentication tests and browser end-to-end tests for the scenarios above. A written acceptance scenario is not evidence that the scenario has already passed.

Run the full check suite after dependencies are installed and the Prisma migration is applied:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```


## Phase 4 fault reporting acceptance scenarios
1. Only active community, operator and admin accounts can submit reports.
2. An operator can report only against water points assigned to that operator.
3. A report must reference an existing water point and pass server-side field validation.
4. A report receives a unique human-readable reference.
5. A same-reporter, same-water-point, same-category active report in the prior 30 minutes is detected as a likely duplicate.
6. A user cannot submit more than 10 reports in a fixed 60-minute window.
7. Priority is calculated from people affected, registered school/health-facility dependencies, downtime, alternative-source availability and full-service interruption.
8. The report detail page displays every factor contributing to the score.
9. An operator can assess, approve, reject and override priority only for assigned water points.
10. A priority override requires a reason and is written to the repair timeline and audit log.
11. Only JPEG, PNG, WebP and PDF evidence with matching file signatures can be uploaded, with a 4 MB limit.
12. Evidence downloads are restricted to users who can view the parent fault.
13. Community users see only their own reports; technicians see only assigned repair jobs.
14. A rejected report does not automatically mark a water point operational.
15. Automatic water-point status changes are recorded with a reason and actor.

## Phase 4 unit-test coverage
- Priority thresholds and factor breakdown.
- Role-specific report visibility, management and submission policies.
- Evidence file signature, size and filename validation.


## Phase 5 tests

`src/__tests__/repair-policy.test.ts` covers manager scope, technician assignment ownership, acceptance requirements, allowed technician status transitions, service-area matching, estimate bounds, pending/rejected estimate gates, service-area matching and repair-note length. Database integration and browser end-to-end tests are still required against a disposable PostgreSQL database.

## Phase 6 analytics checks

- [ ] Analytics date inputs accept valid inclusive `Africa/Nairobi` calendar dates.
- [ ] Invalid calendar dates and reversed ranges fall back to the last 30 days.
- [ ] Admin aggregates include all records.
- [ ] Operator aggregates exclude water points assigned to other operators.
- [ ] Technician aggregates include only that technician's assigned repair jobs.
- [ ] Community aggregates include only reports submitted by that account.
- [ ] Zero denominators render as unavailable rather than `NaN` or infinity.
- [ ] Missing or reversed timestamps do not affect duration averages.
- [ ] Report-to-assignment, repair duration and total downtime use the documented timestamp pairs.
- [ ] Repeat-report counts are described as repeated reports, not confirmed recurring defects.
- [ ] Historical date filters do not imply historical water-point status.
- [ ] Analytics duration sample cap is visible in the UI and documentation.


## Phase 7 notification checks

- Verify notification recipients are limited to the fault reporter, assigned operator, and assigned technician, excluding the actor.
- Verify each workflow event creates the correct notification category.
- Verify in-app visibility and email delivery preferences are respected independently.
- Verify users cannot read or mark another user's notifications as read.
- Verify the dispatcher rejects missing or invalid worker secrets, retries failures, caps attempts at five, and recovers stale `SENDING` claims.

## Phase 8 security and integration checks

- `pnpm test` includes unit tests for security headers, constant-time worker-secret validation, rate-limit decisions and retention policy.
- `pnpm test:integration` runs PostgreSQL persistence, rollback, session-revocation and concurrent rate-limit tests only when `TEST_DATABASE_URL` is set. The target database name must end in `_test` or `-test`.
- `pnpm test:e2e` runs Playwright tests for unauthenticated redirects, worker endpoint rejection, optional admin/community access boundaries and a full repair-to-restoration workflow when dedicated accounts and a fresh `E2E_WORKFLOW_FAULT_ID` are supplied. Install Chromium with `pnpm exec playwright install chromium`.
- `pnpm security:audit` checks production dependency advisories.
- `pnpm db:retention:report` previews eligible data without deleting it. Execute cleanup only after reviewing the report.

Copy `.env.test.example` to `.env.test` and point `DATABASE_URL` and `TEST_DATABASE_URL` at a dedicated disposable database whose name ends in `_test` or `-test`. Apply the committed migrations before integration tests. For browser tests, install Chromium with `pnpm exec playwright install chromium`; seed the test database and set `E2E_WORKFLOW_FAULT_ID` to exercise the full repair workflow. Never use production credentials or data for automated tests.

## Phase 9 UI coverage

The Playwright security suite also checks the public mobile navigation menu, narrow-screen navigation behavior, and role-aware visibility of team and analytics navigation links. Run `pnpm test:e2e` with the configured test environment. The mobile public-navigation tests do not require authenticated test users.

## Offline draft storage checks

- `src/__tests__/offline-drafts.test.ts` verifies unavailable IndexedDB and quota exhaustion produce actionable storage errors.
- `e2e/offline-drafts.spec.ts` verifies multiple independent drafts, Blob evidence restoration, explicit deletion and persistence after closing and reopening a tab. It requires dedicated active community credentials in `.env.test`.
- Existing drafts are upgraded in place when the IndexedDB version changes. A dedicated legacy-schema migration test is still outstanding.

## Phase 3 fault submission idempotency checks

- `src/__tests__/fault-report-idempotency.test.ts` verifies existing-key replay returns the original reference, invalid keys are rejected, and a unique-constraint race is reconciled to the original report.
- `src/integration-tests/database.integration.test.ts` verifies a sequential retry after a simulated lost response returns the original report and does not increment the submission counter or duplicate the audit record.
- The same integration suite sends concurrent requests with one client submission UUID and verifies they resolve to one report and one rate-limit charge.
- The database unique constraint on `FaultReport.clientSubmissionId` is the final concurrency guard. These PostgreSQL tests require the disposable `TEST_DATABASE_URL` database and the committed migrations to be applied.
- Requests with distinct submission UUIDs continue to use the existing 30-minute duplicate safeguard.

## Offline fault synchronisation checks

- `src/__tests__/fault-report-sync.test.ts` verifies retry targets, jitter bounds, `Retry-After` parsing and response classification.
- `e2e/offline-drafts.spec.ts` queues multiple reports with evidence, refreshes the browser, simulates an expired processing lease, loses an HTTP response after the server has committed, and verifies idempotent retry references and independent completion. It needs an active community E2E account and the configured database.
- The same browser suite includes mobile-width failed-submission/manual-retry and authentication recovery/account-isolation scenarios. The authentication recovery scenario also requires a second active community account. `test.skip` means these scenarios were not executed; inspect the Playwright summary for actual results.
- The foreground engine runs from the authenticated app shell and retries due records on startup, connectivity recovery, focus, visibility and manual request. `public/service-worker.js` processes owner-tagged Background Sync events where supported. Browser Background Sync coverage is not guaranteed by the default Playwright configuration; the E2E scenario blocks service workers to verify the reliable foreground fallback.
- `SYNCED` is only written after the API returns `submitted` or `already-submitted` with the server report ID and reference.
- Retry unit tests cover the configured delays, jitter bounds, `Retry-After` parsing and classification for success, auth, 429, server and permanent responses. They do not exercise persisted queue transitions for 429/500 responses or `Retry-After` end to end.

## Offline evidence and authentication recovery checks

- `src/__tests__/fault-report-idempotency.test.ts` verifies that a queued operator report is rejected when the water point is no longer assigned to that operator.
- `e2e/offline-drafts.spec.ts` includes an account-mismatch rejection and an auth-recovery scenario that preserves evidence across sign-out, hides the first account's queue while another account is signed in, and resumes only after the originating account returns. The account-switch scenario requires `E2E_SECOND_COMMUNITY_EMAIL` and `E2E_SECOND_COMMUNITY_PASSWORD` in addition to the first community test account.
- A dropped response after successful API commit is retried with the same idempotency key; the API returns the original report and attachment remains represented as `UPLOADED` only after acknowledgement.
- Sign-out intentionally does not clear IndexedDB. Browser profile access is not encryption: use separate profiles on shared devices and remove local report/evidence copies explicitly.

The offline Playwright suite requires the web app, migrated disposable database and active community accounts; account-switch coverage needs a second account. Closing and reopening a tab models ordinary browser restart recovery, not an operating-system crash or browser process kill. Evidence uses one multipart request with report creation, so there is no independently resumable server-side chunk upload. Direct browser tests for concurrent tabs, real storage quota exhaustion and interrupted multipart transport remain outstanding. The storage unit test checks quota error classification, while the UI reports an actionable message when IndexedDB rejects a write.
