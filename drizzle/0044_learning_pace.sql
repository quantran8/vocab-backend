-- Per-learner pace for Daily sizing (docs/adaptive-pacing.md). Sums decay per session, so counts are not integers.
CREATE TABLE user_learning_pace (
    user_id UUID PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
    review_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (review_ms >= 0),
    review_count DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (review_count >= 0),
    new_ms DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (new_ms >= 0),
    new_count DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (new_count >= 0),
    recall_hits DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (recall_hits >= 0),
    recall_attempts DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (recall_attempts >= recall_hits),
    load_factor DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (load_factor > 0),
    reviews_per_new_word DOUBLE PRECISION CHECK (reviews_per_new_word >= 0),
    new_words_measured INTEGER NOT NULL DEFAULT 0 CHECK (new_words_measured >= 0),
    policy_version VARCHAR(40) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE user_learning_pace ENABLE ROW LEVEL SECURITY;

-- The learner's one-tap answer on the results screen; set once.
ALTER TABLE learning_sessions ADD COLUMN perceived_load VARCHAR(8)
    CHECK (perceived_load IN ('light','right','heavy'));
