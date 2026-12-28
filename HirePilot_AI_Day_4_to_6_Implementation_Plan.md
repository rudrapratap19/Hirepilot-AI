# HirePilot AI | Days 4–6 implementation plan

[Phase roadmap](./HirePilot_AI_Phase_Wise_Plan.md) · [Blueprint §§5–8, 15–17](./HirePilot_AI_Development_Blueprint.md) · [Days 1–3](./HirePilot_AI_Day_1_to_3_Implementation_Plan.md) · [Existing API](./docs/api.md)

**Target demo** Start with a fresh personal-mode database containing synthetic test data. Create a profile, verify a Flutter claim, configure Mobile, score two jobs, investigate an uncertain match and shortlist the stronger one. Restart the server and reopen the same application. Change the claim and confirm the previous recommendation disappears until recalculated.

| Day | Focus | Working estimate | Exit condition |
|---|---|---:|---|
| 4 | Profile, evidence and campaigns | 180 min | A personal-mode application can be saved without demo data |
| 5 | Eligibility and scoring | 240 min | A repeatable score explains its evidence, gaps and freshness |
| 6 | Today, job filters and popup | 240 min | A user can act on a match and recover the workflow after restart |

The roadmap budgets **11 focused hours**. Treat this as an optimistic estimate for a thin first version. Reserve another 3–5 hours if migration compatibility, browser testing or requirement editing takes longer. The checkboxes below are planned work. Proposed defaults are called out explicitly.

All three days run locally with the existing stack. Keep AI calls, Google access, draft generation, sending, reminders and external page fetching disabled. Use isolated synthetic fixtures for every automated test.

## Before coding | Existing code that changes the plan

| Current behavior | Implementation consequence |
|---|---|
| [Migration 001](./apps/server/migrations/001_initial.sql) already defines profiles, claims, campaigns and matches | Add migration 002 for missing fields. Preserve IDs and application links. Never edit an applied migration |
| [Database helper](./apps/server/src/db.ts) inserts created_at and a random ID | Write dedicated statements for these records. The profile ID must be self. Claims and campaigns have no created_at. Matches have no updated_at |
| [API](./apps/server/src/app.ts) permits GET, POST, PATCH and OPTIONS, with JSON checks for POST and PATCH | Add PUT to both preflight and write validation. Keep exact Host, Origin and bearer protections |
| Existing POST helper hashes the route template and body | Include the concrete job ID in the request identity before adding the match endpoint. Different jobs must never replay one another’s scores |
| Demo seed creates Mobile with empty config. GET /campaigns returns active IDs and names | Preserve existing selection behavior. Supply defaults for the legacy record and let Settings retrieve inactive campaigns |
| [Dashboard](./apps/extension/src/dashboard.ts) loads every page into memory and selects jobs by ID | Retain the editor and application history. Introduce a paged query for Jobs and a dedicated Today response |
| [Migration tests](./apps/server/tests/api.test.ts) assume one migration and reserve version 002 for a failure test | Update expected versions and choose an unused version for the rollback fixture. A skipped migration must never count as a passing rollback test |

## Day 4 — Personal profile, verified claims and campaigns

**Dependency** Day 3 pairing, application CRUD, migration runner and demo seed. **Sequence** Data contracts → persistence → API → forms → personal-mode test.

### 4.1 · Baseline and contracts · 25 min

- [ ] Run the baseline checks at the end of this document. Record the existing 12 Vitest tests and browser workflow. Stop any local server before running Playwright on port 4317.
- [ ] Add packages/shared/src/profile.ts and campaigns.ts. Export strict Zod schemas and inferred types through packages/shared/src/index.ts. Keep SQL field names behind server-side mappings.
- [ ] Define an editable profile with display name, degree, institution, graduation month/year, location, relocation, work preferences, internship availability, full-time start date, compensation preferences and portfolio links. Unknown dates and experience stay null. Do not treat a missing value as zero.
- [ ] Keep personal details out of committed fixtures. Mark CGPA and full-time availability unconfirmed until reviewed. Store professional experience and education assertions with evidence before using them for hard eligibility decisions.
- [ ] Define claim text, evidence reference, tags, type and verified flag. Types should distinguish skills, projects, employment and education. Require a nonempty reference for verification. Evidence references are inert text or validated links. Do not read local files or retrieve URLs.
- [ ] Define campaign name, role keywords, aliases, preferred skills, allowed employment types, compensation overrides, active state and six weights. Validate unique canonical aliases and nonnegative integer weights totaling 100.

### 4.2 · Upgrade SQLite without losing records · 30 min

Proposed file → apps/server/migrations/002_profile_matching.sql

| Change | Purpose |
|---|---|
| campaigns.version, integer default 1 | Reject stale edits and track ranking changes |
| claims.kind, default general | Separate evidence categories. Existing claims stay readable |
| jobs.requirements_json, valid JSON default empty object | Store reviewed job requirements independently of raw description text |
| matches.stale_at, nullable UTC timestamp | Preserve past explanations and exclude superseded results from current views |
| Indexes on claims(profile_id, verified), matches(job_id, campaign_id, created_at), matches(campaign_id, stale_at, score) | Support verified evidence and campaign ranking queries |

- [ ] Keep profiles.version as the shared revision for the profile and all its claims. Use a transaction for each mutation. A successful edit increments exactly once. A rejected edit changes nothing.
- [ ] Use a separate repository for profile, claim and campaign writes. Parse JSON through the shared schema on read. Report malformed stored data without logging private content.
- [ ] For a legacy Mobile row with empty config, resolve the Mobile preset on read and persist it on the next explicit save. Preserve the original ID. Never overwrite a customized campaign on startup.
- [ ] Test an empty database, a copy of a synthetic Day 3 database with an existing application, repeated migrations and a deliberately failing migration. Confirm the application still references the original campaign.

### 4.3 · Versioned API and verification rules · 45 min

Proposed files → apps/server/src/profile.ts, campaigns.ts and route wiring in app.ts. All paths below are relative to /api/v1.

| Method and route | Input and expected behavior |
|---|---|
| GET /profile | If absent, return profile null, version 0 and empty claims. A read creates no data |
| PUT /profile | Accept profile and expectedVersion. Insert self on version 0, otherwise compare-and-update. Return current version |
| POST /profile/claims | Accept expectedVersion, claimText, evidenceRef, tags, kind and verified. Return claim ID and new profile version |
| PATCH /profile/claims/:id | Edit or revoke verification. Require expectedVersion. A material text, tag, kind or reference change clears verification |
| GET /campaigns | Keep active-only default. Allow includeInactive=true for management and include config and version |
| POST /campaigns | Create from a reviewed preset or custom values. Reject normalized duplicate names |
| PATCH /campaigns/:id | Update config or active state with expectedVersion. Preserve existing applications |

- [ ] Add PUT to the API preflight response and JSON-only middleware. Verify the extension client passes PUT explicitly. Apply existing bearer, origin and payload limits to all routes.
- [ ] Reuse Idempotency-Key handling on POST. Verify replaying a claim creation does not increment version twice. A stale version returns 409 with a refresh action. Unknown IDs return 404.
- [ ] Mark affected matches stale in the same transaction. Profile or claim edits affect every campaign. A campaign edit affects only that campaign. Do not rewrite application stages.
- [ ] Reject an inactive campaign when creating a new application, including direct API calls. Keep existing applications and their history readable after deactivation.
- [ ] Provide a single server function to retrieve verified claims for scoring and future drafting. Never trust a client-supplied list of verified IDs.

### 4.4 · Profile and campaign screens · 50 min

- [ ] Extract the existing DOM helpers into apps/extension/src/ui.ts and add views/profile.ts and views/campaigns.ts. Preserve Settings pairing, clear-pairing and retry. Make profile settings accessible only after pairing.
- [ ] On first use show a blank profile, save it, then enable claim entry. Show claim text, evidence, tags and a visible Verified or Needs review label. Editing a verified claim must explain why it needs review again.
- [ ] Add a campaign setup action offering the three presets below. Personal mode creates records only on confirmation. If Mobile exists, open it for review instead of duplicating it.
- [ ] Default to Mobile when active. Allow switching campaigns. Keep the selection separate for personal and demo mode, and clear it if the campaign becomes inactive.
- [ ] Replace the current empty-campaign message in the job editor with a link to campaign setup. Return to the selected job after setup. On a 409 keep unsaved input visible and offer to reload the current revision.

| Preset | Initial vocabulary | Evidence boundary |
|---|---|---|
| Mobile | Flutter, Dart, Android SDK, Firebase, BLoC, Riverpod | Flutter work alone cannot establish native Android experience |
| SDE | Node.js, Express, PostgreSQL, REST, testing, DSA | Project work cannot establish years of paid employment |
| Applied AI | Retrieval, reranking, evaluation, PyTorch, agents | A prototype cannot establish production ML deployment |

Use ₹20,000/month for internships and ₹8,00,000/year for full-time as editable initial preferences. Store 2,000,000 and 80,000,000 paise respectively. Keep period and currency explicit. Missing pay is allowed. A campaign override wins over the profile preference.

### 4.5 · Day 4 acceptance · 30 min

- [ ] In a temporary personal-mode DB save profile v1, add a verified Flutter claim at v2, edit its evidence at v3 and check that it drops out of the verified query. Reverify explicitly at v4.
- [ ] Open two profile editors at the same version. Save one, then save the other. Confirm 409, no lost edits and one version increment. Repeat for a campaign.
- [ ] Create all three presets, deactivate one and confirm the job selector lists only active campaigns. Save an application with Mobile. Deactivate Mobile and confirm historical details remain accessible.
- [ ] Rerun the original demo workflow and verify that profile PUT works from the unpacked extension. Update docs/api.md with request examples and conflict handling.

**Exit demo** A fresh personal-mode installation can create its first application without a demo seed. Day 5 can retrieve verified evidence and a validated campaign configuration.

**Suggested commit** `feat: add versioned profile, claim verification and campaign management`

## Day 5 — Explainable matching

**Dependency** Day 4 profile and campaign contracts. **Sequence** Reviewed requirements → eligibility → component scores → persistence → job detail → fixtures.

### 5.1 · Capture requirements and prepare inputs · 40 min

- [ ] Add packages/shared/src/matching.ts with a strict requirements schema and response types. Extend the existing job create/edit schema and records.ts mapping to encode and decode requirements_json.
- [ ] Add optional fields in the job editor for required skills, preferred skills, permitted graduation years, minimum professional months, mandatory seniority, work authorization, India remote eligibility, domain tags and an evidence note. Distinguish unknown from explicitly unrestricted.
- [ ] Allow keyword suggestions from the pasted title and JD using the selected campaign dictionary. Keep suggestions reviewable. Never infer a hard exclusion from an ambiguous phrase or an omitted field.
- [ ] Normalize Unicode and case, prefer longest token matches and deduplicate aliases. Test Node.js versus Node, Java versus JavaScript, C++ punctuation and Firebase Auth versus Firestore. A skill listed twice counts once at the higher weight.
- [ ] Keep campaign preferences distinct from employer requirements. When the JD changes, mark prior reviewed requirements for recheck so old exclusions do not silently carry forward.

### 5.2 · Apply eligibility before ranking · 35 min

Create a pure function in apps/server/src/matching/eligibility.ts. Inputs are plain typed data with a supplied evaluation date. Return status, reason codes, source facts, missing facts and next action.

| Condition | Result | User action |
|---|---|---|
| Confirmed graduation exclusion, insufficient mandatory experience, wrong required seniority or explicit authorization restriction | Ineligible | Show exact mismatch and underlying evidence |
| Required eligibility fact missing or remote availability from India unresolved | Uncertain | Show the specific question to verify |
| Known eligibility requirements satisfied | Eligible | Continue to ranking |
| Pay below preference | Preserve eligibility, flag preference miss | Review compensation |
| Closed or expired listing | Suppress from Today regardless of score | Keep accessible in history |

- [ ] Give explicit exclusions priority over uncertainty. Unknown pay reduces confidence without creating an eligibility failure. Missing candidate evidence cannot prove a mandatory mismatch.
- [ ] Keep job status distinct from eligibility. An unverified opening may have a provisional score but goes to verification, never the top actionable list.
- [ ] Preserve the existing non-null score column by storing a numeric component total for audit. Hide ranking bands and exclude the result from recommendations when ineligible.

### 5.3 · Implement and test the six components · 55 min

Proposed file → apps/server/src/matching/score.ts. The blueprint fixes weights and the unknown rule. The component mappings below are proposed v1 defaults to make the implementation testable.

| Component | Weight | Calculation |
|---|---:|---|
| Skills | 35 | Weighted verified coverage of unique requirements. Required skills count 2, preferred skills count 1. No listed requirements means unknown |
| Seniority and graduation | 20 | Average applicable reviewed checks. Match 1, explicit failure 0, unresolved 0.5. Explicitly unrestricted counts as satisfied |
| Project and domain | 15 | Fraction of distinct target domain tags backed by verified project or employment claims |
| Location and work mode | 10 | Confirmed allowed and preferred 1, known preference miss 0, unclear geography 0.5 |
| Compensation | 10 | Comparable range fully meets floor 1, entirely below 0, overlapping or incomparable 0.5 with reason |
| Recency and verification | 10 | Proposed default of 1 for an open role verified in the last 14 calendar days, 0.5 for stale or missing verification and 0 for closed or expired |

- [ ] Normalize components to 0–1. A missing evidence match for a listed skill contributes no verified coverage. Label it as evidence missing. Do not label the candidate unqualified based on that alone. No usable component input gets 0.5 and an unknown flag.
- [ ] Calculate score by summing weight × component and rounding once. Calculate confidence separately as 100 × evidence-backed weight / total weight. For a partially resolved component, count only its known fraction. Return the six individual contributions and their evidence IDs.
- [ ] Never compare a monthly stipend with annual CTC. A foreign currency, ambiguous period or range crossing the preference gets a manual-review reason. Do not use external exchange rates.
- [ ] Apply bands only to eligible results. 80–100 is Strong, 65–79 is Investigate, 0–64 is Defer. Provide matched requirements, missing evidence and one next action. Describe the score as prioritization, never a hiring probability.

**Golden calculation** With component values 0.9, 1, 0.8, 1, 1, 1 the total is 93.5, rounded to **94**. Changing only compensation to unknown gives 88.5, rounded to **89**. If all other components are fully evidenced, confidence falls from 100% to 90%.

### 5.4 · Save results and prevent stale recommendations · 55 min

- [ ] Create apps/server/src/matching/service.ts. Load the job, active campaign, profile and verified claims server-side. Return an actionable setup error when prerequisites are missing.
- [ ] Add POST /jobs/:id/match with campaignId and optional useAi=false. Reject useAi=true for this milestone. Extend the POST helper to expose validated route parameters and hash the actual path. Keep existing creation and CSV behavior intact.
- [ ] Build a stable input hash from scoring version, reviewed job fields, normalized requirements, profile and campaign versions, sorted verified evidence and the applicable recency bucket. Sort sets and object keys. Exclude random IDs generated for the result and current wall-clock timestamps.
- [ ] Store score, status and detail_json using the existing job/campaign/hash uniqueness constraint. Return the same result on an unchanged rerun. In one transaction mark the previous current result stale and reuse or insert the matching hash. Handle reverting to an earlier job description without a duplicate-row error.
- [ ] Invalidate affected results on job changes, including closure, and on Day 4 edits. Check recency again on reads so overnight changes cannot leave an outdated recommendation active. Keep old rows for inspection. A replayed POST must never reactivate a stale result.
- [ ] Add GET /jobs/:id/match?campaignId=… returning current, stale or missing. Do not recompute during GET. Add a Match or Recalculate button and an expandable breakdown to the job editor.

### 5.5 · Day 5 acceptance · 55 min

| Test | Expected outcome |
|---|---|
| Same inputs, reordered tags and duplicate aliases | Same score and hash, one current row |
| 94-point fixture, then undisclosed pay | 94 → 89 with visible uncertainty |
| Explicit wrong batch plus strong skills | Ineligible, no recommendation |
| Unknown graduation restriction or unspecified remote reach | Review required, no hard failure |
| ₹18,000/month internship and ₹8 LPA full-time | Preference miss for the former, threshold met for the latter |
| Same idempotency key for two different job paths | 409, no cross-job replay |
| Claim revoked, campaign edited or job closed | Affected matches disappear from current rankings immediately |
| Revert JD or advance the injected date past freshness threshold | Safe reuse or stale result, no duplicate |
| Scores 64, 65, 79 and 80 | Defer, Investigate, Investigate, Strong |

- [ ] Implement pure-function tests in apps/server/tests/matching.test.ts and API tests in matching-api.test.ts. Use a fixed clock, explicit inputs and exact expected contributions.
- [ ] Run a full integration fixture using a verified skill claim, a saved job, the selected campaign and the actual match endpoint. Confirm no application or outreach event is created by matching.

**Exit demo** A user can explain the ranking, trace it to evidence, edit a source fact and see why recalculation is needed.

**Suggested commit** `feat: score jobs using reviewed requirements and verified evidence`

## Day 6 — Today dashboard and daily workflow

**Dependency** Day 5 match read model and Day 3 application history. **Sequence** Queries → navigation → job detail → popup → end-to-end validation.

### 6.1 · Dashboard queries and paged job list · 45 min

- [ ] Add apps/server/src/dashboard.ts and GET /dashboard?campaignId=… with counts for researched jobs, verified openings, shortlisted and applied applications, fresh matches, jobs awaiting verification and stale matches. Define whether each number is global or campaign-specific in the response and UI.
- [ ] Count distinct jobs and applications. Use the selected campaign’s current match only. Count applied jobs using applied_at when reporting cumulative applications. Label current-stage counts separately.
- [ ] Return the top five eligible, verified-open, fresh matches scoring at least 65 without a recorded outreach event or an applied/terminal application. Exclude suppressed opportunities when relevant. Never infer that a person was contacted from a saved application.
- [ ] Keep unscored, stale, uncertain and unverified jobs discoverable through separate filters. Sort actionable results by score descending, confidence descending, then stable job ID. Jobs are shared across campaigns. Match scores are campaign-specific.
- [ ] Extend GET /jobs with campaignId, location, work_mode, minimum score, eligibility, verification and application stage alongside existing search, employment type and company filters. Add pay-period filtering. Use bound SQL values and an allowlist for sort options.
- [ ] For score-sorted pages use a cursor containing the ordering fields and final ID. Preserve the current ID pagination for existing callers. Test tied scores across page boundaries.

### 6.2 · Navigation and Today · 45 min

Proposed files → apps/extension/src/views/today.ts, dashboard.ts, dashboard.html and style.css.

- [ ] Add Today as the paired landing page. Keep Jobs, Companies, Contacts, Import and Settings accessible. Handle direct links to a particular view or job from the popup.
- [ ] Put the selected campaign and database mode in the header. Provide setup actions for missing profile, missing claims or no active campaign. A blank personal installation must not show demo metrics.
- [ ] Render summary counts, five recommended jobs and a review list. Each row shows title, company, score, confidence, main reason and next action. Clicking opens the correct job and preserves the selected campaign.
- [ ] Show a distinct no-data or no-matches explanation. Do not invent overdue reminders, draft counts, AI activity or sync status. Those features arrive later.

### 6.3 · Jobs, contacts and application history · 60 min

- [ ] Move job-specific UI into views/jobs.ts while retaining existing form validation and duplicate handling. Replace eager all-jobs and all-applications calls with paged filtered reads and on-demand details.
- [ ] Add search, role, employment type, location, pay period, score, eligibility, verification and stage filters. Reset pagination when filters change. Ignore late responses after switching campaign or page.
- [ ] In job detail show the canonical source, verification date, salary including period, selected campaign, score breakdown, confidence, evidence, missing facts, next step and application timeline. Display dates in Asia/Kolkata.
- [ ] A stale result shows Recalculate. An uncertain result shows the unresolved facts. A closed result stays accessible in history. Match actions must not update application status.
- [ ] Keep one application per job even if matched under multiple campaigns. Show its original campaign and version. Preserve manual confirmation for applied, optimistic concurrency and history after restart.
- [ ] Keep contacts searchable with source, verification and opt-out visible. Display recorded interactions only when available. Render external values as text. Do not grant access to LinkedIn pages.

### 6.4 · Popup and failure states · 35 min

- [ ] Update popup.html and src/popup.ts with server status, active mode, Today action count, Quick add job, Quick add contact and Open dashboard. Reuse existing validated editors by opening their create mode.
- [ ] Send only allowlisted view and action values through extension URLs. Never include tokens, contact details or pasted job text. Preserve the requested destination after pairing.
- [ ] Reuse the existing client for authentication. Differentiate unreachable server, rejected pairing, denied origin, validation errors, stale edit and empty data. Hide previous records when changing data mode or clearing pairing.
- [ ] Verify keyboard access, labels, visible focus, narrow dashboard widths, long titles and popup sizing. Ensure offline errors keep unsaved fields available for retry.

### 6.5 · Browser regression and release check · 55 min

- [ ] Update tests/workflow.spec.ts for the new Today landing page. Keep the existing company, job, CSV, application and restart assertions.
- [ ] Add tests/tracker.spec.ts with a temporary personal database. Pair → create profile → verify claim → create Mobile and SDE → quick-add company/job → match → inspect evidence → shortlist → mark applied → restart.
- [ ] Check that switching campaigns never leaks another campaign’s score. Revoke a claim, refresh Today and confirm the affected match leaves the list. Recalculate and inspect the changed explanation.
- [ ] Test empty personal mode, inactive campaign, server offline, 401, 403, stale version, duplicate job, closed job and matching with no verified claims. Ensure no real profile, third-party site or external service is used.
- [ ] Update README.md, docs/setup.md, docs/api.md and docs/acceptance.md with actual outputs, remaining limitations and new screenshots if useful. Remove the current note that personal applications require future campaign management only after that workflow passes.

**Milestone A** A fresh user can go from a blank local database to an explained shortlist and a persisted application through Chrome. The workflow remains useful with cloud services off.

**Suggested commit** `feat: add Today dashboard, job filters and popup quick actions`

## Verification commands

Run from the repository root in PowerShell. Stop the development server before Playwright because it starts its own listener on 4317. Use the existing isolated test database helpers. Never point test fixtures at data/personal.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
```

Run the full sequence before starting and after Day 6. During each day, run focused tests as each feature lands. Record the actual pass/fail result and any blocked checks. Keep the original demo regression alongside the new personal-mode workflow.

## If the estimate slips

| Day | Preserve | Defer first |
|---|---|---|
| 4 | Profile versioning, trusted evidence, campaign CRUD and personal applications | Preset customization polish |
| 5 | Explicit eligibility, deterministic scores, evidence and invalidation | Keyword suggestions and advanced alias editing |
| 6 | Correct Today counts, job detail, core filters, quick add and restart tests | Additional sorting options and layout polish |

## Day 7 handoff

Expose the selected job, campaign, current match, verified evidence IDs and unresolved warnings through the server. Day 7 should reload evidence before producing a template draft. A historical match alone cannot authorize a claim. Keep all manual outreach and approval work in the next phase.
