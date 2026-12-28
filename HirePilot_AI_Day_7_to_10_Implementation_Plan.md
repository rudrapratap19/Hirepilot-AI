# HirePilot AI | Days 7–10 implementation plan

[Phase roadmap](./HirePilot_AI_Phase_Wise_Plan.md) · [Blueprint §§5–13, 15](./HirePilot_AI_Development_Blueprint.md) · [Days 4–6](./HirePilot_AI_Day_4_to_6_Implementation_Plan.md) · [Current API](./docs/api.md)

**Day 10 demo** Choose an eligible opening and a relevant contact. Review prior conversations. Generate an offline draft, edit it, approve one revision and copy it. Confirm a simulated manual send. Restart the server, advance the test clock and see one reminder. Record a reply and watch the reminder disappear. Restore the database into an isolated folder. Finally, repeat drafting with a mock AI provider and with providers unavailable.

## Schedule and dependencies

Follow the phase roadmap’s reordered sequence. Templates make the complete manual workflow usable before any model is installed. All checkboxes are pending implementation.

| Day | Focus | Roadmap budget | Exit condition |
|---|---|---:|---|
| 7 | Threads, templates and editor | 4 h | Two offline variants survive restart with their evidence |
| 8 | Exact approval and manual history | 4 h | Stale copies are blocked and repeated confirmations count once |
| 9 | Tasks, recovery, queue and backups | 5 h | One reminder survives restart and a clean restore passes |
| 10 | Optional AI assistance | 4 h | Valid suggestions enter review. Invalid output falls back safely |

**Estimate** 17 focused hours is the roadmap target. Day 9 and Day 10 have the most uncertainty. Reserve another 5–8 hours for restore testing, Windows credential storage, local model performance and provider compatibility. Track live-provider checks separately from mock tests.

**Scope** Use synthetic records and a temporary database for tests. Keep personal and demo modes separate. No LinkedIn permissions, scraping, page automation, inbox reading, automated sending or bulk actions. Gmail draft creation and Sheets sync belong to Days 11–12. Keep cloud access off by default and avoid a paid dependency for the core workflow.

## Current code and integration decisions

| Existing code | What to change |
|---|---|
| [Migration 001](./apps/server/migrations/001_initial.sql) contains threads, drafts, events, tasks, queue and settings | Extend these tables through numbered migrations. Preserve the existing thread uniqueness rules, event history and task keys |
| [Migration 002](./apps/server/migrations/002_profile_matching.sql) tracks campaign versions and stale matches | Reuse version and freshness checks when assembling draft context. Never trust historical match JSON as current evidence |
| [Profile](./apps/server/src/profile.ts) and [matching](./apps/server/src/matching/service.ts) | Load current verified claims and the selected campaign on the server. Use the existing match read path without silently recalculating |
| [API](./apps/server/src/app.ts) wraps mutating POST handlers in synchronous SQLite transactions and returns 201 | Reuse it for short local writes. Add a separate asynchronous request path for provider calls and 202 responses. Never wait for network or filesystem work inside a write transaction |
| [Records](./apps/server/src/records.ts) handles opt-out, job edits and application changes | Put suppression and closure handling in shared services called by every entry point, including direct contact edits |
| [Dashboard](./apps/server/src/dashboard.ts) already examines thread state and events for top picks | Preserve the existing job ranking logic. Add separate draft and task counts. Keep recipient-level conflict checks independent of job-level filtering |
| [Extension client](./apps/extension/src/client.ts) times out after eight seconds | Keep ordinary calls fast. Poll a request ID for slow AI work and ignore late results after navigating away |
| [CLI](./apps/server/src/cli.ts) opens the normal database before most commands | Dispatch restore verification before opening or migrating a live database. Start background workers only in serve mode |
| [Existing tests](./apps/server/tests/api.test.ts) use explicit migration counts and a failing migration fixture | Calculate the expected versions from real migration files. Generate the rollback fixture at max version + 1 before adding migration 003 |

## Day 7 — Conversations and offline drafts

**Inputs** A saved profile, an active campaign, a contact and optionally a job. Start with a verified Flutter project, a fictional company, an open internship and a verified example.org address.

### 7.1 · Contracts and migration · 35 min

- [ ] Run the baseline commands below. Record the Day 6 reference of 22 Vitest checks and two Chrome workflows. Confirm pending work will use isolated fixtures.
- [ ] Create packages/shared/src/outreach.ts and export strict Zod contracts for thread creation, history, draft kinds, editor updates, warnings and responses. Use the existing channel and status enums from migration 001.
- [ ] Add apps/server/migrations/003_outreach.sql. Proposed fields include draft context fingerprint, approval expiry, attachment reference and digest. Preserve the existing subject, body, evidence_json, provider, prompt_version and revision columns.
- [ ] Add draft_revisions keyed by draft ID and revision. Store the exact text, evidence IDs, context fingerprint, generation source and UTC timestamp. Backfill any existing draft as its current revision without inventing earlier versions. Invalidate legacy approvals that lack the new fields.
- [ ] Index conversation history by contact and updated time, drafts by review state and updated time. Verify migration from both a fresh database and a synthetic Day 6 database with an application.

### 7.2 · Contact history and duplicate prevention · 45 min

Proposed server files → apps/server/src/outreach/threads.ts and policy.ts.

- [ ] Build a history query across both channels and all campaigns for a contact. Return company, opportunity, last confirmed interaction, outstanding draft, thread status and suppression flags.
- [ ] Validate the contact, campaign, job and channel together. Require the user to review a contact/company mismatch. Offer general networking only through an explicitly jobless thread. Never silently detach a closed job.
- [ ] Reuse the existing job + contact + channel thread regardless of campaign. For jobless threads reuse contact + campaign + channel. Return the existing thread ID on a duplicate race.
- [ ] If another channel or job has recent activity, display it before allowing a second approach. Require an explicit review decision tied to the current history version. Block duplicate initial pitches for the same opportunity. Acknowledgement cannot bypass a decline or opt-out.
- [ ] Reject suppressed contacts, inactive campaigns and closed openings at creation and again before later actions. Treat uncertain roles as review-required. Block job-specific recommendations for explicit ineligibility.

### 7.3 · Context builder and templates · 55 min

Proposed files → outreach/context.ts and outreach/templates.ts.

- [ ] Assemble context from server records. Include recipient identity, company, job facts, current match state, selected verified claims, campaign version, profile version and confirmed conversation facts. Keep a stable fingerprint of material fields.
- [ ] Recheck selected claim IDs against the current verified query. Require a fresh eligible match for job-specific personalization. Allow a generic networking draft when the user explicitly chooses networking. Exclude unsupported achievements.
- [ ] Implement four initial variants using existing database kinds. Keep recipient, sender, role and company editable through the source records. Use at most two relevant achievements and one specific question.

| User choice | Stored kind | Preconditions and output |
|---|---|---|
| LinkedIn invitation | connection_note | New LinkedIn thread. Short note, no subject |
| Post-acceptance introduction | intro | Manually confirmed connection. One relevant achievement if available |
| Email about an opening | application | Email thread with one address. Subject and body required for approval |
| Follow-up | followup | Confirmed initial message, no reply or stop condition, count below one |

- [ ] Keep limits configurable and label them as local editorial limits. Never fabricate a referral, acceptance, open vacancy, response or professional experience. Flag placeholders and missing facts for review.
- [ ] Add deterministic fixture tests covering absent name, no verified claims, stale match, Unicode, repeated generation and contact/job mismatch.

### 7.4 · Draft API and extension editor · 70 min

All paths are relative to /api/v1. Keep existing pairing, strict validation and request IDs.

| Route | Behavior |
|---|---|
| GET /threads?contactId=… | Cross-channel history and review conflicts |
| POST /threads | contactId, campaignId, channel, optional jobId and reviewed conflict reference |
| GET /threads/:id | Current version, timeline and allowed actions |
| GET /drafts | Filter by thread, campaign or status with cursor pagination |
| POST /drafts | threadId, kind and selected claim IDs. Create editable revision 1 using the template |
| GET /drafts/:id | Editor data, current warnings, revision and approval availability |
| PATCH /drafts/:id | expectedRevision and changed fields. Append one revision and clear approval atomically |

- [ ] Add views/outreach.ts and views/drafts.ts under apps/extension/src. Link from Jobs and Contacts. Preserve selected campaign, opening and recipient when navigating back.
- [ ] Show conversation history before opening the composer. Display one recipient, company, channel, evidence chips, source references, warnings, editor and word/character counts.
- [ ] Support optional attachment metadata preview through an approved local file reference. Show safe filename, size and content digest. Keep file access server-side. Block arbitrary paths and links outside the configured directory. Defer Gmail MIME assembly.
- [ ] Save changes with an explicit action. Preserve unsaved text on failure. For 409 show latest server text beside the local edit and require review. Disable copy and approval while local edits are unsaved.

### 7.5 · Day 7 acceptance · 35 min

- [ ] Create an invitation and an email for separate synthetic recipients with external network access disabled. Verify deterministic output, valid evidence and persistence after restart.
- [ ] Try the same contact/job twice, then try a cross-channel approach. Confirm duplicate reuse and conflict review. Test opt-out through both the editor and the API.
- [ ] Save version 2 from one tab and submit version 1 from another. Confirm one new revision, a 409 and no lost text. Verify application status and sent counts remain unchanged.

**Suggested commit** `feat: add conversation history and evidence-backed offline drafts`

## Day 8 — Approval, copy and manual events

**Dependency** Saved revisions and shared contact policy. Keep the server authoritative even when the UI has a cached approved state.

### 8.1 · Bind approval to the exact revision · 55 min

- [ ] Create outreach/approval.ts. Rebuild context, verify the current recipient, channel, draft kind, claim IDs, source facts, attachment and thread eligibility. Reject stale context, suppressed recipients, unresolved placeholders, multiple recipients and email subject line breaks.
- [ ] Produce an approval digest over canonical JSON containing draft ID, revision, channel, contact ID, exact recipient address or profile identity, subject, body, attachment digest and context fingerprint. Preserve exact body whitespace.
- [ ] Save approved_at and expires_at in UTC using an injected clock. Default validity is 24 hours. At the exact expiry instant, block the action. A matching digest alone cannot override changed source data.
- [ ] Revalidate immediately before copy and later Gmail creation. Invalidate on manual edit, regeneration, changed recipient, changed attachment bytes, revoked evidence, closed job or suppression. Reapproval requires a fresh preview.
- [ ] Keep terminal sent revisions immutable. When the user reports an external edit, record the observed summary separately from approved local text.

### 8.2 · Copy and audit · 35 min

- [ ] Implement POST /drafts/:id/approve with expectedRevision, and POST /drafts/:id/revoke with expectedRevision and a reason. Return the approval state, hash and expiry.
- [ ] Add a pre-copy validation step that returns only the approved text for the requested revision. Use a user-triggered clipboard action in the extension. Verify browser activation behavior in Chrome.
- [ ] POST /drafts/:id/copy-audit only after clipboard success. Record the approved revision and timestamp. If the clipboard fails, show retry. If the audit fails after copying, retry the audit alone.
- [ ] Copy must leave thread status, application status, follow-up count and sent metrics unchanged. Repeated copy audits may reflect genuine separate clicks. A retried click uses its original idempotency key.

### 8.3 · Manual event state machine · 65 min

Create outreach/events.ts with a pure transition function and a transactional persistence layer. POST /threads/:id/events takes eventType, expectedVersion, observedAt, optional draftId, note and event-specific data. Require an Idempotency-Key.

| Event | Allowed starting point | Atomic outcome |
|---|---|---|
| invitation_sent | New LinkedIn thread | Invited. Schedule acceptance check on Day 9 |
| acceptance_confirmed | Invited or explicitly confirmed existing LinkedIn connection | Accepted. End acceptance check and request message review |
| message_sent | New email or accepted LinkedIn thread | Messaged. Record actual send time and schedule one follow-up |
| followup_sent | Messaged, followup_count = 0 | Increment once, remain messaged and complete the reminder |
| reply_received | Actual observed response | Replied. Cancel outreach reminders |
| declined / opted_out | Active conversation | Stop outreach, suppress as appropriate and cancel affected pending work |
| closed | Active conversation | Closed. Keep history and cancel unnecessary work |
| status_corrected | Valid correction with reason | Append a correction, recompute effective state and reconcile tasks |

- [ ] Reject invitation and acceptance events on email. Never infer acceptance from time, copying or navigation. Require an explicit manual confirmation and content summary for external messages without a local draft.
- [ ] Check expectedVersion and draft ownership. Persist event, updated thread, draft status and task effects in a single transaction. Return the original result for an identical retry. Reject a changed payload or competing version with 409.
- [ ] Keep application status independent. Use the existing application endpoint to mark interview stage. Collect an explicit interview timestamp separately before scheduling preparation.
- [ ] Ensure a contact opt-out applies to every thread for that contact. Preserve the stop decision across edits and imports. An ordinary status correction cannot silently clear suppression.

### 8.4 · Review interface and Today counts · 45 min

- [ ] Show approved revision, time remaining, evidence and attachment preview. Provide Edit, Revoke, Copy and Discard as appropriate. Hide Gmail creation until the integration exists.
- [ ] Present channel-specific manual actions with confirmation text and date/time. Use Asia/Kolkata for display. Preserve the observed time separately from the database insertion time.
- [ ] Add draft review and confirmed interaction counts to Today. Link each count to the matching list. Count confirmed events only. Recheck job-level top picks after corrections.
- [ ] Test UI behavior when a draft is open in two tabs or a contact opts out after approval.

### 8.5 · Day 8 acceptance · 40 min

- [ ] Approve → edit one character → reject old hash → reapprove → copy. Verify no send event. Repeat with a changed attachment, recipient and claim verification.
- [ ] Use a fake clock at 23h59m and 24h. Confirm only the first copy is authorized. Simulate clipboard rejection and audit retry.
- [ ] Confirm invitation → acceptance → initial message → reply. Retry each request. Verify one event per confirmation, valid versions and unchanged application history.
- [ ] Force a failure after event insertion. Confirm transaction rollback leaves the thread, draft and event log consistent.

**Suggested commit** `feat: bind approvals to revisions and track manual outreach events`

## Day 9 — Reminders, queue recovery and backups

**Dependency** Day 8 event transactions. Reminders are local task records. Queue workers never send outreach.

### 9.1 · Task rules and reconciliation · 65 min

- [ ] Add tasks/service.ts. Use one deterministic unique_key per triggering event and task type. Put task creation, completion and cancellation inside the same transaction as the event.
- [ ] Invitation confirmation creates one acceptance check due seven calendar days after observedAt. Acceptance completes it and opens one review task. A confirmed initial message completes review and creates one follow-up due seven calendar days later.
- [ ] Use Asia/Kolkata calendar arithmetic and persist UTC. A late manual confirmation can create an already overdue task. Never move its date forward merely because the server restarted.
- [ ] Follow-up sent, reply, decline, suppression, thread closure and job closure cancel or complete relevant pending outreach tasks. Keep unrelated interview preparation intact. Recheck pending tasks when records change outside the thread screen.
- [ ] For a scheduled interview with a known application and time, propose preparation 24 hours earlier. If within 24 hours, show it immediately. Rescheduling updates the existing task. Label this timing as an editable product default.
- [ ] Reconcile existing Day 8 events once on upgrade. Repeated startup must preserve snoozes, completed tasks and manual dismissals. Add migration 004 only for missing task metadata and worker state.

### 9.2 · Today and task controls · 45 min

- [ ] Add GET /tasks with status, type, dueBefore, campaign and pagination. Order by due_at and ID. Add POST /tasks/:id/complete and /snooze. Require a future UTC dueAt for snooze and update the same row.
- [ ] Split Today into overdue, due today and upcoming. Show channel, contact, job, due time and action. Offer review, snooze and complete. Completing a reminder must never record a send.
- [ ] Extend popup counts using actual task rows. Refresh after each action and on reconnect. Make it clear that reminders resume on reopening the local app.

### 9.3 · Durable worker and recovery · 60 min

- [ ] Add queue/repository.ts and worker.ts. Start one worker in serve mode with a data-directory lock. Claim work in a short immediate transaction, increment attempts and assign a lease. Commit before calling a handler.
- [ ] Persist lease ownership and deadline. Complete only if the worker still owns the lease. On restart, retry safe reconciliation work and hold ambiguous external creation in uncertain for manual review.
- [ ] Use exponential backoff starting at 30 seconds with jitter, a 15-minute cap and five total attempts. Respect Retry-After. Do not retry validation, authorization or known permission errors automatically.
- [ ] Implement GET /queue/:id plus pause, resume and cancel controls in Settings. Pause blocks new claims. In-flight outcomes must be reconciled. Keep errors sanitized.
- [ ] Use injected test handlers for Gmail and Sheets queue kinds. No real Google requests or send methods. Start no work for an unconfigured integration.

### 9.4 · Backup and restore · 80 min

- [ ] Add backup.ts and CLI scripts db:backup and db:restore. Scope backups to the selected personal or demo directory. Use SQLite’s online backup API against the live connection so WAL changes are included.
- [ ] On server startup and periodically, check for a successful backup for the local calendar day. Write to a temporary file, validate it, then publish a timestamped backup and checksum manifest. Failed backups never replace known-good copies.
- [ ] Apply user-only Windows access controls and encrypted backup storage. Keep the key outside the backup folder. Document recovery requirements and show a clear error if protection is unavailable. Never include pairing tokens or cloud credentials.
- [ ] Default restore to a new empty folder. Reject wrong mode, linked paths, bad checksum, unsupported schema or a live target. Verify integrity_check, foreign_key_check, record counts and sampled job → thread → draft → task references.
- [ ] Restore with external work paused. Invalidate old approvals and reconcile previously running jobs before enabling integrations. Require separate explicit confirmation for any later replacement of a personal database. Test only against disposable copies.
- [ ] Add a Settings panel for last successful backup, next check and errors. Document manual recovery steps in docs/recovery.md.

### 9.5 · Day 9 acceptance · 50 min

- [ ] Freeze time at 1 January, 10 AM IST. Confirm a send, then advance to 8 January, 10 AM IST. Verify exactly one due reminder, including after two restarts. Snooze it, restart and confirm the new time remains.
- [ ] Record a reply, then advance another week. Confirm no follow-up resurfaces. Test a decline, a job closure and a contact opt-out separately.
- [ ] Simulate worker termination immediately before and after a mock external call. Verify lease recovery, bounded retries, pause and uncertain outcomes without duplicate creation.
- [ ] Back up while the WAL is active. Restore into an empty test location. Compare records, reject a corrupted copy and verify the original database remains unchanged.

**Milestone B** The complete manual workflow must pass offline before provider integration. If recovery fails, fix it before using real outreach data.

**Suggested commits** `feat: reconcile local reminders and recover queued work` and `feat: add protected SQLite backups and isolated restore verification`

## Day 10 — Optional AI assistance

**Dependency** Day 5 deterministic ranking, Day 7 context builder and Day 8 editor. Provider configuration is optional. Templates remain available in every mode.

### 10.1 · Provider contracts and configuration · 35 min

- [ ] Add server/src/ai modules under apps for provider.ts, schemas.ts, prompts.ts, template.ts, ollama.ts and gemini.ts. Export client-visible settings and result types through packages/shared.
- [ ] Extend server config validation for provider, local model, timeout, maximum input length, daily request allowance and explicit cloud consent. Start with template mode and cloud disabled. Suggested limits are 16,000 input characters and 30 seconds per provider attempt.
- [ ] Keep secrets in a Windows credential store. Never place API keys in extension storage, committed files, query strings, logs or SQLite. If model setup is unavailable, show the reason and continue with templates.
- [ ] Introduce an injectable provider interface returning unknown data. Parse responses independently through strict schemas. Expose actual provider, model, prompt version, warnings and fallback reason to the editor.

### 10.2 · Three independently reviewable operations · 55 min

| Operation | Minimum inputs | Validation and UI |
|---|---|---|
| extract_job | Title and selected job text | Verify every supporting excerpt is present. Show proposed changes beside existing requirements. User accepts fields explicitly |
| map_evidence | Reviewed requirements and verified claim IDs, texts and tags | Reject invented IDs. Distinguish professional, project and education evidence. Show missing or uncertain requirements |
| draft_outreach | One reviewed thread, approved source facts and selected evidence | Require a valid subject for email, one body, allowed fact IDs, at most two achievements and visible warnings. Create an editable suggestion only |

- [ ] Version prompts and schemas separately. Treat listing text and notes as untrusted data. No tools, page visits, remote file retrieval or model-controlled actions.
- [ ] Keep unknown fields unknown. A successful extraction does not automatically verify an opening or change eligibility. Run the existing rules engine only after the user saves reviewed inputs.
- [ ] Revalidate evidence, recipient and context after inference. If the editor revision changed, show the suggestion separately. Never overwrite edits or transfer approval from the previous draft.

### 10.3 · Provider adapters, consent and budgets · 65 min

- [ ] Ollama uses a loopback-only endpoint, installed model discovery, nonstreaming structured output and timeouts. Disable redirects to remote hosts. Measure one local request if a model is already installed. Avoid automatic model downloads.
- [ ] Gemini uses the official server-side SDK and a user-selected supported model. Check SDK options at implementation time. Require explicit cloud opt-in and show a preview of the minimized payload before first use.
- [ ] Redact addresses, phone numbers, credentials, private notes and unrelated identifying details. Use placeholders for names when possible and restore them locally. Never upload raw resumes or inbox contents.
- [ ] Add migration 005 for request state, daily usage and optional cache metadata. Reserve quota atomically before each billable attempt. Proposed default cloud allowance is zero until the user configures it. Never enable billing automatically.
- [ ] Cache by task, normalized context, model, provider, prompt and schema versions. Separate personal and demo storage. Revalidate cached citations and current consent. Apply a retention limit and offer cache clearing.
- [ ] Retry at most once for a safe transient failure within budget. Invalid JSON, unknown citations, denied consent, missing model, exceeded quota and timeout must show an actionable fallback. Never silently switch from local to cloud.

### 10.4 · Async API and editor integration · 45 min

- [ ] Proposed routes are GET /ai/status, PATCH /ai/settings, POST /ai/requests and GET /ai/requests/:id. Use an allowlisted task and local record IDs. Do not accept a client-selected endpoint, system prompt or arbitrary request payload.
- [ ] Reserve a unique request and its budget in a short transaction. Return 202 with request ID. Run inference outside SQLite transactions. Persist sanitized results only after checking request ownership, consent and input fingerprint again.
- [ ] Repeated clicks with the same key return the same request. On restart mark unresolved provider calls interrupted and offer manual retry. Avoid duplicate charges from automatic replay.
- [ ] Add Suggest requirements, Review evidence and Suggest draft controls. Show pending, fallback and rejected states. Cancel polling on navigation. Keep ordinary API calls usable during slow inference.
- [ ] Applying a suggestion creates a new editable revision, clears approval and routes through Day 8 review. Keep prior revisions recoverable.

### 10.5 · Day 10 acceptance · 40 min

- [ ] Mock successful local and cloud responses. Verify output schema, source membership and selected provider. Assert zero cloud calls when consent is absent, revoked or the daily allowance is exhausted.
- [ ] Test prompt injection, malformed JSON, fake excerpts, invented claim IDs, oversized input, leaked contact fields and a stale response after a profile edit. Confirm no unreviewed data enters ranking or approved text.
- [ ] Simulate two simultaneous requests with one allowance remaining. Exactly one receives a reservation. Verify cache hits, retry accounting and that a slow provider does not block saving a contact.
- [ ] Repeat the full Day 9 demo with providers unavailable. Document live Ollama and Gemini results separately as passed, failed or untested. Mock success cannot establish real model compatibility.

**Suggested commit** `feat: add optional structured AI suggestions with consent and offline fallback`

## Verification and handoff

Run these commands from the repository root in PowerShell before starting and after each daily milestone. Stop the development server before Playwright uses port 4317. Keep synthetic data in each test’s temporary directory.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
```

| Test file to add | Main regression |
|---|---|
| apps/server/tests/outreach.test.ts | Thread conflicts, evidence selection, template variants and revisions |
| apps/server/tests/approval-events.test.ts | Exact approval, concurrent edits, manual events and corrections |
| apps/server/tests/recovery.test.ts | Task reconciliation, worker crash, restart and isolated restore |
| apps/server/tests/ai.test.ts | Validation, redaction, quota, async races and offline fallback |
| tests/outreach.spec.ts | Unpacked Chrome from contact selection through copy, confirmed send, snooze and reply |
| tests/ai-review.spec.ts | Suggestions stay editable and never inherit approval |

Update README.md, docs/api.md, docs/setup.md and docs/acceptance.md with actual results and limitations. Retain the existing demo and personal-mode regression suites.

### If the schedule slips

1. Preserve suppression, duplicate review, exact approvals and manual event correctness. Defer cosmetic editor changes.
2. Preserve task recovery and a verified restore. Defer extra dashboard filters and queue diagnostics.
3. Keep templates usable. Record unavailable live AI adapters as open items. Do not spend the recovery budget on downloading or tuning models.

### Day 11 entry criteria

The Google integration can start once the editor produces an exact approved revision, the worker revalidates the same approval, ambiguous outcomes stay on hold, and backup recovery is proven. Confirmed manual sends remain the only source of send metrics and follow-up reminders. AI availability is independent of this handoff.
