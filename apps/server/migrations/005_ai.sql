CREATE TABLE ai_requests(id TEXT PRIMARY KEY, request_key TEXT UNIQUE,request_hash TEXT,context_hash TEXT,task TEXT,provider TEXT,model TEXT,state TEXT,result_json TEXT,created_at TEXT);
CREATE TABLE ai_usage(day TEXT PRIMARY KEY,calls INTEGER NOT NULL);
CREATE INDEX ai_cache ON ai_requests(context_hash,state,created_at);
