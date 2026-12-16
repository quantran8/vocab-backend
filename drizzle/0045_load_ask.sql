-- When a Daily's results asked how heavy it felt (docs/adaptive-pacing.md §4); null when they didn't.
ALTER TABLE learning_sessions ADD COLUMN load_asked_at TIMESTAMPTZ;
