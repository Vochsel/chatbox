-- A push token belongs to the sign-in session that registered it, so ending
-- that session (sign-out, or a stolen refresh token) stops its notifications.
ALTER TABLE push_tokens ADD COLUMN session_id TEXT;
CREATE INDEX push_tokens_session ON push_tokens(session_id);
