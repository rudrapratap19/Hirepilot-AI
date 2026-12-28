# HirePilot AI

Local Windows job tracker for Chrome. Manage a profile, verify evidence, compare jobs across campaigns and track applications. All matching runs locally in Node and SQLite.

## Start personal mode

Run these commands at the project root. If this is a fresh checkout, complete the dependency and build steps in [setup](docs/setup.md) first. Stop any demo server on port 4317 before switching.

```powershell
npm.cmd run pair
npm.cmd run dev:server
```

Load **apps/extension/dist** in Chrome or reload the previously installed unpacked extension. Reopen the dashboard and paste the first command's token into Settings. Confirm **Connected · Personal**. The server migrates the selected database when it starts.

1. **Profile** → Save a display name and confirmed facts. Add an evidence reference, select a type, add comma-separated tags and verify the claim. For project relevance choose project or employment.
2. **Campaigns** → Review Mobile, SDE or Applied AI and click **Save campaign**. You can edit a preset before saving. The campaign selector switches the ranking in Today and Jobs.
3. **Companies** → Add a company. **Jobs** → Save a listing, including salary period and source. Open **Matching requirements** and review skills, domain tags, seniority, authorization, geography and graduation requirements. Use unrestricted only when the listing supports it.
4. Reopen the saved job, mark the opening **open** and save. Click **Match** and expand the breakdown. Today highlights up to five verified, eligible roles scoring at least 65. After profile edits, use **Recalculate** on affected jobs.
5. Select **Track application**, then manually confirm each stage. Matching alone never records an application.

[Days 4–6 plan](HirePilot_AI_Day_4_to_6_Implementation_Plan.md) · [Scoring rules](docs/matching.md)

## Try the prepared demo

In PowerShell at the repository root, run these commands. Copy the token from the first command and keep the second running.

```powershell
npm.cmd run pair -- --demo
npm.cmd run dev:server -- --demo
```

In Chrome open `chrome://extensions`, enable Developer mode, select **Load unpacked** and choose **apps/extension/dist**. Open HirePilot AI → Open dashboard → Settings. Paste the token, click **Pair** and check for **Connected · Demo**.

The demo has 4 fictional companies, 20 openings, 20 contacts and a Mobile campaign. Select a job, choose **Track application**, then **Mark shortlisted** and **Mark applied**. Changes persist in the demo database. Stop the server with Ctrl+C.

[Fresh install and troubleshooting](docs/setup.md) · [API](docs/api.md) · [Test results](docs/acceptance.md) · [Implementation plan](HirePilot_AI_Day_1_to_3_Implementation_Plan.md)

## Outreach and reminders

1. Save a profile and an active campaign. Add a contact with a manually entered LinkedIn profile or a verified email. Demo contacts use synthetic addresses. Never send test drafts to real people.
2. Open **Outreach** or choose **Start outreach** on a job or contact. Pick a channel and review history. General networking is jobless. For an opening, verify the listing and run a current eligible match first.
3. Open the conversation and choose up to two verified claims. Generate a draft, edit and save it, then approve the exact revision. Approval expires after 24 hours. Use **Copy approved message** to copy the body.
4. Send manually outside HirePilot. Only after observing the send choose **Confirm manually sent**. For a different message sent elsewhere, use the external action with a summary. Applications retain their own independent stages.
5. Today shows acceptance checks, follow-ups and interview preparation. Record actual acceptance and replies in the thread. A confirmed initial message creates a single seven-day follow-up. Completing a task never marks a message sent.

Templates work without network access. [Optional AI setup](docs/setup.md) covers local Ollama and opt-in Gemini. [Optional Google setup](docs/google-setup.md) covers feature-specific desktop OAuth for **one-draft Gmail creation** and **private one-way Google Sheets sync** (both disabled by default). Offline formula-safe **CSV exports** and preview-then-confirm **scoped deletion** work without Google credentials. [Backup and recovery](docs/recovery.md) explains Windows protection, isolated restore, and reconciling uncertain operations. [Pilot log](docs/pilot.md) tracks the two-week Mobile campaign evaluation. No automated message sending or LinkedIn page access is implemented.
