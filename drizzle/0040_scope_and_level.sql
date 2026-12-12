-- Scope and level (ios_app docs/scope-and-level-proposal.md): each collection is divided by level or by topic.
ALTER TABLE collections ADD COLUMN organized_by VARCHAR(8) NOT NULL DEFAULT 'topic' CHECK (organized_by IN ('level','topic'));
--> statement-breakpoint
UPDATE collections SET organized_by = 'level' WHERE slug = 'everyday-english';
--> statement-breakpoint
ALTER TABLE user_learning_scope ADD COLUMN sequential BOOLEAN NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE user_active_topics ADD COLUMN position SMALLINT CHECK (position >= 0);
--> statement-breakpoint
CREATE TABLE user_priority_topics (
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    topic_id UUID NOT NULL REFERENCES topics(id),
    PRIMARY KEY (user_id, topic_id)
);
--> statement-breakpoint
ALTER TABLE user_priority_topics ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_meaning_progress ADD COLUMN learned_level VARCHAR(2) CHECK (learned_level IN ('A1','A2','B1','B2','C1','C2'));
--> statement-breakpoint
ALTER TABLE user_meaning_progress ADD COLUMN declared_known BOOLEAN NOT NULL DEFAULT false;
