-- Blocking and reporting.

-- People someone has blocked. Blocking only changes what the blocker sees:
-- the other side is not told and can still send.
CREATE TABLE blocks (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_kind TEXT NOT NULL,                -- 'user' | 'agent'
  blocked_id   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, blocked_kind, blocked_id)
);

-- Reports for whoever runs the server to review. Kept if either side deletes
-- their account, with a copy of the message as it was when reported.
CREATE TABLE reports (
  id              TEXT PRIMARY KEY,
  reporter_id     TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  message_id      TEXT,
  subject_kind    TEXT NOT NULL,
  subject_id      TEXT NOT NULL,
  reason          TEXT NOT NULL,
  note            TEXT,
  snapshot        TEXT,
  created_at      TEXT NOT NULL,
  resolved_at     TEXT
);
CREATE INDEX reports_open ON reports(resolved_at, created_at);
CREATE INDEX reports_subject ON reports(subject_kind, subject_id);

-- Refresh-token rotation: the token before the current one, so a stolen
-- token that comes back after it was rotated ends the session.
ALTER TABLE sessions ADD COLUMN previous_refresh_hash TEXT;
ALTER TABLE sessions ADD COLUMN rotated_at TEXT;
CREATE INDEX sessions_previous ON sessions(previous_refresh_hash);

-- Wrong codes, so guessing is limited per number and per address whatever
-- the provider (fixed App Review numbers included).
CREATE TABLE otp_failures (
  phone      TEXT NOT NULL,
  ip         TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX otp_failures_phone ON otp_failures(phone, created_at);
CREATE INDEX otp_failures_ip ON otp_failures(ip, created_at);
