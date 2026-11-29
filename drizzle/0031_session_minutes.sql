-- Auto mode (session length) or fixed mode (new words per session): exactly one is set. Existing rows keep their goal.
ALTER TABLE user_settings ADD COLUMN session_minutes SMALLINT CHECK (session_minutes IN (5, 10, 15));
ALTER TABLE user_settings ALTER COLUMN daily_new_word_goal DROP NOT NULL;
ALTER TABLE user_settings ADD CHECK ((daily_new_word_goal IS NULL) <> (session_minutes IS NULL));
