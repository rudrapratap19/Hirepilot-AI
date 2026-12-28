ALTER TABLE queue RENAME TO old_queue;
CREATE TABLE queue (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('sheet_sync','create_gmail_draft')),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 dedupe_key TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','running','done','retry','failed','uncertain','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_run_at TEXT NOT NULL,
 lease_until TEXT,
 last_error_code TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 owner TEXT
);
INSERT INTO queue SELECT id,kind,payload_json,dedupe_key,state,attempts,next_run_at,lease_until,last_error_code,created_at,updated_at,owner FROM old_queue;
DROP TABLE old_queue;
CREATE INDEX idx_queue_ready ON queue(state,next_run_at);
ALTER TABLE queue ADD COLUMN operation TEXT;
ALTER TABLE queue ADD COLUMN account TEXT;
ALTER TABLE queue ADD COLUMN result_json TEXT;
ALTER TABLE queue ADD COLUMN dispatched_at TEXT;
CREATE TABLE blocked_identities (digest TEXT PRIMARY KEY);
CREATE TABLE sheet_rows (book TEXT, tab TEXT, record_id TEXT, digest TEXT NOT NULL, PRIMARY KEY(book,tab,record_id));
CREATE INDEX queue_remote ON queue(account,operation,state);
