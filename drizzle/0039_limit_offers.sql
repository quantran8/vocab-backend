-- The yearly offer a free learner gets once they run out of new words (docs/DECISIONS.md, Limit offer).
CREATE TABLE limit_offers (
    user_id UUID PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at >= started_at)
);
--> statement-breakpoint
ALTER TABLE limit_offers ENABLE ROW LEVEL SECURITY;
