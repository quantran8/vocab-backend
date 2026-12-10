-- Pre-launch waitlist from the landing page (docs/FRONTEND_FLOW.md §21).
CREATE TABLE waitlist_signups (
    id UUID PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
    locale VARCHAR(16),
    platform VARCHAR(16) CHECK (platform IN ('ios','android')),
    utm_source VARCHAR(100),
    utm_medium VARCHAR(100),
    utm_campaign VARCHAR(100),
    utm_term VARCHAR(100),
    utm_content VARCHAR(100),
    referrer VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX idx_waitlist_signups_created ON waitlist_signups (created_at);
--> statement-breakpoint
ALTER TABLE waitlist_signups ENABLE ROW LEVEL SECURITY;
