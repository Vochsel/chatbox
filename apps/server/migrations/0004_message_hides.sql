-- Messages sent while the recipient had blocked the sender. They stay hidden
-- from that person for good, even after an unblock, as on iMessage.
CREATE TABLE message_hides (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, message_id)
) WITHOUT ROWID;
CREATE INDEX message_hides_message ON message_hides(message_id);
