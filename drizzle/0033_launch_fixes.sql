-- App Store: a payload about an older paid period must not change a newer one.
ALTER TABLE user_entitlements ADD COLUMN purchased_at TIMESTAMPTZ;
-- Finds a refund of the exact transaction when an older payload of it is sent again.
ALTER TABLE appstore_notifications ADD COLUMN transaction_id TEXT;
CREATE INDEX idx_appstore_notifications_transaction ON appstore_notifications (transaction_id, signed_at) WHERE transaction_id IS NOT NULL;

-- Daily looks up the topics of every due Meaning, and the Meanings of every known Word.
CREATE INDEX idx_topic_meanings_meaning ON topic_meanings (meaning_id);
CREATE INDEX idx_meanings_type ON meanings (type_id);

-- Foreign keys checked once per session row when an account is deleted.
CREATE INDEX idx_progress_learned_session ON user_meaning_progress (learned_session_id);
CREATE INDEX idx_learning_point_awards_session ON learning_point_awards (session_id);
