# Windows setup

Tested with Node 24.18.0 x64 and npm 11.16.0. Run commands in PowerShell from the project root. The extension ID is stable because the manifest includes a public key. No private signing material is required.

## Fresh install

```powershell
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run build
npm.cmd run db:migrate -- --demo
npm.cmd run seed:demo -- --demo
npm.cmd run pair -- --demo
npm.cmd run dev:server -- --demo
```

Use the [Chrome instructions](../README.md) to load the built extension. For watch builds run `npm.cmd run dev:extension` in a separate terminal and reload the unpacked extension after manifest changes. Rebuild shared code after editing schemas.

- The Windows SQLite dependency includes a native binary. The root npm allowScripts policy prevents npm 11.16 from attempting a redundant node-gyp rebuild. Use the tested npm version if a different client requests Visual Studio.
- Keep port 4317 free. Only one server mode can run at a time. Health is available at http://127.0.0.1:4317/health. Private requests require the configured extension and a valid token. The extension uses CORS without host permissions. Adding loopback host permission can cause Chrome to omit Origin on reads.
- If the origin is rejected, compare the installed ID with EXTENSION_ORIGIN in .env. Expected ID is hbgenlnbkgenfphhnoolfgjnkbnmibjo. Restart the server after config changes. Without an origin private routes remain closed.
- Run pair again to rotate the token. Each run invalidates the previous token for that mode. Chrome session storage clears on browser restart or extension reload. Pair again from Settings. Never share the token.
- Demo mode uses data/demo. The seed command requires --demo and skips an already seeded database. Personal mode uses data/personal by default. Choose a dedicated sibling directory under data for DATA_DIR. Linked or overlapping paths are rejected.
- To switch to personal mode, stop the demo server, clear pairing, then run `npm.cmd run pair` and `npm.cmd run dev:server` without demo flags. Create an active campaign in Campaigns before tracking an application. Demo records remain separate. The selected campaign is stored per mode in extension local storage. Pairing tokens remain session-only.
- SQLite data and request replay records contain local plaintext. The CLI restricts the directory to the Windows account. Only a hash of the pairing token is persisted by the server. See [backup and recovery](recovery.md) for the encrypted daily snapshot and restore commands. Use synthetic records for evaluation.
- Stop the app before browser tests. Run `node node_modules/playwright/cli.js install chromium --no-shell` once on a new machine. Then run `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` and `npm.cmd run test:e2e`. Browser tests use an isolated temporary profile and a separate test database.

## Upgrading from Day 3

Stop the old server, run `npm.cmd run build` and reload the extension at chrome://extensions. Start the selected mode as described above. The SQLite migration runner applies 002 once. It adds campaign versions, claim categories, job requirements and match invalidation metadata. Existing Mobile campaigns with an empty config use the preset without replacing their IDs. The first edit persists those defaults. Existing job descriptions require manual requirements review.

Use Today for the current campaign and Jobs for search, score ordering and filters. For an expired verification, open the job, check the original listing yourself, click **Confirm still open** and recalculate. A changed summary requires review and opening verification again.

## Days 7–10 upgrade

Stop the old server. Use npm.cmd ci after pulling dependency changes, run npm.cmd run build, then reload the unpacked extension and reopen the dashboard. The server migrates each mode on its next start. Re-pair after reloading Chrome.

For email attachment review, optionally set ATTACHMENT_DIR to a dedicated absolute folder you control. Restart the server. Enter only a PDF filename in the draft editor and save a revision. The local 5 MiB cap, file signature, safe path and content digest are checked before approval and copy. Copy transfers text only. Attach the reviewed file yourself in your email client.

## Optional writing assistance

- **Template** is the initial provider. It uses local data. No AI account or credential is required.
- **Ollama** requires an existing local server on 127.0.0.1 port 11434. In Settings click Check local models. Choose ollama and enter an installed local model name. No models are downloaded by HirePilot. Cloud model entries are excluded.
- **Gemini** requires deliberately setting AI_CLOUD_ENABLED=true in .env and restarting the server. There is no automatic cloud fallback. Keep the flag false for an entirely local setup. Provider costs and quotas depend on your account. A request limit does not guarantee a zero bill.

Only if you choose Gemini, store a key under your own Windows account. The following PowerShell commands use a masked prompt and pass the secret through stdin to the built CLI. Run after the build. Add --demo after key for the separate demo directory. The helper refuses to overwrite an existing credential.

```powershell
$credential = Get-Credential -UserName 'Gemini' -Message 'Enter your API key in the password field'
$credential.GetNetworkCredential().Password | node apps/server/dist/cli.js key
Remove-Variable credential
```

Choose gemini in Settings, enter a model supported by your account, enable cloud consent and set a daily allowance between 1 and 100. The server counts attempts, including retries, by India calendar day. A failed request can consume an allowance. Review every payload before approving it. Contact fields and attachments are omitted and common identifiers are redacted, but free text can still identify people. Reject the preview if sensitive information remains. To stop cloud use, save Template mode and reset the environment flag.

Suggestions can extract required and preferred skill excerpts, link requirements to evidence, or propose one editable draft. Verify the wording manually. The ranking engine stays deterministic. Provider requests use a configurable timeout, at most one transient retry and a 24-hour cache reuse window. Expired results are pruned on later requests. Settings can clear saved suggestions.

## Optional Google integrations (Gmail drafts & Sheets)

Both `GMAIL_ENABLED` and `SHEETS_ENABLED` default to `false` in `.env`. Offline CSV exports (`Applications` and `Outreach`) work with both disabled. See [Google setup](google-setup.md) for desktop OAuth credentials (`GOOGLE_DESKTOP_JSON`), scopes (`gmail.compose` and `drive.file`), disconnecting, and reconciling uncertain operations.
