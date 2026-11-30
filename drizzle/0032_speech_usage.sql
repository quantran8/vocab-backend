-- Premium speech quota: seconds Azure scored per take, kept past the receipts' 72 hours.
CREATE TABLE speech_usage (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    seconds INTEGER NOT NULL CHECK (seconds > 0),
    used_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_speech_usage_user ON speech_usage (user_id, used_at);

-- Clients never reach this table directly; the API runs as the owner.
ALTER TABLE speech_usage ENABLE ROW LEVEL SECURITY;
