ALTER TABLE drafts ADD COLUMN context_hash TEXT;
ALTER TABLE drafts ADD COLUMN expires_at TEXT;
ALTER TABLE drafts ADD COLUMN attachment_json TEXT;
UPDATE drafts SET status='editable',approved_at=NULL,approved_hash=NULL WHERE status='approved';
CREATE TABLE draft_revisions(
 draft_id TEXT REFERENCES drafts(id),revision INTEGER,subject TEXT,body TEXT NOT NULL,
 evidence_json TEXT NOT NULL,context_hash TEXT,attachment_json TEXT,provider TEXT NOT NULL,prompt_version TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(draft_id,revision));
INSERT INTO draft_revisions SELECT id,revision,subject,body,evidence_json,context_hash,attachment_json,provider,prompt_version,updated_at FROM drafts;
CREATE INDEX thread_contact ON threads(contact_id,updated_at);
CREATE INDEX draft_review ON drafts(status,updated_at);
ALTER TABLE events ADD COLUMN observed_at TEXT;
ALTER TABLE events ADD COLUMN corrected_by TEXT;
