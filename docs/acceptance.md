# Days 1–3 verification

Windows run on 28 December 2026. All data used for verification was synthetic.

| Check | Observed result | Evidence |
|---|---|---|
| Clean installation | Pass. The locked dependency set installs on Node 24.18.0 and npm 11.16.0 | npm ci and SQLite in-memory smoke check |
| TypeScript, lint and build | Pass. Server compiles and both MV3 pages bundle | npm run typecheck, npm run lint, npm run build |
| Pairing and local access | Pass. Wrong Origin, Host and missing credentials rejected. Rotation invalidates old token | apps/server/tests/api.test.ts and CLI rotation smoke check |
| Migration, replay and isolation | Pass. Failed migrations and writes roll back. Repeated seed preserves counts. Linked job references survive reopen | apps/server/tests/api.test.ts |
| Demo CLI | Pass. 4 companies, 20 jobs and 20 contacts verified on disk | db:migrate and seed:demo with --demo |
| Capture and status | Pass. Duplicate URLs, aliases, changed email, opt-out, stale version and event rollback covered | apps/server/tests/api.test.ts |
| CSV | Pass. Duplicate and invalid rows excluded, repeated commit replays, late conflict rolls back, expired preview rejected | apps/server/tests/api.test.ts |
| Browser workflow | Pass. Popup, pairing, company creation, job entry, applied stage, two-row import, contact edit, offline state and restart verified | tests/workflow.spec.ts in isolated Chrome for Testing |

Final totals were 12 Vitest tests and 1 Playwright workflow. The browser test closes and reopens the local listener and SQLite connection. It does not install into the user's regular Chrome profile or reboot Windows.

The browser client uses the exact-origin CORS path with storage permission only. A test with loopback host permission produced a missing Origin on private GETs and a 403. Removing that permission preserved the API's Origin requirement.

## Days 4–6 verification

Windows run on 28 December 2026. TypeScript, ESLint and production build passed. The combined suite passed **22 Vitest tests and 2 Playwright workflows**.

| Check | Observed result |
|---|---|
| Upgrade from migration 001 | Synthetic Day 3 application retained its original Mobile ID after two migration runs |
| Profile and campaigns | PUT preflight, version conflicts, edited claim verification, invalid weights and inactive campaigns passed |
| Matching | 94 with known pay, 89 with unknown pay. Explicit exclusions, remote uncertainty, alias overlap and compensation units passed |
| Match history | Repeated input reuse, job-path replay conflicts, stale claims, campaign isolation, overnight expiry and tied-score pagination passed |
| Personal Chrome workflow | Blank DB → profile → verified project → Mobile and SDE → scored job → shortlist → applied → restart. Revoking evidence made the match stale and recalculation changed 95 to 45. Checked width at 375 px |
| Day 3 regression | Original demo CSV, contact edit, application and restart flow passed with Today as the new landing page |

Evidence lives in apps/server/tests/matching.test.ts, apps/server/tests/matching-api.test.ts, tests/tracker.spec.ts and tests/workflow.spec.ts. These checks use isolated fixtures. No real candidate facts were verified or added, and the user's regular Chrome profile was not changed.

## Days 7–10 verification

Windows run on 28 December 2026. TypeScript, ESLint and production build passed. All **39 Vitest checks and four isolated Chrome workflows** passed.

- Outreach API tests verified exact revision expiry, changed PDF rejection, evidence revocation, job closure, duplicate confirmation, event rollback, correction, manual LinkedIn state changes, follow-up limits and suppression.
- Recovery tests verified overdue and snoozed tasks after restart, a five-attempt queue limit, uncertain external outcomes and Windows-protected backup recovery. Wrong-mode and corrupted copies were rejected. The CLI also produced and restored a separate demo snapshot.
- AI tests verified cloud consent, quota reservation, cache reuse, retry accounting, timeout, rejected excerpts and IDs, changed context and interrupted requests. These tests used injected providers. Ollama was unavailable on this machine. No live Gemini request or billing setup was performed.
- Chrome covered a real clipboard write in the isolated extension, explicit confirmation, snooze, reply cancellation and a mock AI suggestion that remained unapproved. Both earlier demo and personal tracker workflows still passed. No live email, Google integration or LinkedIn action took place.

## Days 11–14 implementation & release gates

Code for Days 11–12 and automated failure-matrix tests for Day 13 are implemented in this repository.

| Gate | Environment | Status | Evidence |
|---|---|---|---|
| TypeScript & ESLint | Windows local | Passed | `npm run typecheck`, `npm run lint` |
| Dependency audit | Windows PowerShell | **Passed (0 vulnerabilities)** | `npm.cmd audit` |
| Demo DPAPI backup & isolated restore drill | Windows PowerShell | **Passed** | `npm.cmd run db:backup -- --demo` & `db:restore` (`Verified isolated copy`) |
| Full Vitest suite (HTTP + unit + release gates) | Windows PowerShell | **Passed (8 files, 57/57 tests)** | `npm.cmd test` (1.78s) |
| Desktop OAuth (PKCE S256, state, expiry, one-time callback) | Mocked / unit | **Passed** | `apps/server/tests/integrations.test.ts` |
| Gmail single-draft MIME, no-send contract, PDF tamper & opt-out block | Mocked / unit | **Passed** | `apps/server/tests/integrations.test.ts`, `apps/server/tests/release-gates.test.ts` |
| Sheets 5-tab init/sync, empty-tab null safety, `pendingRemoval`, 429/404 | Mocked / unit | **Passed** | `apps/server/src/google/sheets.ts`, `apps/server/tests/integrations.test.ts`, `apps/server/tests/release-gates.test.ts` |
| Offline CSV formula safety, Unicode, secret-marker exclusion | Automated | **Passed** | `apps/server/tests/integrations.test.ts`, `apps/server/tests/release-gates.test.ts` |
| Scoped deletion preview/confirm, rollback, opt-out suppression | Automated | **Passed** | `apps/server/tests/integrations.test.ts` |
| Lease-expiry → `uncertain` & schema 5 → 6 backup/restore | Automated | **Passed** | `apps/server/tests/release-gates.test.ts` |
| Isolated Chrome E2E workflows (all 6 specs incl. offline release) | Playwright Chromium | **Passed (6/6 tests)** | `npm.cmd run test:e2e` (16.9s) |
| Live Google OAuth + 1 Gmail draft (unsent) | Owner test account | **Untested** | Requires `GOOGLE_DESKTOP_JSON` & owner consent ([google-setup.md](google-setup.md)) |
| Live private Sheets 5-tab init/sync/delete | Owner test account | **Untested** | Requires `GOOGLE_DESKTOP_JSON` & owner consent ([google-setup.md](google-setup.md)) |
| Live Ollama / Gemini check | Local / opt-in cloud | **Untested** | Ollama not installed; no live Gemini call performed |
| Manual Excel open check for CSV | Windows Excel | **Untested** | Open exported fixtures manually if Excel is available |
| Personal two-week Mobile pilot | `data/personal/` | **Untested** | Track in [pilot.md](pilot.md) |

### Release decision boundary

- **Local P0 Readiness**: Offline tracking, deterministic matching, manual outreach, formula-safe CSV export, scoped deletion, and Windows DPAPI backup/restore. Run `npm.cmd test`, `npm.cmd run build`, and `npm.cmd run test:e2e` in a normal Windows PowerShell terminal (loopback sockets are restricted inside the agent sandbox).
- **Full P0 / Live Integrations**: Remains gated until the owner completes the **Untested** live checks above. Do not treat mocked integration passes as live Google verification.
