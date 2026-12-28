# Optional Google Setup (Gmail Drafts & Private Sheets)

HirePilot AI works fully offline by default. Both `GMAIL_ENABLED` and `SHEETS_ENABLED` default to `false` in `.env`, and CSV export (`Applications` and `Outreach`) requires no Google configuration or credentials.

## Scopes and Safety Boundaries

| Feature | OAuth scope | What HirePilot AI does | What it never does |
|---|---|---|---|
| Gmail drafts | `https://www.googleapis.com/auth/gmail.compose` | Creates **one** reviewed draft per approved revision in Gmail Drafts | Never sends email, never reads your inbox, never deletes remote drafts |
| Private Sheets | `https://www.googleapis.com/auth/drive.file` | Creates one private workbook (`HirePilot AI — Job Tracker`) and runs explicit one-way syncs | Never shares the workbook, never reads unrelated Drive files, never overwrites SQLite from Sheet edits |

> Google's `gmail.compose` scope grants broader compose permission than draft creation alone. HirePilot's server interface has no send method, and a release-gate contract test enforces that.

## 1. Create Desktop OAuth Credentials

1. Open Google Cloud Console and select (or create) a dedicated project. No billing is required for personal testing.
2. Enable only the APIs you plan to use:
   - **Gmail API** (for drafts)
   - **Google Sheets API** (for the private tracker workbook)
3. Configure the **OAuth consent screen**:
   - Choose **External** (Testing mode) and add your own Google account as a **Test user**.
   - Add only the scopes you need (`gmail.compose` and/or `drive.file`).
4. Under **Credentials**, create an **OAuth client ID** of type **Desktop app**.
5. Download the JSON file and store it **outside** the repository (or anywhere ignored by git—never commit it).

## 2. Configure `.env`

Set only the features you want in `.env` at the project root:

```dotenv
GMAIL_ENABLED=true
SHEETS_ENABLED=true
GOOGLE_DESKTOP_JSON=C:\path\to\outside-repo\client_secret.json
```

Restart the local server (`npm.cmd run dev:server`). Missing or unreadable `GOOGLE_DESKTOP_JSON` disables the affected feature without affecting local tracking or CSV export.

## 3. Connect and Disconnect

1. Open the HirePilot dashboard → **Settings** → **Google connections**.
2. Select the feature(s) to connect and click **Connect selected services**.
3. Complete consent in your system browser. The server listens on an ephemeral `127.0.0.1` callback URL with a one-time `state` parameter, PKCE (`S256`), and a short expiry, then closes the listener immediately.
4. OAuth tokens are sealed with Windows **CurrentUser** protection (DPAPI) inside the active mode's `data/` directory—never stored in SQLite or the extension bundle.
5. To revoke access, click **Disconnect Google** in Settings. This stops queued work immediately, removes local secrets, and attempts remote revocation. If revocation fails, remove HirePilot manually in your Google Account security settings.

## 4. Uncertain Operations & Reconciliation

- If a network timeout or crash occurs **after** dispatching a Gmail draft creation or workbook initialization, the queue marks the operation **`uncertain`** rather than blindly retrying it.
- Open **Settings**, inspect your actual Google account (Gmail Drafts or Google Drive), and choose either **I found it in Google** (enter the workbook ID for Sheet init) or **Confirmed absent**.
- To disable Google completely again, set `GMAIL_ENABLED=false` and `SHEETS_ENABLED=false` in `.env` and restart the server. Existing Gmail drafts and Sheets workbooks remain in your Google account.
