# Local API

Base URL is http://127.0.0.1:4317/api/v1. GET /health sits outside the prefix. All private calls require the configured Chrome extension Origin, exact Host and Bearer token. JSON writes are limited to 64 KiB. Use a fresh Idempotency-Key on each creating POST or import commit. Retry the same request with the same key. A different payload under that key returns 409.

| Route | Behavior |
|---|---|
| GET /session | Returns paired and demo flags |
| GET /campaigns | Active campaign IDs and names |
| GET, POST /companies, /jobs, /contacts | List or create records |
| GET, PATCH /companies/:id, /jobs/:id, /contacts/:id | Read or edit a record. Use null to clear nullable fields |
| POST /contacts/import/preview | UTF-8 text/csv. Returns a temporary token and numbered rows |
| POST /contacts/import/commit | JSON with token and selected row numbers. Returns inserted and skipped counts |
| GET, POST /applications | List with history or create one saved application per job |
| GET /applications/:id | Current record |
| PATCH /applications/:id/status | Validate stage, expectedVersion and optional appliedAt in UTC. Update version and append history atomically |

List queries support q, limit (1–100, default 25) and cursor. Pass next from a response as the next cursor. Jobs support company_id, status and employment_type. Contacts support company_id. Applications support job_id and status.

## Request examples

Replace bracketed IDs with saved UUIDs. Amounts are integer minor units. The example stipend is ₹25,000 per month.

```json
{
  "company": {"name":"Example Labs","domain":"example.org"},
  "job": {"company_id":"<company>","title":"Flutter internship","source_url":"https://example.org/jobs?id=41","source_kind":"manual","employment_type":"intern","currency":"INR","pay_min_minor":2500000,"pay_period":"month"},
  "contact": {"name":"Asha Demo","company_id":"<company>","email_normalized":"asha@example.org"},
  "application": {"jobId":"<job>","campaignId":"<campaign>"},
  "firstStatusChange": {"status":"shortlisted","expectedVersion":1},
  "commit": {"token":"<preview>","rows":[1,4]}
}
```

## Contact import

Maximum 1 MiB and 500 data rows. The name header is required. Optional headers are company_domain, role, email, linkedin_url and source_url. Use an existing verified company domain. Preview expires after 10 minutes, a server restart, pairing rotation or eviction from the ten-preview cache. A conflict during commit rolls back every selected row. Request a fresh preview.

```csv
name,company_domain,role,email
Asha Demo,example.org,"Recruiter, Mobile",asha@example.org
Asha Demo,example.org,Recruiter,asha@EXAMPLE.ORG
Ravi Demo,example.org,Engineer,invalid-email
Neha Demo,example.org,Engineer,neha@example.org
```

400 indicates invalid input, 401 rejected credentials, 403 denied Host or Origin, 404 missing record, 409 duplicate or stale state, 413 oversized payload and 415 unsupported media. Errors include a request ID for diagnosis. Never include raw tokens in a bug report.

## Profile and tracker endpoints

Use the same origin, token and JSON limit as capture routes. Every POST requires an Idempotency-Key. A fresh user action needs a new key. PUT and PATCH use expectedVersion on the resources below. Versions start at 1 after creation.

| Method and route | Contract |
|---|---|
| GET /profile | Returns profile, version and claims. Initially null, 0 and [] |
| PUT /profile | Full profile replacement using expectedVersion. First save uses 0 |
| POST /profile/claims | claimText, evidenceRef, tags, kind, verified and expectedVersion. Bumps profile version |
| PATCH /profile/claims/:id | Partial claim and expectedVersion. Material edits require reverification |
| GET /campaigns?includeInactive=true | Full configuration and version. Omitting the parameter returns active campaigns |
| POST /campaigns | name, active, config. Use the shared preset function for a complete config |
| PATCH /campaigns/:id | expectedVersion and changed name, active flag or full config |
| POST /jobs/:id/match | campaignId, optional useAi=false. Returns the saved result. The concrete path participates in replay checks |
| GET /jobs/:id/match?campaignId=… | state is current, stale or missing. Reads never recalculate |
| GET /dashboard?campaignId=… | counts, top, review, hasProfile, verifiedClaims. Without campaign, only global job metrics and setup are meaningful |

Example first PUT /profile payload

```json
{"expectedVersion":0,"profile":{"displayName":"Demo Candidate","intern":2000000,"fulltime":80000000}}
```

Example POST /profile/claims after that save

```json
{"expectedVersion":1,"claimText":"Built a Flutter map","kind":"project","tags":["flutter","mobile"],"verified":true,"evidenceRef":"Synthetic project notes"}
```

Jobs accept a requirements object. Existing responses expose its stored requirements_json string. A summary change clears review and resets verification. For example, PATCH a saved job after reviewing the listing with

```json
{"status":"open","requirements":{"required":["flutter"],"domains":["mobile"],"reviewed":true,"seniority":"unrestricted","authorization":"met","location":"met"}}
```

GET /jobs adds campaignId, location, work_mode, minScore, eligibility, pay_period, stage, state and sort=score. Pass next unchanged as cursor with the same filters. Campaign choice selects the score. The application remains attached to its original campaign. Inactive campaigns are excluded from new applications. See [matching](matching.md) for expiry and evidence behavior.

## Conversations and recovery

All routes retain the paired /api/v1 boundary. Use a separate Idempotency-Key for each mutation. Resource IDs are server UUIDs. Observed and due times use UTC ISO strings. The UI displays India time.

| Endpoints | Contract |
|---|---|
| GET /threads?contactId=… and POST /threads | Review history, then provide contactId, campaignId, channel, optional jobId and reviewedHistory from the current review token |
| GET /threads/:id and POST /threads/:id/events | Read timeline and allowed actions. Confirm eventType, expectedVersion, observedAt and optional note. Approved sends include draftId and approvedHash. External sends require a summary |
| GET /drafts and POST /drafts | Filter by campaignId, threadId or status. Create from threadId, kind and optional claimIds |
| GET and PATCH /drafts/:id | Get warnings, revisions and approval availability. Save expectedRevision, subject, body, optional attachment filename and optional suggestionId |
| POST /drafts/:id/approve, /revoke, /discard | expectedRevision required. Revocation also requires reason |
| POST /drafts/:id/validate-copy and /copy-audit | Validate expectedRevision and approvedHash before clipboard write. Audit only after success |
| GET /tasks and POST /tasks/:id/complete or /snooze | Filter by status, dueBefore, campaignId and type. Mutations require expectedVersion. Snooze also takes dueAt |
| POST /applications/:id/interview | Future at timestamp and optional leadHours, default 24. Application must already be at interview |
| GET /recovery, GET /queue/:id | Backup status, waiting integration state and sanitized errors |
| POST /queue/control, POST /queue/:id/cancel | Set paused or cancel a ready/retry item |

Correction undoes the most recent uncorrected action with a reason. Decline and opt-out both suppress the contact across channels. Normal corrections cannot clear these decisions. Threads use invitation_sent, acceptance_confirmed, message_sent, followup_sent, reply_received, declined, opted_out, closed and status_corrected. Confirmations use observedAt to calculate due times.

## AI operations

GET /ai/status returns settings and daily calls. PATCH /ai/settings accepts provider, model, cloud, limit and timeout in milliseconds. GET /ai/models checks installed local models. POST /ai/clear clears request records when idle.

Use POST /ai/preview with task and the selected record ID. extract_job and map_evidence take jobId and optional campaignId. draft_outreach takes draftId. Review the payload before POST /ai/requests with the same input, the preview consentHash and a fresh Idempotency-Key. The response is 202 with id. Poll GET /ai/requests/:id for pending, done, fallback or interrupted. Only a reviewed done suggestion may be applied to its original unmodified editable revision. The provider cannot approve, send or change application status.

## Integrations, exports, and privacy

| Route | Purpose |
|---|---|
| GET /integrations/google/status | Enabled features, connected features, masked account label, and reconnect state |
| POST /integrations/google/connect | Start loopback PKCE S256 consent for selected features. Returns 202 with attempt ID and consent URL |
| GET /integrations/google/connect/:id | Poll consent state (`pending`, `connected`, `denied`, `failed`, `expired`) without exposing codes or tokens |
| POST /integrations/google/disconnect | Cancel waiting Google queue rows, remove local DPAPI-protected grant, and attempt remote revocation |
| POST /drafts/:id/gmail | Enqueue one Gmail draft for an approved email revision (`expectedRevision`, `approvedHash`, `Idempotency-Key`). Returns 202 |
| GET /drafts/:id/operation | Return the latest Gmail draft queue operation and connection status |
| GET /integrations/sheets/status | Workbook metadata, `pending`, `pendingRemoval`, `hasManagedRows`, and tab column allowlists |
| POST /integrations/sheets/initialize | Enqueue private 5-tab workbook creation (`HirePilot AI — Job Tracker`). Returns 202 |
| POST /integrations/sheets/sync | Enqueue one-way RAW sync keyed by stable IDs. Returns 202 |
| POST /queue/:id/reconcile | Manually resolve an `uncertain`, `failed`, or `cancelled` integration operation (`decision`: `exists` or `absent`; `bookId` required when confirming an initialized workbook) |
| GET /exports/applications.csv, GET /exports/outreach.csv | Formula-safe UTF-8 BOM CSV downloads excluding notes, emails, message bodies, credentials, and attachment paths |
| POST /privacy/delete/preview | Preview affected records and return a short-lived token bound to current state (`scope`: `contact`, `job`, or `application`) |
| POST /privacy/delete | Permanently delete the previewed scope in one transaction, preserving hashed opt-outs in `blocked_identities` and clearing replay/AI caches |
