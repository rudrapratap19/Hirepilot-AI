CREATE TABLE profiles (
  id TEXT PRIMARY KEY CHECK(id='self'),
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  claim_text TEXT NOT NULL,
  evidence_ref TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags_json)),
  updated_at TEXT NOT NULL
);
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  updated_at TEXT NOT NULL
);
CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  domain TEXT UNIQUE,
  website_url TEXT,
  industry TEXT,
  notes TEXT,
  source_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_company_name ON companies(normalized_name);
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  source_url TEXT NOT NULL UNIQUE,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('manual','official','permitted_feed','referral')),
  external_id TEXT,
  jd_text TEXT NOT NULL DEFAULT '',
  location TEXT,
  work_mode TEXT CHECK(work_mode IN ('remote','hybrid','onsite','unknown')),
  employment_type TEXT NOT NULL CHECK(employment_type IN ('intern','fulltime','contract','unknown')),
  currency TEXT,
  pay_min_minor INTEGER CHECK(pay_min_minor IS NULL OR pay_min_minor>=0),
  pay_max_minor INTEGER CHECK(pay_max_minor IS NULL OR pay_max_minor>=0),
  pay_period TEXT CHECK(pay_period IN ('month','year','hour','unknown')),
  posted_at TEXT,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','open','closed','expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(pay_max_minor IS NULL OR pay_min_minor IS NULL OR pay_max_minor>=pay_min_minor)
);
CREATE INDEX idx_jobs_company ON jobs(company_id);
CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id),
  name TEXT NOT NULL,
  role TEXT,
  linkedin_url TEXT UNIQUE,
  email_normalized TEXT UNIQUE,
  email_verified_at TEXT,
  evidence_note TEXT,
  source_url TEXT,
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK(suppressed IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_contacts_company ON contacts(company_id);
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  status TEXT NOT NULL DEFAULT 'saved' CHECK(status IN ('saved','shortlisted','applied','screening','interview','offer','rejected','withdrawn','closed')),
  resume_variant TEXT,
  applied_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  input_hash TEXT NOT NULL,
  score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
  status TEXT NOT NULL CHECK(status IN ('eligible','uncertain','ineligible')),
  detail_json TEXT NOT NULL CHECK(json_valid(detail_json)),
  created_at TEXT NOT NULL,
  UNIQUE(job_id,campaign_id,input_hash)
);
CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id),
  job_id TEXT REFERENCES jobs(id),
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  channel TEXT NOT NULL CHECK(channel IN ('linkedin','email')),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','invited','accepted','messaged','replied','declined','closed','suppressed')),
  followup_count INTEGER NOT NULL DEFAULT 0 CHECK(followup_count>=0),
  last_contact_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uniq_thread_job ON threads(contact_id,job_id,channel) WHERE job_id IS NOT NULL;
CREATE UNIQUE INDEX uniq_thread_general ON threads(contact_id,campaign_id,channel) WHERE job_id IS NULL;
CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  kind TEXT NOT NULL CHECK(kind IN ('connection_note','intro','referral','application','followup','thank_you')),
  subject TEXT,
  body TEXT NOT NULL,
  provider TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
  revision INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'editable' CHECK(status IN ('editable','approved','gmail_created','sent_confirmed','discarded')),
  approved_hash TEXT,
  approved_at TEXT,
  gmail_draft_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_drafts_thread ON drafts(thread_id,created_at);
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
  actor TEXT NOT NULL CHECK(actor IN ('user','system')),
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_events_entity ON events(entity_type,entity_id,created_at);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  thread_id TEXT REFERENCES threads(id),
  application_id TEXT REFERENCES applications(id),
  type TEXT NOT NULL CHECK(type IN ('review','check_acceptance','followup','interview','custom')),
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','cancelled')),
  unique_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(thread_id IS NOT NULL OR application_id IS NOT NULL)
);
CREATE INDEX idx_tasks_due ON tasks(status,due_at);
CREATE TABLE queue (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('sheet_sync','create_gmail_draft')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  dedupe_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','running','done','retry','failed','uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT NOT NULL,
  lease_until TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_queue_ready ON queue(state,next_run_at);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  updated_at TEXT NOT NULL
);
CREATE TABLE remote_refs (
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  last_hash TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(entity_type,entity_id,provider)
);
CREATE TABLE idempotency (
  key TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  status_code INTEGER,
  response_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
