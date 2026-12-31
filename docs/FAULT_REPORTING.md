# Fault reporting and prioritisation

## Purpose

The fault-reporting module creates a traceable record when a registered community water point develops a fault. It captures the reported impact, suggests an operational priority, and provides the initial record used by the assessment and repair workflow.

The priority engine is a transparent triage aid. It does not diagnose equipment, establish water safety, or replace an operator's judgement.

## Who can report

- `COMMUNITY`: may report a fault against any water point visible in the public registry.
- `OPERATOR`: may report faults only against water points assigned to that operator.
- `ADMIN`: may report faults against any registered water point.
- `TECHNICIAN`: does not create fault reports in this workflow. Technicians update repair jobs assigned to them.

All callers must have an active authenticated account. The server rechecks the water-point ownership before writing the report.

## Report fields

| Field | Validation / meaning |
|---|---|
| Water point | Required registered water-point ID |
| Category | Mechanical, pump, electrical, pipe leakage, water-quality concern, low yield or other |
| Description | 10–2,000 characters |
| People affected | Integer from 0 to 1,000,000 |
| Downtime | Integer hours from 0 to 8,760 |
| All service interrupted | Whether the water point has stopped providing all service |
| Alternative water available | Whether affected people have another water source |
| Evidence | Optional single JPEG, PNG, WebP or PDF file, up to 4 MB |

A selected zero-byte file is rejected. Evidence files are signature-checked on the server. The original filename is sanitised. Files are stored in PostgreSQL as private evidence records and can only be downloaded by a user who can view the related fault. Downloads use attachment disposition, `nosniff`, and private no-store caching.

The database-backed file approach is suitable for the bounded MVP upload size. Before scaling to large evidence volumes, move binary objects to private object storage and retain only object keys and metadata in PostgreSQL.

## Duplicate and abuse controls

- A second active report from the same reporter for the same water point and category within 30 minutes is treated as a likely duplicate. The user is directed to the existing report.
- A reporter may submit at most 10 fault reports in a fixed 60-minute window. A per-user database counter uses conditional updates so concurrent requests cannot increment beyond the limit.
- Duplicate detection is a usability safeguard, not a guarantee against concurrent duplicate submissions. Operators should still review similar reports before combining or rejecting them.
- A resolved, rejected or cancelled report does not block a later report for a new incident.

The authenticated `POST /api/fault-reports/sync` endpoint also accepts a client-generated UUID in `clientSubmissionId`. PostgreSQL enforces uniqueness on that value. Repeating a submission with the same key returns the original report ID and reference before duplicate detection or rate-limit accounting. The unique constraint and transactional recovery path protect concurrent retries. Requests with different keys still pass through the existing 30-minute likely-duplicate check.

## Priority calculation

The priority score is the sum of the following factors.

| Factor | Condition | Points |
|---|---|---:|
| People affected | 50–199 | 1 |
| People affected | 200–499 | 2 |
| People affected | 500 or more | 3 |
| Health facility | Water point serves a health facility | 3 |
| School | Water point serves a school | 2 |
| Downtime | 6–23 hours | 1 |
| Downtime | 24–71 hours | 2 |
| Downtime | 72 hours or more | 3 |
| Alternative source | No alternative water source is available | 2 |
| Service interruption | All service is interrupted | 2 |

Priority bands:

- `CRITICAL`: 8 points or more.
- `HIGH`: 4–7 points.
- `NORMAL`: 0–3 points.

The school and health-facility factors come from the registered water-point record. Other impact values come from the submitted report. The factor breakdown and score are stored as a snapshot at submission time. The report detail page displays that original snapshot even if the water-point registry is edited later.

An authorised administrator or the operator assigned to the water point may override the priority. An override requires a 10–500 character reason, creates a repair-timeline entry, and writes an audit record. The original numeric score is retained as the calculated score; the current priority field records the operator's decision.

## Water-point status effects

When a report is created, the system examines all active reports for the water point:

- If at least one active report says all service is interrupted, the water point becomes `NON_OPERATIONAL`.
- If active reports exist but none reports a complete interruption, the water point becomes `PARTIALLY_OPERATIONAL`.
- If no active reports remain after a rejection, the system does not assume the water point is operational. Its status is left unchanged until an authorised inspection or restoration confirmation establishes the service state.

Every automatic status change is written to `WaterPointStatusChange` in the same database transaction as the report change.

## Report lifecycle

`REPORTED → UNDER_ASSESSMENT → APPROVED → ASSIGNED → IN_PROGRESS → REPAIR_COMPLETED → AWAITING_CONFIRMATION → RESTORED`

A report can also be `REJECTED` during assessment. A failed restoration confirmation returns it to `REOPENED` for reassignment.

This phase implements report submission, initial prioritisation, evidence, duplicate handling, report filtering, assessment, priority overrides and their audit records. The repair stages remain part of the wider repair-management workflow.

## Access control

| Role | List and detail access | Create | Assess / override | Download evidence |
|---|---|---|---|---|
| Admin | All reports | Yes | Yes | All reports |
| Operator | Reports for assigned water points | Yes, assigned points only | Assigned water points only | Assigned water points only |
| Technician | Assigned repair jobs only | No | No | Assigned jobs only |
| Community | Reports submitted by that user | Yes | No | Own reports only |

Access checks run on the server for page queries, server actions and evidence downloads. Hiding a button is not treated as an access-control boundary.

## Operational guidance

1. Reporters should select the closest matching fault category and describe observable symptoms rather than guess at a technical diagnosis.
2. People affected and downtime should be estimates when exact counts are unavailable.
3. Do not mark a water point restored because a repair task was marked complete. Restoration requires the separate confirmation workflow.
4. Treat water-quality concerns as reports requiring appropriate testing. The priority score does not determine whether water is safe to drink.

## User-facing workflow

### Creating a report

1. An active administrator, operator or community member opens **Fault reports → Report a fault**. Technicians use their assigned repair-job workflow instead.
2. The form lists only water points visible to that account. An operator sees only points assigned to them; community members and administrators use their respective registry access.
3. The reporter selects a point and category, enters estimated impact and downtime, describes observable symptoms, indicates whether all service has stopped and whether another source is available, and may attach one evidence file.
4. The server validates every field, reloads the point under the caller's access scope, validates file signature and size, checks duplicates, applies the per-user submission limit and writes the report and audit event transactionally.
5. A successful report receives a reference in the form `MF-<year>-<12 uppercase hex characters>`, starts in `REPORTED`, stores its calculated priority and factor snapshot, and creates the initial timeline entry. The reporter is redirected to its detail page.

The form presents validation, unavailable-point, evidence and rate-limit errors without exposing database details. A likely duplicate links back to the existing report, where the reporter can add information through the report workflow.

### Finding and reviewing reports

The **Fault reports** list is scoped to the current user's access and supports text search by reference, description, water-point name, code or county, plus filters for priority, status and category. Results are paginated at 20 records per page. The list shows matching, active and critical-active counts; active counts exclude `RESTORED`, `REJECTED` and `CANCELLED` reports. Selecting a reference opens its detail page and timeline.

Administrators can review all reports. Operators can review reports for their assigned water points. Community members can review only reports they submitted. Technicians can see reports only through repair jobs assigned to them. The detail page applies these same access rules on the server.

### Assessment and handoff

An administrator or the operator assigned to the water point can assess reports in `REPORTED` or `UNDER_ASSESSMENT`. Assessment notes are required (4–1,000 characters). An `ASSESS` decision moves a new report to `UNDER_ASSESSMENT`; approval moves it to `APPROVED` and creates or updates the related repair job; rejection moves it to `REJECTED` and records the reason. Optional estimates must be between 0 and 1,000,000,000. State changes, notes and audit events are written server-side, with status rechecked during the transaction to prevent stale concurrent decisions.

The broader repair workflow then handles assignment, technician acceptance, work updates, evidence, completion and restoration confirmation. Fault reporting itself does not mark the water point operational when a report is rejected or a repair is marked complete. See [Repair Management](REPAIR_MANAGEMENT.md) for assignment, cost decisions, repair updates, delays and community/operator restoration confirmation.

## Notifications and audit history

After report creation, the application attempts to notify the fault participants that the report was received and is awaiting review. Notification delivery failures are handled without undoing a successfully committed report. Later assessment and repair events use the notification workflow described in [Notifications](NOTIFICATIONS.md).

Report creation writes a `FAULT_REPORTED` audit event in the same database transaction as the report. It records the actor, report reference, calculated priority and whether evidence was attached; it does not store the file contents in audit metadata. Status changes caused by active faults are recorded in water-point status history. Repair timeline entries retain assessment and workflow notes.

## Offline drafts and synchronization

The new-report form stores multiple independent drafts in the existing browser IndexedDB database. Each draft has a local UUID, is associated with the signed-in account that created it, and stores all report fields plus optional evidence as a Blob with its filename, content type and last-modified time. Creation and last-modified timestamps are retained. The most recently updated draft opens by default; users can open another saved draft, start a new one, or explicitly delete a draft. Editing one draft does not replace other drafts. Existing single-draft records are upgraded in place and retained.

Drafts and submitted pending reports are separate IndexedDB records. Offline submission validates locally and moves the draft to the outbox with its report UUID, stable client submission UUID and evidence Blob. The authenticated app shell processes pending reports at startup, on network recovery, when the app regains focus or visibility, from a manual sync control, and through Background Sync where supported. Foreground sync is the fallback. Each report is claimed independently and submitted as multipart data through `POST /api/fault-reports/sync`; the server must acknowledge it with a report ID and reference before local state becomes `SYNCED`.

Network errors, timeouts, server errors and rate limits remain pending with exponential backoff and jitter. `Retry-After` is respected. Authentication failures move to `NEEDS_AUTH`; invalid or rejected payloads move to `FAILED` and do not retry automatically. A report saved under a different account is not submitted under the current session. Expired `SYNCING` leases recover as pending. The client retains idempotency keys across retries, so a response lost after database commit is resolved by replaying the same submission key.

Drafts and queued reports are stored locally without application-level encryption, stay in that browser profile/device, and can be removed by browser storage cleanup. Shared-device users should clear local records after use. IndexedDB availability and quota depend on the browser.

The form labels local drafts as saved on this device and keeps them separate from the submission queue. Queue rows show a plain-language state, the latest attempt or submission time, any server reference, and actionable failure or sign-in guidance. The authenticated app shell shows device connectivity and the last sync check and provides manual sync without requiring the report form to remain open. A network-available indicator does not claim that the backend is reachable; a report is marked submitted only after the server acknowledges it with a reference.

## Data and implementation boundaries

- A report belongs to one registered water point and one reporter. The human-readable reference is unique; the report stores the selected category, description, impact estimates, interruption flags, current status, current priority, calculated score and factor snapshot.
- Evidence is a separate private database record linked to the report and uploader. The application accepts one file per submission, with a 4 MB limit, and detects JPEG, PNG, WebP or PDF from file signatures rather than trusting the browser MIME type. Downloads are authorized against the parent fault and delivered as attachments with `nosniff` and private no-store caching.
- Duplicate matching uses reporter, water point, category, active status and a 30-minute lookback. It remains a business-level safeguard for distinct submissions. Sync requests use a separate unique client submission ID to make retries idempotent.
- The submission throttle is 10 reports per reporter per fixed 60-minute window. It is enforced in PostgreSQL with conditional updates so concurrent submissions cannot exceed the limit.
- Priority is calculated from the water point's registered school/health-facility data plus the submitted impact values. The stored factor snapshot preserves the basis used at submission even if registry details later change. Authorized priority overrides require a reason and preserve the original calculated score.
- The public water-point registry does not expose other community reporters' identities or private fault histories. Server-side queries and mutations enforce the access policy; UI visibility alone is not relied on.

## Verification and known limitations

Automated tests cover report policy, report validation/priority policies, evidence file validation, access boundaries, rate limiting, notifications and related repair workflow rules. The exact tests run in the current checkout are listed in [Testing Strategy](TESTING.md). Database-backed integration and browser end-to-end coverage require the dedicated disposable test database and test accounts described there.

Offline support requires the authenticated report page and its current water-point choices to have been loaded while online. There is no cached offline report list, offline account access, cross-device sync, or guarantee that browser storage persists.

## Offline report drafts and submission queue

The fault form uses one IndexedDB database with separate stores for saved drafts and submitted reports. Drafts have the `DRAFT` state. While offline, submit validates report fields and evidence locally, then atomically moves the draft into the outbox as `PENDING`. The report UUID is retained and a client submission UUID is generated once and stored with the full payload and evidence Blob. Each pending item is independent and associated with its originating account.

Queue records track `PENDING`, `SYNCING`, `SYNCED`, `FAILED` or `NEEDS_AUTH`, attempt count, last attempt time, next retry time and server reference. A storage claim changes only a due pending item to `SYNCING` and uses a short lease to prevent concurrent processing. Expired claims are recovered as `PENDING` when the queue is next retrieved. Failed records can be manually retried. Authentication-blocked records resume when the originating account signs in again; current server permissions are still checked for every submission.

Evidence has its own local state: `NONE`, `PENDING`, `UPLOADING` or `UPLOADED`. Report fields and evidence are sent together using the existing authenticated report endpoint and its idempotency key; the backend stores the report and evidence in one transaction. The local Blob is retained on all failures and after acknowledgement until the user deletes the local copy. If a response is lost after commit, retry returns the original server report and reference instead of creating a second attachment.

Drafts and queued reports stay in the current browser profile/device, are not encrypted by the application, and may be removed by browser storage cleanup. IndexedDB availability, quota and evidence file-input restoration depend on the browser.

Sign-out does not remove local records. Only records belonging to the authenticated account are shown; syncing requires that same account and server-side permissions are checked again. On a shared device, use a separate browser profile and delete local drafts and queued copies before handing over the profile.
