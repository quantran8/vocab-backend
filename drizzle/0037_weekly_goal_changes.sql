-- Each change of weekly_session_goal, so a past week is judged by the goal it had (docs/FRONTEND_FLOW.md §17).
CREATE TABLE weekly_goal_changes (
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    changed_at TIMESTAMPTZ NOT NULL,
    from_goal SMALLINT NOT NULL,
    to_goal SMALLINT NOT NULL,
    PRIMARY KEY (user_id, changed_at)
);

-- The API sets updated_at from its clock on every settings write.
CREATE FUNCTION record_weekly_goal_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO weekly_goal_changes (user_id, changed_at, from_goal, to_goal)
  VALUES (NEW.user_id, NEW.updated_at, OLD.weekly_session_goal, NEW.weekly_session_goal)
  ON CONFLICT (user_id, changed_at) DO UPDATE SET to_goal = EXCLUDED.to_goal;
  RETURN NULL;
END $$;

CREATE TRIGGER user_settings_weekly_goal_history
AFTER UPDATE OF weekly_session_goal ON user_settings
FOR EACH ROW WHEN (OLD.weekly_session_goal IS DISTINCT FROM NEW.weekly_session_goal)
EXECUTE FUNCTION record_weekly_goal_change();

ALTER TABLE weekly_goal_changes ENABLE ROW LEVEL SECURITY;
