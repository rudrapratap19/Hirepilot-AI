ALTER TABLE campaigns ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE claims ADD COLUMN kind TEXT NOT NULL DEFAULT 'general';
ALTER TABLE jobs ADD COLUMN requirements_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(requirements_json));
ALTER TABLE matches ADD COLUMN stale_at TEXT;
UPDATE matches SET stale_at=created_at;
CREATE UNIQUE INDEX current_match ON matches(job_id,campaign_id) WHERE stale_at IS NULL;
CREATE INDEX claims_verified ON claims(profile_id,verified);
CREATE INDEX match_history ON matches(job_id,campaign_id,created_at);
CREATE INDEX match_ranking ON matches(campaign_id,stale_at,score);
