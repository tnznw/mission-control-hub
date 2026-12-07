-- Live sessions (2026-11-24): what each of a person's open Claude Code sessions is doing, for the
-- cards on their page of sessions waiting for them. Sent by mc's hooks, only when the person has
-- switched it on (`mc config live on`). One row per session, replaced by each update; an update
-- older than the stored one (seq, the laptop's clock in ms) is ignored, so updates arriving out of
-- order never wind a session back. `detail` (Claude's last message, a permission request or a
-- question box) is kept only while it is the session's state, and an ended session keeps none.
-- `cwd` is the session's folder on their laptop, for "Open in VS Code"; it goes with the row.
-- Rows not heard from in three days are deleted.
CREATE TABLE IF NOT EXISTS live (
  person_id  UUID    NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  session_id TEXT    NOT NULL,
  project    TEXT    NOT NULL,
  cwd        TEXT    NOT NULL,
  state      TEXT    NOT NULL CHECK (state IN ('working', 'waiting', 'permission', 'question', 'ended')),
  detail     JSONB,
  request_id TEXT,              -- the pending permission request, when state = permission
  decision   TEXT CHECK (decision IN ('allow', 'deny')),
  since      BIGINT  NOT NULL,  -- when this state began (epoch seconds)
  seq        BIGINT  NOT NULL,
  updated_at BIGINT  NOT NULL,  -- the app's clock, for pruning
  PRIMARY KEY (person_id, session_id)
);
CREATE INDEX IF NOT EXISTS live_updated ON live (updated_at);
