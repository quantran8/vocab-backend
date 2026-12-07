-- Only rows the hourly purge still has to clear (docs/scalability-review.md §4, item 7).
CREATE INDEX idx_sessions_unpurged_committed ON learning_sessions(committed_at) WHERE plan IS NOT NULL AND status = 'committed';
--> statement-breakpoint
CREATE INDEX idx_sessions_unpurged_expired ON learning_sessions(expires_at) WHERE plan IS NOT NULL AND status = 'expired';
--> statement-breakpoint
-- Background job retries; a success deletes the row (docs/scalability-review.md §4, item 10).
CREATE TABLE job_failures (
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('translation', 'audio')),
    job_key TEXT NOT NULL,
    attempts INTEGER NOT NULL CHECK (attempts > 0),
    next_attempt_at TIMESTAMPTZ NOT NULL,
    last_error TEXT NOT NULL,
    failed_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (kind, job_key)
);
--> statement-breakpoint
ALTER TABLE job_failures ENABLE ROW LEVEL SECURITY;
