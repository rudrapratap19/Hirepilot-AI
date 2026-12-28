# HirePilot AI — Phase-wise execution plan

[Development blueprint v1.0](./HirePilot_AI_Development_Blueprint.md) ke basis par Windows + Chrome ke liye single-user, local-first MVP.

**Target** 14 development days, roughly 45–65 focused hours. Neeche ka proposed split 56 hours hai. Day numbers estimates hain. Har phase ka demo pass hone par dependent work start karo. Checkboxes pending work dikhate hain.

| Phase | Din | Hours | End mein kya chalega |
|---|---:|---:|---|
| 1. Local setup | 1 | 4 | Chrome popup aur paired API |
| 2. Database | 2 | 4 | Restart-safe records |
| 3. Capture | 3 | 5 | Jobs, contacts, applications aur CSV import |
| 4. Profile | 4 | 3 | Verified evidence aur 3 campaigns |
| 5. Matching | 5 | 4 | Eligibility aur explainable ranking |
| 6. Tracker | 6 | 4 | Daily-use dashboard |
| 7. Outreach | 7–8 | 8 | Offline drafts, approval aur manual activity history |
| 8. Recovery | 9 | 5 | Reminders, durable queue aur backup |
| 9. AI | 10 | 4 | Ollama aur opt-in Gemini |
| 10. Google | 11–12 | 8 | Gmail drafts, Sheets sync aur CSV export |
| 11. Release | 13–14 | 7 | Tested Windows setup aur pilot kickoff |

**Sequence ka reason** Blueprint ke days 7–10 ko reorder kiya hai. Pehle templates se complete manual workflow test hoga. Uske baad AI usi editor mein suggestions dega. Day 6 par tracker aur day 9 par offline outreach usable honge. Full P0 ke liye integrations aur release checks bhi pending rahenge.

## Phase 1 · Day 1 · Local setup aur pairing

**Start** Abhi workspace mein blueprint hai. Pehla deliverable ek working popup hai. Blueprint §§3–4, 6–7 refer karo.

- [ ] Node LTS, npm aur Chrome availability check karo. Git repo, npm workspaces, TypeScript strict mode aur lockfile set karo.
- [ ] `apps/server` mein Express, `apps/extension` mein MV3 + Vite + vanilla TypeScript aur `packages/shared` mein common Zod schemas rakho. Root par dev, build, lint, typecheck aur test scripts define karo.
- [ ] Example config commit karo. Real tokens, database, backups, private profile aur build output ignore karo. Server sirf `127.0.0.1:4317` par bind karo.
- [ ] Popup se `/health` check karo. Unpacked extension load karke exact ID configure karo. Settings se random local token pair karo. Private routes par Host, Origin aur bearer validate karo.
- [ ] API errors mein request ID aur safe message do. JSON writes, size limit aur exact CORS preflight handle karo. Extension ko LinkedIn permissions ya content scripts ki zarurat nahi hai.

**Demo pass** Popup mein server start/stop reflect ho. Test private route par missing token ko 401, wrong origin ko 403 aur paired request ko success mile. Token rotate karne par old pairing fail ho.

## Phase 2 · Day 2 · Data foundation

**Depends on** Phase 1. Blueprint §5 ka schema starting point hai.

- [ ] SQLite + better-sqlite3 configure karo. Foreign keys, WAL, migration history aur transaction rollback enable karo. Database user-only data directory mein rakho.
- [ ] `001_initial.sql` mein profile/claims/campaigns, companies/jobs/contacts, applications/matches, threads/drafts/events, tasks/queue, settings/remote references aur idempotency tables banao.
- [ ] Schema ko UI actions se map karo. Version checks, draft expiry, attachment digest, suppression, task uniqueness aur worker lease ke liye missing fields/indexes migration mein cover karo.
- [ ] Shared validators, parameterized repositories aur UTC timestamps implement karo. Mutating POST par same key + same payload ko previous result do. Changed payload ya stale version ko 409 do.
- [ ] Separate test DB mein 20 synthetic jobs aur 20 contacts seed karo. Duplicate URLs, same title with different IDs, closed roles aur missing pay include karo.

**Demo pass** Fresh DB migrate ho, second run safe ho, invalid foreign key reject ho, failed transaction partial rows na chhode aur restart ke baad counts same rahen.

## Phase 3 · Day 3 · Job aur contact capture

**Depends on** Phase 2. Blueprint §§5–6.

- [ ] Company create/search/edit se start karo. Verified domain exact match karo. Similar names ko review list mein dikhao.
- [ ] Job form mein company, title, source URL, summary, employment type, location, work mode, pay amount/currency/period, status aur verification date lo. Tracking params hatao aur functional job IDs preserve karo.
- [ ] Contact form mein professional role, source, manually provided profile URL, verified email aur opt-out rakho. Exact email/profile match flag karo. Name + company par user review lo. Profile URL fetch mat karo.
- [ ] CSV contacts ke liye upload → row validation → preview → selected rows commit flow banao. Preview token ko reviewed data se bind karo. Import report mein inserted, skipped aur conflicted rows dikhao.
- [ ] Application ko job aur campaign se link karo. Saved → shortlisted → applied → screening → interview → offer transitions aur rejected/withdrawn/closed exits validate karo. Day 4 tak test campaign use karo.

**Demo pass** Same CSV twice import karne par duplicates zero hon. Tracking URL variants ek opening dikhaayen, distinct job IDs alag rahen. Ek application manually update karke reload karo.

## Phase 4 · Day 4 · Profile aur evidence

**Depends on** Phase 2 data model aur Phase 3 forms. Blueprint §§1, 8–9.

- [ ] Settings mein editable profile, graduation, experience, availability, portfolio aur preferences rakho. CGPA aur full-time joining date confirmation tak unverified rakho.
- [ ] Har claim ko ID, text, evidence reference, tags aur verification flag do. Verified claims ki separate query matching aur drafting dono use karein.
- [ ] Mobile, SDE aur Applied AI campaigns seed karo. Mobile default rakho. Campaign-wise keywords, aliases, required skills aur preferences edit karne do.
- [ ] Internship ₹20k/month aur full-time ₹8 LPA defaults rakho. Undisclosed pay allow karo. Profile/campaign edit par version increment karo aur affected matches stale mark karo.

**Demo pass** Ek Flutter internship claim verify karo. Woh eligible evidence mein dikhe. Verification remove karte hi fresh draft context se gayab ho. Second browser tab ka stale save reject ho.

## Phase 5 · Day 5 · Match engine

**Depends on** Jobs + verified claims + campaigns. Blueprint §8.

1. [ ] Pehle eligibility evaluate karo. Explicit graduation, experience, seniority ya work authorization mismatch par reason ke saath ineligible dikhao. Missing details ko uncertain rakho. Closed jobs suggestions se hatao.
2. [ ] Skill aliases canonicalize karo. Must-have ko 2× weight do. Same synonym ko do baar count mat karo. Remote role ke liye India eligibility separately check karo.
3. [ ] Har component ko 0–1 score do. Unknown ko 0.5 aur visible warning do. Confirmed missing requirement ko 0 do. Low pay ko preference miss dikhao.
4. [ ] Weighted total round karo. Evidence-backed weights ka share confidence mein dikhao. Score ke saath matched claim IDs, gaps, scoring version aur JD/profile/campaign hashes save karo.
5. [ ] Eligible roles mein 80+ strong, 65–79 investigate aur below 65 defer dikhao. Uncertain cases ko verification action do. Hard exclusion ko high score override na kare.

| Component | Weight |
|---|---:|
| Skills | 35 |
| Seniority aur graduation | 20 |
| Project/domain relevance | 15 |
| Location aur work mode | 10 |
| Compensation | 10 |
| Recency aur verification | 10 |

**Demo pass** Blueprint ka Flutter example 94 score de. Sirf pay unknown karne par 89 aur warning aaye. Wrong batch par recommendation block ho. Same input repeat karne par identical breakdown mile.

## Phase 6 · Day 6 · Usable tracker

**Depends on** Phases 1–5. Blueprint §§6–7, 17.

- [ ] Popup mein quick-add aur dashboard link wire karo. Jobs list mein campaign, salary period, score, verification, location aur status filters do.
- [ ] Job detail mein source, score breakdown, missing evidence, next action aur application history dikhao. Contacts mein source, verification aur suppression edit karne do.
- [ ] Today view mein top uncontacted matches aur pending verification dikhao. Later phases mein draft review, overdue reminders aur integration issues isi view mein jodo.
- [ ] Loading, empty, offline, duplicate aur version-conflict states test karo. External text safely render karo. Counts actual saved records se nikalo.

**Milestone A** Chrome se job add → contact link → match explain → shortlist → applied mark → restart → filter karke record wapas kholo. Is flow mein Google aur model credentials ki dependency nahi honi chahiye.

## Phase 7 · Days 7–8 · Draft se manual confirmation tak

**Depends on** Phase 6. Blueprint §§9–10.

### Day 7 · Conversation aur template editor

- [ ] Contact + job + campaign + channel se thread banao. Existing cross-channel history pehle dikhao. Duplicate outreach resolve karwao aur suppressed contacts block karo.
- [ ] Verified evidence aur job facts se deterministic templates banao. LinkedIn invitation, connection ke baad message, email aur follow-up ko separate kinds rakho.
- [ ] Editor mein recipient, company, role, subject/body, evidence chips, warnings aur attachment preview do. Har edit par revision badhao. Missing evidence par generic wording use karo.

### Day 8 · Approval aur events

- [ ] Approval ko draft ID, revision, channel, recipient, subject/body, attachment digest aur context version se bind karo. Default expiry 24 hours rakho. Edit, expiry, suppression ya context change par reapproval lo.
- [ ] Approved revision par Copy enable karo. Copy audit alag save karo. LinkedIn invitation, acceptance, message aur reply sirf manual confirmation par record karo. Email thread mein invitation event reject karo.
- [ ] Transaction mein version check, unique event aur state update karo. External manual send ke liye content summary lo. Correction ke liye reason save karo. Application stage independently maintain karo.

**Demo pass** Network off karke do draft variants generate karo. Approve → edit → old approval reject → reapprove → copy test karo. Copy se sent count zero rahe. Same confirmed event twice submit karne par ek entry bane.

## Phase 8 · Day 9 · Follow-ups, queue aur backup

**Depends on** Phase 7 events. Blueprint §§10, 12–13.

- [ ] Event transaction mein tasks jodo. Invitation ke 7 din baad acceptance check rakho. Acceptance par check close karke review task banao. Confirmed initial message ke 7 calendar days baad ek follow-up rakho.
- [ ] Snooze existing task update kare. Reply, decline, opt-out, closure ya follow-up completion par pending outreach reminders band karo. Interview date se separate prep task banao.
- [ ] Today mein UTC due dates local time mein dikhao. Startup par overdue tasks recover karo. Server band hone par background alerts ka promise mat karo.
- [ ] Single worker mein atomic claim, lease deadline, attempts, pause/cancel aur sanitized errors implement karo. Safe retries ke liye exponential backoff, jitter aur maximum 5 attempts rakho. Unknown external result ko review ke liye hold karo.
- [ ] Daily SQLite online backup, protected storage, checksum aur clean restore implement karo. Live WAL database ki standalone file copy avoid karo.

**Milestone B** Fake clock se day 7 cross karo. Restart ke baad exactly one reminder dikhe. Snooze aur reply ke baad duplicate ya pending reminder na bache. Backup restore par record counts aur linked IDs match hon.

## Phase 9 · Day 10 · AI assistance

**Depends on** Phase 5 scoring aur Phase 7 editor. Blueprint §9.

- [ ] Template, Ollama aur Gemini ke liye common structured provider interface rakho. Pehle local model availability aur laptop performance check karo.
- [ ] JD extraction → evidence mapping → single draft generation ke separate prompt versions aur output schemas banao. Har returned claim ID ko current verified list se validate karo.
- [ ] Job text ko untrusted input treat karo. Invalid JSON, invented claims, prompt injection ya timeout par safe template fallback do. Final ranking deterministic rakho.
- [ ] Gemini ke liye explicit opt-in, redaction, request budget, usage counter aur model/prompt/context based cache rakho. Cloud disabled hone par outbound provider calls zero hon.

**Demo pass** Model off, malformed response, fake claim ID aur exhausted quota test karo. Editor usable rahe. Live provider unavailable ho toh mock results aur pending live check separately record karo.

## Phase 10 · Days 11–12 · Google aur exports

**Depends on** Phases 7–8. AI availability is phase ko block nahi karti. Blueprint §§11–14.

### Day 11 · OAuth aur Gmail

- [ ] Desktop OAuth, temporary loopback callback, one-use state aur PKCE implement karo. Feature ke hisaab se `gmail.compose` ya `drive.file` request karo. Tokens OS credential store mein rakho.
- [ ] Explicit Create Gmail draft click par one queue item banao. Worker approval, verified address, attachment directory, size aur digest dobara validate kare.
- [ ] MIME mein UTF-8 aur attachment test karo. Gmail draft ID aur Message-ID separately store karo. Existing ID reuse karo. Ambiguous timeout par `uncertain` dikhao aur Gmail Drafts mein manual reconciliation karwao.
- [ ] Disconnect par credentials remove aur dependent work pause karo. Gmail send endpoint implement mat karo. Gmail mein actual send ke baad user confirmation se hi reminder start ho.

### Day 12 · CSV aur private Sheets

- [ ] Pehle local applications/outreach CSV export banao. Formula prefixes neutralize karo, Unicode aur quoting Excel mein verify karo. Sensitive columns default se exclude karo.
- [ ] App-owned private workbook mein Jobs, Applications, Outreach, Followups aur Dashboard tabs initialize karo. SQLite primary source rahe. Selected fields ko stable IDs aur RAW writes se one-way sync karo.
- [ ] Edit, deletion, reordered rows, duplicate IDs, missing workbook aur restart ke reconciliation tests likho. Settings mein last sync, retry aur reconnect actions do.
- [ ] Scoped privacy deletion ke liye preview aur explicit confirmation do. Local records, synced rows, Gmail drafts aur backups par actual effect document karo.

**Demo pass** Controlled test address par ek reviewed Gmail draft create ho aur send count zero rahe. Simulated timeout par second creation na ho. Same Sheet sync twice chalane par row count stable rahe. Disconnect ke baad tracker aur CSV chalein.

## Phase 11 · Days 13–14 · Release aur pilot

**Depends on** Full P0 ke liye phases 1–10. Blueprint §§15–17.

### Day 13 · Regression checks

- [ ] Vitest mein scoring, normalization, approvals, state transitions aur reminders cover karo. Supertest se auth, validation, conflicts aur request limits verify karo.
- [ ] Playwright par own extension + fixture pages use karo. Capture se confirmed send aur reply tak flow run karo. LinkedIn pages automate mat karo.
- [ ] Mock integrations mein expired token, 429, worker crash, changed attachment aur uncertain Gmail result simulate karo. Logs, extension bundle aur exports mein secrets check karo.
- [ ] Clean install par `npm ci` → `npm run typecheck` → `npm run lint` → `npm test` → `npm run build` → `npm run test:e2e` run karo. Failures fix karke affected flow repeat karo.

### Day 14 · Windows acceptance

- [ ] README mein install, extension ID, pairing, startup, optional integrations, revoke, backup aur restore steps likho. Clean Windows setup par instructions follow karke verify karo.
- [ ] Blueprint §15 ki har acceptance item ke liye `docs/acceptance.md` mein expected result, actual result, pass/fail/blocked aur evidence record karo. Mock aur live checks alag rakho.
- [ ] Synthetic DB separate rakho. Real profile verify karo. Mobile campaign se 10 relevant verified openings shortlist karo aur jahan relevant ho 10 tak professional contacts manually review karo.

**Milestone C** Full P0 tab mark karo jab acceptance checks pass hon. Agar OAuth ya model setup pending hai toh working local build use karo aur pending checks explicitly track karo. Duplicate creation, stale approval, data loss ya unauthorized access milne par affected feature ka pilot roko.

## Pilot ke agle 14 din

| Kab | Routine | Kya record karna hai |
|---|---|---|
| Daily 10 min | Listings verify karo | Fresh, closed aur uncertain jobs |
| Daily 10 min | Top 5–10 matches review karo | Wrong rankings aur missing evidence |
| Daily 10–15 min | Relevant drafts review aur manual actions | Time to draft, confirmed sends, applications |
| Daily 5 min | Replies aur Today queue update karo | Overdue tasks, replies, sync issues |
| Day 7 aur 14 | Same cohort compare karo | Acceptances/invites, replied threads/messaged threads, interviews |

Pending cases aur cohort age dikhao. Zero denominator par rate unavailable rakho. Pilot ke baad top friction identify karo. Poor matches par weights aur eligibility review karo. Drafts mein frequent corrections par evidence aur templates improve karo.

## Agar schedule slip ho

1. **Day 6 tak** capture, data integrity aur explainable matching complete karo. Dashboard polish defer kar sakte ho.
2. **Day 9 tak** manual workflow, approval checks, reminders aur restore ko priority do. Model unavailable ho toh templates chalao.
3. **Day 12 tak** Google setup stuck ho toh CSV aur mocked integration tests complete karo. Live consent aur reconciliation ko open release items rakho.
4. **Pilot ke baad P1** permitted public feeds → verified PDF resume variants → separately consented reply reconciliation → richer analytics aur optional Windows startup. Pilot feedback ke basis par order revise karo.
