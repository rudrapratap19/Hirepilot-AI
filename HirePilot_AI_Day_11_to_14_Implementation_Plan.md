# HirePilot AI | Days 11–14 implementation plan

[Phase roadmap](./HirePilot_AI_Phase_Wise_Plan.md) · [Blueprint §§11–17](./HirePilot_AI_Development_Blueprint.md) · [Days 7–10](./HirePilot_AI_Day_7_to_10_Implementation_Plan.md) · [Existing acceptance evidence](./docs/acceptance.md)

**Release goal** A Windows user can track an application locally, prepare one reviewed Gmail draft, export a safe CSV, refresh a private Sheet, disconnect Google and continue offline. The release decision depends on recorded results. All checkboxes below are pending.

| Day | Roadmap budget | Build in this order | Exit demonstration |
|---|---:|---|---|
| 11 | 4 h | Queue changes → OAuth → Gmail → manual confirmation | One approved revision creates at most one remote draft. No automatic send |
| 12 | 4 h | CSV → workbook → reconciliation → privacy controls | Safe offline export and a repeatable one-way sync |
| 13 | 4 h | Clean installation → regression → failure injection → release candidate | Reproducible build with evidence for each release gate |
| 14 | 3 h | Windows onboarding → controlled live checks → pilot → decision | Verified feature list, known limitations and a pilot log |

The roadmap allocates **15 focused hours**. The split within Days 13–14 is proposed. Reserve another 6–10 hours if consent setup, native dependencies, crash recovery or live checks need more work. External account approvals and the following two-week pilot are outside that estimate.

**Scope and cost** Retain local-only operation with every integration disabled. Keep Gmail and Sheets independently optional. Do not enable billing, hosting or paid AI. Verify applicable account limits and permissions before a live trial. Use synthetic records, an isolated test database and mocked providers for automated testing. Live checks require the account owner’s consent and deliberately selected test data. No message sending, bulk actions, inbox import or LinkedIn automation.

## Repository checks before implementation

| Current code | Change required |
|---|---|
| [Queue](./apps/server/src/queue.ts) returns a status and optional retry delay. [CLI](./apps/server/src/cli.ts) calls worker(db) without handlers | Register configured handlers. Commit the remote result and queue completion together under the active lease. Separate safe sync retries from ambiguous create operations |
| [Backup verification](./apps/server/src/backup.ts) accepts only schema 5 | Make verification compatible with the existing snapshot format before migration 006. Test restoring both versions into isolated destinations |
| [Draft approval](./apps/server/src/outreach/drafts.ts) requires approved status. [Thread events](./apps/server/src/outreach/events.ts) revalidate that status for local draft sends | Give gmail_created a distinct manual-confirmation path. Preserve the original approval and record any external edits separately |
| [API](./apps/server/src/app.ts) wraps mutating POSTs in synchronous transactions and usually returns 201 | Use short enqueue transactions with 202 responses. Keep OAuth, filesystem and Google network calls outside write transactions |
| [Extension client](./apps/extension/src/client.ts) expects JSON and uses an eight-second timeout | Add authenticated binary downloads and queue polling. Keep the existing private-route protection |
| [Migration 001](./apps/server/migrations/001_initial.sql) contains remote_refs, unique queue keys and Gmail draft IDs | Reuse these structures. Add only missing fields. Keep Gmail draft ID, Gmail message ID and RFC Message-ID distinct |
| [Existing test evidence](./docs/acceptance.md) records 39 Vitest checks and four Chrome workflows | Re-run before changes. Treat live Ollama and Gemini as unverified until independently exercised |

## Day 11 — Desktop OAuth and Gmail drafts

**Prerequisites** Working pairing, a verified test address, an approved email revision, and disposable fixtures. Begin with fake adapters while the Google project is unavailable.

### 11.1 · Establish the integration boundary · 40 min

- [ ] Record baseline results using the commands below. Stop any development listener on port 4317 before Playwright. Check that the active test path differs from both personal and demo storage.
- [x] Add server-only Google client, OAuth and MIME dependencies. Candidate packages are googleapis, google-auth-library and a maintained MIME builder. Verify compatible versions and lock them. Keep dependencies and credentials out of the extension bundle.
- [x] Define shared contracts in packages/shared/src/integrations.ts for feature flags, connection status, queue receipts, safe error codes and reconciliation actions. Export through the shared index.
- [x] Add apps/server/migrations/006_integrations.sql for missing operation metadata. Track feature, account binding, local entity ID, revision, operation key, request phase, remote IDs and reconciliation timestamps. Keep raw OAuth tokens and complete MIME bodies out of SQLite.
- [x] Update backup validation to recognize supported schema versions. Verify the original snapshot before migrating a restored copy. Leave restored integrations paused and require account verification before resuming.
- [x] Extend the worker result contract to carry validated remote references. Guard completion by owner and lease. If a request can outlast the existing 60-second lease, renew it or use a shorter bounded provider timeout. Never discard an observed remote success without recording a reconciliation item.

**Checkpoint** A mock handler can commit one remote ID and queue success atomically. A simulated crash between external success and local completion cannot produce a second automatic create.

### 11.2 · Implement feature-specific OAuth · 55 min

Proposed files → apps/server/src/google/oauth.ts, credentials.ts, client.ts and routes.ts.

- [x] Validate the existing GMAIL_ENABLED and SHEETS_ENABLED flags. Both default to false. Add a server-side desktop client configuration path outside tracked files. Missing credentials disable only the affected feature.
- [ ] In the owner’s Google project, enable only selected APIs, configure the consent audience and test user where needed, and prepare desktop credentials. Verify current scope and authorization requirements against official documentation before live use.
- [x] Start authorization only after an explicit Settings click. Bind an ephemeral listener to 127.0.0.1, generate one-use state and PKCE S256, set a short expiry, and open the official consent flow in the system browser.
- [x] Validate callback path, state, expiry, redirect URI and one-time use before exchanging the code. Close the listener on success, cancellation, timeout or failure. Never log callback URLs, codes or tokens.
- [x] Request gmail.compose for draft creation and drive.file for the app-created workbook. Explain that the Gmail grant is broader than the feature. Do not implement any send method. Avoid broad inbox or Drive scopes.
- [x] Protect credentials using the existing Windows CurrentUser protection helper and restricted per-mode storage. Track the actual granted scopes and account binding. Preserve a valid refresh token if a refresh response omits it.
- [x] Handle denied consent, expired grants, account changes and revoked credentials. Disconnect must disable new work immediately, attempt revocation where supported, remove local secrets and hold affected queued work. Recheck other features if they share a grant.

| Proposed route under /api/v1 | Behavior |
|---|---|
| GET /integrations/google/status | Return enabled, connected, granted features, masked account label and reconnect state |
| POST /integrations/google/connect | Start consent for selected features. Return a short-lived attempt ID |
| GET /integrations/google/connect/:id | Report pending, connected, denied or expired without callback data |
| POST /integrations/google/disconnect | Terminate the selected connection and report affected features |

### 11.3 · Build the Gmail operation · 65 min

- [ ] Add google/gmail.ts and google/mime.ts. Allow the adapter to create a single Gmail draft. Keep sending, scheduled delivery, inbox access and guessed addresses outside the interface.
- [ ] Add POST /drafts/:id/gmail accepting expectedRevision and approvedHash with an Idempotency-Key. Load the recipient, exact subject/body and optional attachment from the server. Reject a client-supplied address or file path.
- [ ] Revalidate channel, verified email, suppression, current evidence, opening status, approval expiry and attachment digest before enqueueing. Use a unique operation key combining account, draft ID, revision and approval hash. Return an existing receipt on identical retries.
- [ ] Immediately before the external call, repeat the authorization checks. Read the approved PDF once and hash the same bytes used in the MIME message. Reject changed bytes, linked paths, unsafe headers, extra recipients or an attachment beyond the existing 5 MiB cap.
- [ ] Construct one UTF-8 MIME message with one To address and a stable RFC Message-ID. Encode it as base64url. Use a MIME library for Unicode, escaping and attachment boundaries.
- [ ] Persist the returned Gmail draft ID and any returned message ID separately. Record gmail_created, remote reference and queue completion atomically. Disable a second create for that approved revision.
- [ ] If a timeout or crash leaves the write outcome unknown, mark uncertain. Show the recipient, subject and attempt time for manual inspection in Gmail Drafts. Require an explicit reconciliation decision before another attempt. Never assume absence from a timeout.

### 11.4 · Connect the extension and manual confirmation · 40 min

- [ ] Add views/integrations.ts and extend views/outreach.ts. Show connection state and one Create Gmail draft button only on valid approved email drafts. Disable the button while queued or running.
- [ ] Poll GET /queue/:id with bounded backoff. Stop polling on navigation. On reopen, reload the saved operation state instead of creating another operation.
- [ ] Show a link to Gmail Drafts on success. Keep the draft creation, application stage and confirmed send count independent. Do not launch Gmail automatically.
- [ ] When the user confirms an actual send, require the observed time and ask whether the text changed in Gmail. Record external changes as a separate note. Preserve the immutable approved revision and remote linkage.
- [ ] Create exactly one follow-up from the observed send time. A later reply or opt-out cancels it. Show an explicit warning that disconnecting or suppressing a contact cannot remove an already-created remote draft.

### 11.5 · Day 11 acceptance · 40 min

| Test | Required result |
|---|---|
| Spoofed, replayed or expired callback | No credential saved. Listener closes |
| Double click and network retry | One queue operation and at most one remote creation |
| Approval expires or PDF changes while queued | No external create call |
| POST succeeds remotely and response is lost | Uncertain state survives restart. No blind retry |
| Disconnect during a request | New calls stop. Existing result is recorded or held for review |
| Create → inspect → manually confirm twice | Zero sends on creation, one confirmed message and one reminder after confirmation |

**Suggested commits** `feat: add protected desktop OAuth connections` and `feat: create one Gmail draft per approved revision`.

## Day 12 — CSV, private Sheets and deletion controls

**Dependency** CSV works independently. Sheets uses the Day 11 OAuth boundary and durable worker. SQLite remains authoritative.

### 12.1 · Deliver offline CSV first · 40 min

- [ ] Add server/src/exports/csv.ts under apps and share projection definitions with Sheets. Define fixed column allowlists. Exclude credentials, private notes, message bodies, evidence references, attachment paths and contact addresses by default.
- [ ] Implement GET /exports/applications.csv and GET /exports/outreach.csv. Preserve application stage versus outreach state, campaign, salary currency and period, UTC timestamps and stable IDs.
- [ ] Use a maintained CSV writer. Quote delimiters, line breaks and embedded quotes. Neutralize formula-like values beginning with =, +, -, @, tab or carriage return, including leading whitespace. Test malicious strings in every user-controlled column.
- [ ] Deliver UTF-8 with an Excel-compatible BOM, a safe filename and attachment headers. Add an authenticated fetch-to-Blob helper and revoke object URLs after download. Never put bearer credentials into a URL.
- [ ] Test empty exports, commas, multiline fields, Hindi names and ₹ amounts. Reparse the CSV and compare expected rows. Record a separate manual Excel-open check if Excel is available.

### 12.2 · Create the private workbook · 40 min

- [ ] Show a preview of exactly which fields will leave the device. Require explicit initialization. Use a private app-created workbook named **HirePilot AI — Job Tracker**. Never share it publicly or add collaborators.
- [ ] Add POST /integrations/sheets/initialize. Store workbook ID, account binding, tab IDs, projection version and initialization status. Reuse an existing verified workbook on repeated clicks.
- [ ] Treat a lost workbook-creation response as uncertain. Do not retry it using the queue’s general sheet_sync retry policy. Separate creation from ordinary reconciliation.
- [ ] Create five managed tabs. Show a note that local changes replace managed Sheet values and remote edits do not update SQLite.

| Tab | Stable key | Default exported data |
|---|---|---|
| Jobs | job_id | Company, title, location, type, compensation and period, source, verification and status |
| Applications | application_id | Job, campaign, score freshness, stage, applied date and next action |
| Outreach | thread_id | Company, reviewed contact display name, channel, stage, last confirmation and follow-up count |
| Followups | task_id | Thread or application reference, reminder type, due time and state |
| Dashboard | campaign ID + metric | Locally calculated counts and last successful sync time |

### 12.3 · Implement repeatable one-way sync · 65 min

- [ ] Add google/sheets.ts and exports/projection.ts. Start with explicit Sync now. Add POST /integrations/sheets/sync and GET /integrations/sheets/status. Return a queue ID for accepted work.
- [ ] Read a consistent local snapshot, then release SQLite before network work. Validate workbook identity, account, tab headers and stable IDs. Rebuild the ID-to-row map on every sync so row reordering is harmless.
- [ ] Hash canonical projected fields. Insert missing IDs, update changed rows and skip unchanged content. Compare against actual remote values so a manually edited cell is corrected. Write user-controlled cells as RAW values.
- [ ] Remove obsolete managed rows only when ownership and IDs are unambiguous. Delete in descending row order or rebuild a validated managed range. Never clear unrelated tabs or arbitrary user data.
- [ ] Batch operations and honor safe retry limits. On partial failure, reread remote IDs before applying another batch. A newer local edit during sync must remain marked pending.
- [ ] Duplicate IDs, renamed columns, lost access and deleted workbooks must surface actionable errors. Do not silently create a replacement or overwrite an ambiguous range.
- [ ] Show last successful sync, pending changes, inserted/updated/removed counts and reconnect actions. Update the success timestamp only after the full projection is consistent.

### 12.4 · Scoped privacy controls · 50 min

- [ ] Add POST /privacy/delete/preview and POST /privacy/delete. Preview affected entities, dependent tasks, pending work, revisions, cached suggestions, replay receipts and remote references. Return a short-lived token bound to the reviewed scope and current versions.
- [ ] Require explicit confirmation. Reject expired or changed previews. Complete local deletion in one transaction and cancel affected work. Never cascade into unrelated applications or contacts.
- [ ] Preserve the minimum suppression record needed to respect opt-outs. Document its purpose and match behavior. Clear sensitive data from idempotency responses and AI caches where applicable.
- [ ] Keep a minimal pending removal reference for a managed remote row until the next successful sync. If disconnected, display the outstanding remote cleanup. A local deletion cannot erase Gmail drafts, previously downloaded files or historical backups.
- [ ] Test with disposable records only. Include cancellation, stale preview, shared-company relationships, unavailable Sheets and an injected mid-transaction failure.

### 12.5 · Day 12 acceptance · 45 min

- [ ] Export applications and outreach with Google disabled. Confirm the tracker and exports remain usable without credentials.
- [ ] Initialize twice, sync twice, reorder remote rows, edit one record and delete another. Compare stable IDs, field values and counts after restart.
- [ ] Simulate a partially accepted batch, a 429 response, duplicate IDs and a deleted workbook. Verify no duplicate records, unrelated changes or false success timestamp.
- [ ] Confirm that a user-entered formula is inert in both CSV and Sheets. Verify no private message body, credential or filesystem path appears in either destination.

**Suggested commits** `feat: export safe offline CSV files`, `feat: reconcile private Sheets by stable ID` and `feat: preview and confirm scoped deletion`.

## Day 13 — Regression, security and release candidate

### 13.1 · Reproduce the build · 35 min

- [ ] Use a clean working copy and disposable data directory. Confirm the tested Node/npm pair, lockfile, Windows SQLite binary, extension ID and free port. Do not reset personal storage.
- [ ] Run the full verification sequence below. Record command, exit status, elapsed time and artifact paths. Investigate dependency audit findings without automatically applying breaking upgrades.
- [ ] Test migration from a synthetic schema-5 database containing an approved draft, confirmed send, pending task and queued operation. Verify repeated startup, recovery and record counts.

### 13.2 · Automate the failure matrix · 75 min

| Proposed test file | Mandatory cases |
|---|---|
| apps/server/tests/google-auth.test.ts | Callback state, PKCE, expiry, cancellation, refresh failure, missing scopes, account switch and disconnect |
| apps/server/tests/gmail.test.ts | Exact MIME bytes, Unicode, changed PDF, stale approval, duplicate click, worker crash and uncertain response |
| apps/server/tests/sheets.test.ts | Initialization timeout, duplicate IDs, remote reorder, partial batch, stale writes, 429 and lost access |
| apps/server/tests/exports-privacy.test.ts | Formula prefixes, Unicode round trip, secret exclusion, scope preview, rollback and suppression preservation |
| apps/server/tests/recovery.test.ts | Restore supported old and new snapshots, reject tampering, pause work and invalidate approvals |
| tests/integrations.spec.ts | Settings → mocked consent → approved draft → queue state → manual confirmation → Sheet status → disconnect |
| tests/offline-release.spec.ts | Personal setup → match → template → confirmation → reminder → CSV → restart with no providers |

- [ ] Retain all earlier tests. Use fake providers, fixed clocks, synthetic PDF bytes and controlled network failures. Automated browser tests use extension pages and owned fixtures only.
- [x] Add a contract test that fails if Gmail handlers call a send method. Test zero provider calls after a contact opts out or consent is revoked.
- [ ] Exercise provider latency longer than the lease boundary and shutdown during a pending operation. Verify no second worker repeats an uncertain external write.

### 13.3 · Privacy and security review · 50 min

- [ ] Retest loopback binding, exact Host and Origin, bearer rotation, JSON limits and denied CORS preflight. The OAuth callback must remain isolated from normal data routes.
- [ ] Inspect the extension manifest and built bundle for unnecessary permissions, content scripts, remote code, embedded keys and leaked server modules. Verify no LinkedIn access or automatic browser actions.
- [ ] Use recognizable synthetic secret markers. Search logs, provider errors, CSV, Sheets projections, backup manifests, browser storage and API responses for unintended disclosure.
- [ ] Recheck attachment path containment, same-name file replacement, unsafe MIME headers, malicious CSV cells and untrusted text rendering. Verify secrets remain outside SQL backups.
- [ ] Confirm restored databases cannot immediately resume Google work against a different account. Confirm disabled cloud AI produces no Gemini traffic.

### 13.4 · Chrome and Windows regression · 45 min

- [ ] Test pairing from a blank profile, expired pairing, popup quick actions, personal/demo separation, narrow screens, keyboard navigation and long text.
- [ ] Run a complete synthetic workflow across server restart. Check the exact application stage, confirmed interaction count, reminder count and sync status before and after.
- [ ] Test provider outage while saving a contact or editing a draft. Verify the local UI remains usable and unsaved input survives a recoverable error.
- [ ] Capture sanitized screenshots of Today, score breakdown, draft approval, connection status, uncertain operation and recovery. Avoid personal data and credentials.

### 13.5 · Triage and freeze · 35 min

- [ ] Block the affected feature for accidental sends, unauthorized access, secret exposure, duplicate creation, stale approval bypass, data loss or failed recovery. Fix the cause and add a regression test.
- [ ] Re-run failed cases and the full suite. Record unresolved lower-impact issues with reproduction steps, impact and workaround. Keep mock and live results separate.
- [ ] Prepare a candidate build from the verified sources. Record the version, lockfile digest and build checksum. Exclude local settings, tokens, databases, backups and test profiles from any package.

## Day 14 — Windows acceptance and personal pilot

### 14.1 · Fresh onboarding and documentation · 40 min

- [ ] Follow the README from a clean Windows test profile. Install dependencies, build, load the unpacked extension, pair, create a campaign and recover after restarting Chrome and the server.
- [x] Update README.md, docs/setup.md, docs/api.md, docs/recovery.md and docs/acceptance.md. Add docs/google-setup.md and docs/pilot.md. Include disable, disconnect, re-pair, uncertain outcome and restore instructions.
- [ ] Restore a fresh encrypted snapshot into a separate folder. Verify linked records, paused integrations and invalidated approvals. Keep the original untouched.

### 14.2 · Controlled live checks · 50 min

Only run a live check after the account owner chooses the feature, reviews the data and completes consent. Record unavailable prerequisites as blocked or untested.

- [ ] Gmail — use one controlled address and synthetic content. Inspect the approved local preview, create one draft and check the recipient, Unicode body and attachment in Gmail Drafts. Leave it unsent. Do not mark a fake send in personal data.
- [ ] Sheets — initialize one private workbook with synthetic rows. Verify sharing settings, repeat sync, change one field, remove one managed test record and compare the five tabs. Disconnect and verify local CSV export still works.
- [ ] AI — if already configured, verify a local model response and a separately consented Gemini preview with sanitized input. Otherwise keep the tested template workflow and mark live adapters unverified.
- [ ] Excel — open the exported fixture if installed. Inspect Unicode, currency, dates and inert formula strings. Keep parser-based and manual checks separate.

### 14.3 · Start the Mobile pilot · 50 min

- [ ] Keep the personal database separate from test and demo fixtures. Review actual profile evidence, graduation details, availability and compensation preferences. Leave uncertain facts unverified.
- [ ] Use Mobile as the first campaign. Aim for ten relevant verified openings and up to ten appropriate professional contacts from permitted sources. Record a smaller verified set if time runs out. Never fill the target with invented records.
- [ ] Review eligibility, score breakdown and missing facts. Prepare a small number of relevant drafts for personal review. The user decides whether to send each message outside HirePilot.
- [ ] Record the starting date, cohort IDs, baseline counts, time to first useful draft and any false-positive matches. Schedule the evaluation in the pilot log for seven and fourteen days after kickoff.

### 14.4 · Make the release decision · 40 min

- [ ] Transfer every blueprint §15 acceptance item into docs/acceptance.md. For each, record expected behavior, actual observation, test environment, evidence, date and status. Use passed, failed, blocked or untested.
- [ ] Distinguish the local tracker release from full P0. Local readiness requires verified offline tracking, manual outreach, safe CSV and successful backup restore. Full P0 additionally requires the applicable live Google checks and complete blueprint acceptance evidence.
- [ ] If an optional connection is unverified, leave it disabled and label it clearly. If a critical local gate fails, hold the candidate. Never announce a live integration as verified solely from mock results.
- [ ] Record the tested build, known issues, recovery location and next review date. Keep the deliverable local. Publication, distribution and messaging are separate decisions.

## Verification commands

Run from the project root in PowerShell. Stop on a failed command, fix it and rerun. Stop the development listener before the Chrome suite. A new machine may need the Playwright browser installation described in [setup](./docs/setup.md).

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
npm.cmd audit
```

For the manual recovery drill, use demo mode only and replace SNAPSHOT.hp with the printed filename.

```powershell
npm.cmd run db:backup -- --demo
npm.cmd run db:restore -- SNAPSHOT.hp --demo
```

## Pilot evaluation after Day 14

| When | Review | How to interpret it |
|---|---|---|
| Daily | Verified openings, shortlist, replies, overdue reminders and sync failures | Record actual events only. Copying and Gmail draft creation never count as sends |
| Pilot day 7 | Acceptance rate, reply rate, median drafting time, prevented duplicates and ranking mistakes | Use the same cohort and display pending outcomes. Show unavailable for a zero denominator |
| Pilot day 14 | Interviews, offers, negative replies, correction frequency and unresolved technical issues | Review fit and quality before expanding the campaign. Separate real outcomes from synthetic tests |

Acceptance rate uses confirmed accepted invitations divided by confirmed invitations sent in the cohort. Exclude pre-existing connections. Reply rate uses distinct replied threads divided by distinct initially messaged threads. Follow-ups never inflate the denominator.

## If time slips

1. Keep approval checks, duplicate prevention, rollback, privacy and recovery intact. Defer dashboard polish first.
2. If OAuth setup is blocked, finish CSV, the mock adapters and failure tests. Keep live checks open and do not request broader scopes as a shortcut.
3. If a live write is uncertain, hold that operation for manual review. Continue unaffected local work.
4. After the pilot, prioritize permitted career feeds, reviewed résumé variants and optional reply reconciliation according to recorded friction. Keep additional read permissions outside P0.
