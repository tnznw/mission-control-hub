-- Live sessions: `closed`, set by the person on their page with Done (2026-11-24). A session they
-- have finished with but left open leaves their list of sessions waiting; its detail is cleared,
-- and the laptop's next update (using it again) opens it again.
ALTER TABLE live DROP CONSTRAINT IF EXISTS live_state_check;
ALTER TABLE live ADD CONSTRAINT live_state_check CHECK (state IN ('working', 'waiting', 'permission', 'question', 'ended', 'closed'));
