-- Mission Control for anyone (mission-control/docs/SHELL.md). One row per person; everything else
-- hangs off a person and is only ever read or written through that person's own tokens.
CREATE TABLE IF NOT EXISTS people (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Invites are made on the server (dist/admin.js) and claimed once on /join. Only a hash is kept.
CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  person_id UUID
);

-- 'laptop' tokens push from mc; 'page' tokens open the person's page in a browser. Hashes only.
CREATE TABLE IF NOT EXISTS tokens (
  id BIGSERIAL PRIMARY KEY,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('laptop', 'page')),
  hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  hint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS tokens_person ON tokens (person_id);

-- Each project as the person's mc last sent it (PROJECT.md frontmatter and body). The files on their
-- laptop are the truth; this is a copy the next push rebuilds. Never deleted by a push: a project
-- missing from one is marked missing.
CREATE TABLE IF NOT EXISTS projects (
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  data JSONB NOT NULL,
  missing BOOLEAN NOT NULL DEFAULT FALSE,
  indexed_at BIGINT NOT NULL, -- epoch seconds
  PRIMARY KEY (person_id, id)
);

-- Raw Claude Code session events. Hours are worked out from these when asked (src/shared/time.ts),
-- never stored.
CREATE TABLE IF NOT EXISTS events (
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  session TEXT NOT NULL,
  project TEXT NOT NULL,
  kind TEXT NOT NULL,
  ts BIGINT NOT NULL,
  cwd TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (person_id, id)
);
CREATE INDEX IF NOT EXISTS events_person_ts ON events (person_id, ts);

-- Raw token counts per Claude response, kept for an API-value view later. Never dollars.
CREATE TABLE IF NOT EXISTS usage_rows (
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  ts BIGINT NOT NULL,
  row JSONB NOT NULL,
  PRIMARY KEY (person_id, id)
);

-- What a project's session reported up (mc report flag|question|note), shown under "Needs you".
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  project TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('flag', 'question', 'note')),
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL, -- epoch seconds
  done_at BIGINT
);
CREATE INDEX IF NOT EXISTS messages_person_open ON messages (person_id, done_at);
