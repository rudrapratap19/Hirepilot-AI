# Backup and recovery on Windows

HirePilot checks for a successful local backup at server startup and hourly while running. It creates one encrypted snapshot per India calendar day or retries on the next check after a failure. Settings shows the last success and any error. Only the selected mode is backed up.

## Create a snapshot

```powershell
npm.cmd run db:backup
npm.cmd run db:backup -- --demo
```

The first command targets personal mode. The second targets demo mode. Each prints a filename ending in .hp. Keep that file and its adjacent .hp.json manifest together in the matching mode’s backups folder.

The CLI uses SQLite online backup, checks integrity and foreign keys, then encrypts the snapshot with AES-256-GCM. The Windows CurrentUser data protection service wraps its random key. The manifest contains the wrapped key, IV, creation time, mode, record counts and ciphertext checksum. The original Windows user profile and protection keys are required. This is local recovery and does not guarantee portability or survival of disk loss.

Pairing credentials, the Gemini credential file and original attachment PDFs live outside SQLite and are excluded. The database includes private notes, drafts, events and cached suggestion data. Backup files accumulate until you manage them. The live database and verified restore copy are plaintext within the restricted Windows data directory. The backup process also uses a temporary SQLite file. After an abrupt crash check for leftover .working files before sharing any folders.

## Verify and recover

From the project root replace the example name with the printed filename. Supply the filename alone. Use the matching mode flag.

```powershell
npm.cmd run db:restore -- SNAPSHOT.hp
npm.cmd run db:restore -- SNAPSHOT.hp --demo
```

The CLI checks mode, checksum, authenticated decryption, supported schema version (**5 or 6**), SQLite integrity, foreign keys and table counts. It creates a **new** restored-UUID directory under the selected data folder. It never overwrites pilot.sqlite. Older schema-5 snapshots are verified before being migrated to schema 6 inside the isolated copy. Use only a directory printed as a verified isolated copy.

Restore pauses integration work (`paused=true`), marks running work `uncertain`, cancels waiting (`ready`/`retry`) queue items, clears approval hashes, worker locks, idempotency receipts, AI selections and cached requests. The previous event history remains available. Before resuming Google integrations, verify the connected account and reconcile any `uncertain` operation in **Settings** (`I found it in Google` or `Confirmed absent`). Review actions that may have happened after the snapshot before retrying anything.

For a personal recovery, stop the running server, keep the original data folder intact and point DATA_DIR in .env to the new directory under data/personal. Run the personal pairing and server commands again. Inspect counts, a known application and a conversation before resuming integrations. Demo mode always uses data/demo. Its recovery copy is for inspection only. Avoid copying a live WAL database by itself.
