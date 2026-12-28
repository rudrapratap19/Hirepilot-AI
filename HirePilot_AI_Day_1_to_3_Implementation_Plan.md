# HirePilot AI | Days 1–3 implementation plan

[Phase roadmap](./HirePilot_AI_Phase_Wise_Plan.md) · [Blueprint §§3–7, 10, 15](./HirePilot_AI_Development_Blueprint.md)

**Goal by Day 3** From the unpacked Chrome extension, pair with a local server, save a company and opening, review a contact import, record an application and recover it after restart. Use synthetic data throughout. This document describes planned work. All checks start open.

| Day | Time budget | Deliverable | Required before moving on |
|---|---:|---|---|
| 1 | 4 h | Extension ↔ local API | Paired private request succeeds and unauthorized requests fail |
| 2 | 4 h | SQLite and shared data contracts | Clean migration, replay, rollback and restart tests pass |
| 3 | 5 h | Capture and import workflow | One complete saved-to-applied workflow survives restart |

These are focused development estimates for one person. Day 3 is the tightest. Keep the forms simple and allow extra time for native SQLite installation or CSV edge cases. Keep the first three days entirely local. No cloud keys, billing setup, Google login, AI model or live outreach are needed.

## Day 1 — Build the local connection

### 1.1 · Check the Windows environment · 20 min

- [ ] Work directly in the existing project root. Preserve the planning files. Check hidden files and Git status before initializing anything.
- [ ] Check for a supported Node LTS, npm, Git and installed Chrome. Record working versions in docs/setup.md. Check whether port 4317 is occupied. If busy, identify the process and resolve the conflict without killing unrelated processes.
- [ ] Initialize Git only if the directory has no existing repository. Ignore node_modules, dist, coverage, local environment files, data directories, SQLite sidecars, logs, tokens and backups. Keep .env.example tracked.

PowerShell preflight, run from the project root

```powershell
Get-Location
Get-ChildItem -Force
git --version
git rev-parse --show-toplevel
node --version
npm --version
Get-NetTCPConnection -LocalPort 4317 -State Listen -ErrorAction SilentlyContinue
```

### 1.2 · Establish the workspace and build order · 45 min

- [ ] Create a private root package with npm workspaces apps/* and packages/*. Create all three workspace manifests and tsconfigs before using npm -w. Choose one module format consistently.
- [ ] Set strict TypeScript defaults. Build packages/shared before either app. Export compiled JavaScript and declarations from shared. Check runtime imports after a clean build.
- [ ] Assign dependencies by owner. Commit the lockfile with the manifests. Add scripts only when they have a working implementation.

| Owner | Dependencies and responsibility |
|---|---|
| Root | TypeScript, tsx, ESLint with TS support, Prettier, Vitest, Node types. Coordinate build, typecheck, lint, test, dev:server and dev:extension |
| packages/shared | Zod, exported request/response schemas, enums and inferred types |
| apps/server | Express, Helmet, dotenv, Pino, Zod, Supertest and relevant types. Install better-sqlite3 and its types early to catch native installation issues |
| apps/extension | Vite, Chrome types, vanilla TS. Bundle popup and dashboard HTML entry points and copy manifest into dist |

**Checkpoint** Build shared, import one health response schema from both apps and run a native SQLite in-memory open/close smoke test. If the native module fails, check Node ABI and compatible prebuilt packages before spending Day 2 on migrations.

### 1.3 · Boot a restricted API · 55 min

- [ ] In apps/server/src/config.ts validate HOST=127.0.0.1, PORT=4317, DATA_DIR, EXTENSION_ORIGIN and TIMEZONE=Asia/Kolkata. Resolve relative data paths against a fixed project root. Default to template mode with AI cloud, Gmail and Sheets disabled.
- [ ] Separate app.ts, which constructs Express for tests, from index.ts, which starts the listener. Expose GET /health with readiness only. Day 2 will add migration readiness.
- [ ] Apply request IDs, redacted logging, exact Host validation, exact extension Origin validation and preflight handling. Allow only required methods and headers including Authorization, Content-Type and Idempotency-Key. Reject disallowed origins before processing writes.
- [ ] Require bearer authentication on /api/v1 data routes. Follow it with bounded JSON parsing, strict schemas and centralized error handling. Use a proposed 64 KiB standard JSON cap and a separate Day 3 CSV limit.
- [ ] Add a proposed GET /api/v1/session returning only paired=true for the Settings connection test. Until the extension ID is configured, keep private routes closed. Never accept a wildcard origin to bootstrap pairing.

### 1.4 · Load Chrome and pair · 75 min

1. [ ] Build the MV3 popup, dashboard Settings page, api/client.ts and storage.ts. Use storage and loopback access only. Restrict extension connections to the API port via CSP. Bundle all scripts locally.
2. [ ] Load apps/extension/dist via chrome://extensions in Developer mode. Copy the installed ID into EXTENSION_ORIGIN as chrome-extension://<installed-id>. Restart the server.
3. [ ] Implement npm run pair as a local CLI that generates a random token, stores the server credential securely and displays the pairing value once. Keep it out of URLs, ordinary logs and source control. Document rotation.
4. [ ] Paste the token in Settings, call the private session endpoint and retain the token in chrome.storage.session for this initial build. This choice requires pairing again after restarting Chrome. Server restarts should preserve the server credential.
5. [ ] Show separate states for server offline, reachable but unpaired, paired and rejected credentials. Provide retry and clear-pairing actions. A healthy server alone cannot establish pairing.

### 1.5 · Day 1 acceptance · 45 min

| Check | Expected result |
|---|---|
| Start server, open popup, pair | Health returns readiness only. Private session returns 200 |
| Correct origin, missing or invalid token | 401, no private data |
| Wrong Host or missing/foreign Origin on private route | 403 even with a valid token |
| Allowed OPTIONS preflight | Approved origin and headers returned without requiring a bearer on OPTIONS |
| Rotate token, try old token, then pair again | Old token fails, new token succeeds |
| Stop server and reopen popup | Offline state and retry action, no false paired status |

- [ ] Run Supertest checks and one manual Chrome pass. Record commands and sanitized evidence in docs/acceptance.md. Confirm the extension bundle contains no credentials or third-party site access.

**Suggested commit** `feat: bootstrap workspaces and pair Chrome with the local API`

## Day 2 — Make local data durable

### 2.1 · Separate data environments · 30 min

- [ ] In apps/server/src/db/connection.ts create a single connection factory. Use a user-only persistent folder for normal runs, a dedicated demo folder for synthetic data and a unique temporary directory per integration test.
- [ ] Resolve and compare paths before seeding. Require an explicit demo mode and dedicated demo path. Reject any overlap with the personal data folder. Avoid automatic destructive resets.
- [ ] On each connection enable foreign keys and a 5000 ms busy timeout. Set WAL outside migration transactions on disk. Verify effective settings and close connections on shutdown.

### 2.2 · Implement migration 001 · 65 min

- [ ] Use blueprint §5 as the baseline for apps/server/migrations/001_initial.sql. In db/migrate.ts bootstrap schema_migrations, sort numbered files and reject duplicate versions. Execute each pending migration and its version insert in one transaction.
- [ ] On failure roll back the failed migration and keep private routes unavailable. Include migration files in production build paths. Implement npm run db:migrate and reuse the runner at startup.
- [ ] Review the following groups against the schema before building repositories. Implement only the services needed through Day 3.

| Tables | Invariant to verify |
|---|---|
| profiles, claims, campaigns | Single self profile, claims reference it, campaign names unique |
| companies, jobs, contacts | Unique canonical company domain, job source URL, known contact URL and normalized email. Multiple missing values allowed |
| applications, matches | One application per job, valid campaign reference, versioned status and scores in range |
| threads, drafts, events | Channel and revision fields retained. Unique event keys prevent repeated actions |
| tasks, queue, settings, remote_refs, idempotency | Task identity, worker recovery fields, valid JSON, remote mapping and request replay supported |

**Design checkpoint** Map every required Day 3 input to a column. Use events.entity_type='application' and events.entity_id equal to the application ID for status history. If the baseline cannot represent a required link, document and add a numbered migration before writing the service. Record later approval and queue gaps for their owning phases.

### 2.3 · Build shared validators and repositories · 65 min

- [ ] In packages/shared/src create enums.ts, schemas.ts, normalization.ts and types.ts. Separate create, partial update and response schemas. Reject unknown fields and empty patches. Never accept client-controlled IDs, timestamps or normalized keys on creation.
- [ ] Generate UUIDs and UTC ISO timestamps on the server. Convert decimal INR strings to integer paise without floating-point rounding. Keep currency and period independent. Reject negative or reversed ranges. Missing pay stays null.
- [ ] Implement company, job, contact and application repositories with prepared statements. Add a campaign lookup for the demo. Allowlist filters and sorting. Return stable cursor pages using a unique ID tie-breaker, default 25 and maximum 100.
- [ ] Implement db/transactions.ts and a mutation helper. Hash method, path and canonical validated payload for each Idempotency-Key. Save mutation and response atomically. Replay identical POSTs, return 409 for key reuse with different input. Roll back failed writes.
- [ ] For application changes use an atomic update guarded by expectedVersion. Increment version once and persist the history event in the same transaction. Distinguish missing records from stale versions.

### 2.4 · Create repeatable fixtures · 35 min

- [ ] Implement scripts/seed-demo.ts and npm run seed:demo. Seed one demo Mobile campaign, four fictional companies, 20 distinct jobs and 20 synthetic contacts. Use reserved example domains. Keep the campaign editor for Day 4.
- [ ] Include open, closed and unverified roles, monthly and annual pay, missing pay and two same-title jobs with different IDs. Leave at least one job without an application for the Day 3 demo.
- [ ] Keep duplicate candidates and malformed inputs in separate test fixtures. Re-running the seed must preserve counts and avoid overwriting manual changes.

### 2.5 · Day 2 acceptance · 45 min

- [ ] Migrate an empty on-disk DB twice. Verify each migration version appears once. Inject a failing test migration and verify neither partial schema changes nor a version row survive.
- [ ] Reject an orphan job, duplicate canonical URL, invalid pay range and duplicate job application. Allow two unrelated contacts with missing email.
- [ ] Replay a POST twice and verify one row. Change its payload under the same key and expect 409. Simulate failure between the business write and response persistence and confirm rollback.
- [ ] Close and reopen the file, compare fixture counts and follow one job → company reference. Check seed refusal using a temporary stand-in for the personal folder.

**Suggested commit** `feat: add SQLite migrations, data contracts and isolated demo fixtures`

## Day 3 — Capture jobs, contacts and applications

**Build order** For each resource, connect the shared validator → service → repository → route → minimal dashboard form → integration test. Reuse Day 1's authenticated client. Use the demo database and campaign throughout.

### 3.1 · Companies and job entry · 65 min

- [ ] Add routes/companies.ts, routes/jobs.ts and services/dedup.service.ts. Implement the resource routes below under /api/v1. Use 201 for creation, 200 for reads/edits, 400 for invalid fields, 404 for missing records and 409 for duplicates or conflicts.
- [ ] Normalize whitespace and Unicode NFC. Lowercase confirmed domains. For possible name matches, show candidate companies before creating another. Preserve the user's display name.
- [ ] Require company, title, source URL, source kind and employment type. Accept optional description, location, work mode, pay range, posted date and verification details. New jobs start unverified. Provide a deliberate action to mark open, closed or expired.
- [ ] Parse HTTP(S) URLs, reject embedded credentials, remove known tracking parameters and preserve functional query parameters. Store canonical source URLs. Never fetch submitted URLs.
- [ ] Add a company selector with inline creation and a job form in views/jobs.ts. Show field errors without losing entered data. Display an existing record link on duplicate detection.

| Route | Expected behavior |
|---|---|
| GET /companies, POST /companies, PATCH /companies/:id | Search, create and edit company details |
| GET /jobs, POST /jobs | Filter by company, status or employment type and create a job |
| GET /jobs/:id, PATCH /jobs/:id | Inspect, edit and verify a saved opening |
| GET /contacts, POST /contacts, PATCH /contacts/:id | Search, add, correct or suppress contacts |
| POST /contacts/import/preview, POST /contacts/import/commit | Validate and review first, then insert selected rows |
| GET /applications, POST /applications | List and create one saved application per job |
| PATCH /applications/:id/status | Validate transition and expectedVersion, record the change |

**Test pair** Save https://careers.example.org/jobs?id=41&utm_source=board and retry with just id=41. Expect one job. Save id=42 with the same title and expect a second job.

### 3.2 · Contacts and duplicate review · 50 min

- [ ] Add routes/contacts.ts and views/contacts.ts. Capture name, optional company, professional role, email, manually supplied profile URL, source and evidence note. Keep email verification and opt-out explicit.
- [ ] Trim email and lowercase the domain. Preserve provider aliases. Accept known LinkedIn profile paths only for the profile field. Strip query strings and fragments. Keep normalization identical for manual entry, edits and CSV.
- [ ] Exact email or profile matches should open the existing record. If email and profile point to different contacts, block the write for manual resolution. Name + company alone produces a warning that the user may review.
- [ ] On email change clear prior verification. Preserve suppression during edits and imports. Render external values using textContent and include a safe empty state.

### 3.3 · Contact CSV review and commit · 85 min

**Proposed initial limits** UTF-8 CSV, 1 MiB file, 500 data rows and a 10-minute preview lifetime. Keep these configurable. Use a dedicated bounded text/csv parser on preview only. Keep commit and other writes JSON-only. Use a real CSV parser such as csv-parse for quoting and multiline fields.

1. [ ] Parse headers and UTF-8 BOM. Require name. Reject unsupported headers clearly. Map company_domain to an existing company when supplied. Return unresolved companies for correction.
2. [ ] Run shared field validation, then compare identities against the DB and earlier file rows. Return row number, status, reason and selectable flag. Preview makes zero contact writes.
3. [ ] Keep reviewed canonical rows server-side in a bounded, short-lived preview cache. Bind the opaque token to the pairing session and file digest. On restart or expiry request a fresh preview. Keep raw CSV out of logs.
4. [ ] Display valid, duplicate, invalid and needs-review groups in views/contacts.ts. Select valid rows only. Submit the preview token and unique selected row numbers with a fresh Idempotency-Key.
5. [ ] Check saved idempotency results before consuming the token on retry. Revalidate identities inside the write transaction. If a selected row now conflicts, roll back the whole selection, return 409 and request another preview. Save row provenance and return inserted/skipped counts.
6. [ ] Invalidate the token after success. Verify that a lost response followed by the same request returns the previous result without a second insert.

Use this sample after creating a company with domain example.org. Reserve the sample emails outside the seed dataset.

```csv
name,company_domain,role,email
Asha Demo,example.org,"Recruiter, Mobile",asha@example.org
Asha Demo,example.org,Recruiter,asha@EXAMPLE.ORG
Ravi Demo,example.org,Engineer,invalid-email
Neha Demo,example.org,Engineer,neha@example.org
```

**Expected** Rows 1 and 4 are selectable, row 2 duplicates row 1 and row 3 fails validation. Commit both valid rows to add two contacts. Preview the file again and confirm zero new selectable rows.

### 3.4 · Application tracking · 55 min

- [ ] Add routes/applications.ts and an application section in the job detail view. Use the seeded Mobile campaign in demo mode. For a real empty campaign list show a setup-required state. Keep the campaign foreign key mandatory.
- [ ] POST with jobId and campaignId creates saved at version 1. Show current stage and allowed next actions. Use a single transition map for service validation and available UI choices.
- [ ] Implement saved → shortlisted → applied → screening → interview → offer. Allow rejected, withdrawn and closed from appropriate nonterminal stages. For the initial tests allow withdrawal after applying and closure from saved. Reject transitions out of terminal states through normal status updates.
- [ ] Require explicit confirmation for applied. Record actual appliedAt when provided or use confirmation time for a current application. Preserve it on later transitions. Store old and new status in the application event.
- [ ] On 409 show the latest record and require review before resubmission. Creating a contact or importing a CSV must leave application status unchanged.

**Concurrency test** Open two views at version 1. Shortlist from the first, then close from the second using version 1. Expect 409, one successful transition event and version 2. Refresh and mark applied using version 2. Expect version 3.

### 3.5 · End-to-end demo and handoff · 45 min

- [ ] Run typecheck, lint, unit and integration tests, then build. Reload the unpacked extension against the demo database. Confirm the popup can open the simple dashboard.
- [ ] Create Example Labs with domain example.org, save a Flutter internship at ₹25,000/month and verify storage as 2,500,000 paise, INR, month. Try the tracking URL collision and a distinct job ID.
- [ ] Run the four-row preview and commit test. Search for Asha, edit the role and confirm persistence. Test an expired preview and a conflicting contact inserted between preview and commit.
- [ ] Save an application, shortlist it and mark applied. Restart the server, reopen the job and verify the same company, contacts, stage, applied time and event history.
- [ ] Record actual results in docs/acceptance.md. Update docs/api.md with routes, payload examples, pagination, import limits and errors. Add Windows setup and demo isolation instructions to docs/setup.md.

**Suggested commits** `feat: capture companies, openings and contacts` → `feat: review and commit contact imports` → `feat: track versioned application stages`

## Repeatable verification sequence

These commands become available as the planned scripts are implemented. Use the dedicated demo configuration from Day 2 before migration and seeding. Never point the seed command at personal data.

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run db:migrate
npm run seed:demo
npm run dev:server
```

In a second PowerShell terminal run `npm run dev:extension` for watch builds. Use `npm run pair` during initial setup or token rotation. Reload the unpacked extension after manifest changes.

| If time slips | Keep as a release condition | Defer |
|---|---|---|
| Day 1 | Restricted API, working pairing and actual Chrome check | Icons and styling |
| Day 2 | Transactional migrations, seed isolation and restart test | Extra fixture variety |
| Day 3 | Duplicate checks, atomic import, version conflicts and persisted application | Advanced filtering and dashboard polish |

**Day 4 handoff** Start profile and campaign editing once the demo works from a clean install. Replace the demo campaign dependency in the UI with real campaign selection. Matching, AI, outreach, reminders, Google integrations and the full dashboard remain in their later phases.
