# Security Health Page Implementation Plan

## Goal

Add an administrator-only Security Health page that gives operators a clear, safe view of the application's security posture and outstanding follow-up work. The page is an operational aid, not a security certification or substitute for a dependency scanner or deployment review.

## Product and security requirements

- Route: `/admin/security` (or the project's established admin route convention), protected on the server with `requireUser(["ADMIN"])`.
- Add an administrator-only navigation link; do not expose the page or its data to other roles.
- Never render secret values, connection strings, trusted-origin lists, raw environment data, user identifiers, or infrastructure details. Show only `Configured`, `Missing`, or `Needs attention` states and brief remediation guidance.
- Render a clear timestamp and distinguish runtime checks from external checks. Avoid claiming an audit passed unless a trusted audit result is available.
- Use a small server-side health module with pure, unit-testable checks; avoid creating an unauthenticated endpoint for these details.
- Keep dependency and deployment checks honest: show `Not checked` when there is no trusted, fresh result. Do not run `pnpm audit` on each page request.
- The page must remain useful when optional integrations are absent, and must not fail if one optional check cannot run.

## Initial checks to show

### Runtime configuration

- Authentication secret exists and meets the configured minimum length.
- Production authentication and app origins are configured as valid HTTPS origins and use the same canonical origin.
- Production database URL is PostgreSQL, non-local, and enables TLS; never display the URL.
- Production email delivery configuration is present without revealing keys or sender values.
- Notification worker secret exists and meets the minimum length.
- Required security response headers are present in the shared application policy; report policy status without echoing policy internals.

Checks should use the same validation rules as `scripts/production-env.mjs` where practical. Do not label dev/test environments as production-ready; label environment context explicitly.

### External / operational follow-ups

- Production dependency audit: `Not checked` unless CI or a deliberate audit process stores a verified, timestamped result.
- Database backup/restore, trusted proxy configuration, sender-domain verification, upload scanning, and privacy-operator readiness: `Operator verification required` until there is a reliable source of truth.
- Link to `docs/SECURITY.md`, `docs/OPERATIONS.md`, and the production audit command for remediation.

## Implementation steps

1. Confirm current Next.js page, navigation, styling, and route authorization conventions from the installed project docs and source.
2. Add a pure security-health collector that accepts an environment input and returns typed check results containing only safe labels, statuses, summaries, and remediation links.
3. Reuse or extract production environment validation rules to avoid drift; ensure output errors are generic and never contain supplied values.
4. Add server-rendered `/admin/security` page. Authorize before collecting or rendering any operational status.
5. Add the admin-only navigation entry and accessible status indicators that work without color alone.
6. Add unit tests for passing, missing, malformed, insecure, and placeholder settings, plus assertions that outputs do not contain secret input values.
7. Update `docs/SECURITY.md` and `docs/OPERATIONS.md` to document page scope, limitations, and audit-result provenance.
8. Verify with typecheck, lint, unit tests, production build, and role-access checks. If live dependency audit cannot access the registry, report that explicitly and keep the UI status as `Not checked`.

## Acceptance criteria

- Non-admins cannot access the route or its runtime data; unauthorized requests follow the existing authorization behavior.
- Admins see runtime configuration checks with actionable status and last-checked time.
- No secret, credential, origin list, database URL, or raw environment value is included in rendered output or logs.
- The UI does not claim that the application is "secure" or "perfect" and clearly states its scope and limitations.
- Dependency audit status is backed by a trusted timestamped result or shown as not checked.
- Unit tests cover each check and verify that sensitive input strings never appear in returned results.
- Existing navigation and page styling remain usable on narrow screens and with assistive technology.
- Typecheck, lint, unit tests, and production build pass; any unavailable external checks are called out.

## Out of scope for the first version

- Running scans or mutating deployment configuration from the browser.
- Exposing detailed infrastructure diagnostics to application users.
- Treating static configuration checks as penetration testing or compliance certification.
- Persisting audit results until a trusted CI or deployment result source is designed.
