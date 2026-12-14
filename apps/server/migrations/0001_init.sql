-- Chatbox schema. Times are ISO-8601 strings; ids are prefixed, time-sortable.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  phone         TEXT NOT NULL UNIQUE,
  name          TEXT,
  avatar_media_id TEXT,
  -- Null for a number someone messaged that has not signed up yet.
  registered_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash TEXT NOT NULL UNIQUE,
  device_name  TEXT,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

-- One pending code per phone, for the console provider and test numbers.
CREATE TABLE otp_codes (
  phone      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);

-- Every code request, for rate limiting.
CREATE TABLE otp_requests (
  phone      TEXT NOT NULL,
  ip         TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX otp_requests_phone ON otp_requests(phone, created_at);
CREATE INDEX otp_requests_ip ON otp_requests(ip, created_at);

CREATE TABLE agents (
  id              TEXT PRIMARY KEY,
  handle          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name            TEXT NOT NULL,
  description     TEXT,
  avatar_media_id TEXT,
  owner_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  webhook_url     TEXT,
  webhook_secret  TEXT NOT NULL,
  public          INTEGER NOT NULL DEFAULT 0,
  group_trigger   TEXT NOT NULL DEFAULT 'mentions',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX agents_owner ON agents(owner_user_id);

CREATE TABLE api_keys (
  id           TEXT PRIMARY KEY,
  agent_id     TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX api_keys_agent ON api_keys(agent_id);

CREATE TABLE conversations (
  id               TEXT PRIMARY KEY,
  type             TEXT NOT NULL,             -- 'direct' | 'group'
  -- For direct conversations: the two participants, sorted, so there is one.
  direct_key       TEXT UNIQUE,
  name             TEXT,
  photo_media_id   TEXT,
  created_by_kind  TEXT NOT NULL,
  created_by_id    TEXT NOT NULL,
  max_agent_streak INTEGER NOT NULL DEFAULT 10,
  agent_streak     INTEGER NOT NULL DEFAULT 0,
  last_message_id  TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE TABLE participants (
  conversation_id      TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL,          -- 'user' | 'agent'
  participant_id       TEXT NOT NULL,
  role                 TEXT NOT NULL DEFAULT 'member',
  joined_at            TEXT NOT NULL,
  left_at              TEXT,
  last_read_message_id TEXT,
  last_read_at         TEXT,
  -- Per-person settings.
  pinned               INTEGER NOT NULL DEFAULT 0,
  muted_until          TEXT,
  -- The person deleted the conversation from their list; messages after this show it again.
  hidden_before        TEXT,
  -- Agents only: override of the agent's group_trigger in this conversation.
  agent_trigger        TEXT,
  PRIMARY KEY (conversation_id, kind, participant_id)
);
CREATE INDEX participants_member ON participants(kind, participant_id);

CREATE TABLE messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_kind     TEXT NOT NULL,
  sender_id       TEXT NOT NULL,
  text            TEXT,
  attachments     TEXT NOT NULL DEFAULT '[]',  -- JSON array of media ids
  reply_to_id     TEXT,
  effect          TEXT,
  mentions        TEXT NOT NULL DEFAULT '[]',  -- JSON array of {kind, id}
  client_id       TEXT,
  metadata        TEXT,
  streaming       INTEGER NOT NULL DEFAULT 0,
  edited_at       TEXT,
  edit_count      INTEGER NOT NULL DEFAULT 0,
  unsent_at       TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX messages_conversation ON messages(conversation_id, id);
CREATE UNIQUE INDEX messages_client_id ON messages(sender_kind, sender_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  actor_kind TEXT NOT NULL,
  actor_id   TEXT NOT NULL,
  type       TEXT NOT NULL,                  -- tapback name or 'emoji'
  emoji      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, actor_kind, actor_id, type, emoji)
);

CREATE TABLE media (
  id           TEXT PRIMARY KEY,
  owner_kind   TEXT NOT NULL,
  owner_id     TEXT NOT NULL,
  r2_key       TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  filename     TEXT,
  width        INTEGER,
  height       INTEGER,
  duration_ms  INTEGER,
  waveform     TEXT,
  voice_note   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL
);

CREATE TABLE push_tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX push_tokens_user ON push_tokens(user_id);
