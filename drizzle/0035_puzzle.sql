-- Puzzle challenge: turns earned by study days, graded attempts and picture pieces. Never SRS, LP or study evidence.
-- Picture sets, one a year; admins fill them in and release them. Pieces and order never change once released.
CREATE TABLE puzzle_sets (
    id VARCHAR(16) PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
    released_on DATE, -- NULL: draft; a future day schedules the release (UTC)
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE puzzle_pictures (
    set_id VARCHAR(16) NOT NULL REFERENCES puzzle_sets(id) ON DELETE CASCADE,
    picture SMALLINT NOT NULL CHECK (picture >= 1),
    pieces SMALLINT NOT NULL CHECK (pieces IN (5, 8, 10, 15)), -- the apps ship one cut per size
    piece_order JSONB NOT NULL CHECK (jsonb_typeof(piece_order) = 'array'), -- order pieces enter the tray, subject last
    image_url TEXT,
    names JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(names) = 'object'), -- by app language
    PRIMARY KEY (set_id, picture)
);
-- A turn has a row only once the learner opened its main screen.
CREATE TABLE puzzle_turns (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK (number >= 1),
    set_id VARCHAR(16) REFERENCES puzzle_sets(id), -- picture set its pieces go to; NULL: every set is complete, practice only
    opened_on DATE NOT NULL, -- last study day spent on opening this turn
    created_at TIMESTAMPTZ NOT NULL,
    first_ended_on DATE, -- day the first attempt ended; counting for the next turn starts here
    next_turn_days SMALLINT CHECK (next_turn_days >= 1), -- study days the next turn needs, fixed when counting starts
    CHECK ((first_ended_on IS NULL) = (next_turn_days IS NULL)),
    UNIQUE (user_id, number),
    UNIQUE (id, user_id)
);
-- plan and events are purgeable after retention; outcome and pieces are kept.
CREATE TABLE puzzle_attempts (
    id UUID PRIMARY KEY,
    turn_id UUID NOT NULL,
    user_id UUID NOT NULL,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('first','replay')),
    replay_grant VARCHAR(16) CHECK (replay_grant IN ('not_required','ad','ad_unavailable')),
    status VARCHAR(16) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','committed')),
    policy_version VARCHAR(40) NOT NULL,
    plan JSONB CHECK (jsonb_typeof(plan) = 'object'),
    issued_at TIMESTAMPTZ NOT NULL,
    committed_at TIMESTAMPTZ,
    events JSONB CHECK (jsonb_typeof(events) = 'array'),
    commit_request_sha256 CHAR(64),
    commit_response JSONB,
    outcome VARCHAR(16) CHECK (outcome IN ('out_of_hearts','cleared','wager_won','wager_lost')),
    pieces SMALLINT CHECK (pieces BETWEEN 0 AND 2),
    FOREIGN KEY (turn_id, user_id) REFERENCES puzzle_turns(id, user_id) ON DELETE CASCADE,
    CHECK ((kind = 'replay') = (replay_grant IS NOT NULL)),
    CHECK (status <> 'issued' OR plan IS NOT NULL),
    CHECK ((status = 'committed') = (committed_at IS NOT NULL AND commit_request_sha256 IS NOT NULL
       AND commit_response IS NOT NULL AND outcome IS NOT NULL AND pieces IS NOT NULL)),
    CHECK (kind = 'first' OR (outcome IN ('out_of_hearts','cleared') AND pieces <= 1) OR status = 'issued'),
    UNIQUE (turn_id, kind)
);
CREATE INDEX idx_puzzle_attempts_user ON puzzle_attempts(user_id);
-- Waiting pieces = sum(puzzle_attempts.pieces) minus these rows.
CREATE TABLE puzzle_placements (
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    set_id VARCHAR(16) NOT NULL REFERENCES puzzle_sets(id),
    picture SMALLINT NOT NULL CHECK (picture >= 1),
    piece SMALLINT NOT NULL CHECK (piece BETWEEN 0 AND 14),
    placed_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, set_id, picture, piece)
);
-- When a word was last asked in each kind of question.
CREATE TABLE puzzle_words (
    user_id UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    word_id UUID NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('match','stress','spelling','wager')),
    last_asked_turn INTEGER NOT NULL, -- puzzle_turns.number
    last_misspelling_id UUID REFERENCES word_misspellings(id) ON DELETE SET NULL,
    is_missed BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (user_id, word_id, kind)
);

CREATE FUNCTION forbid_puzzle_attempt_plan_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.plan IS NOT NULL AND NEW.plan IS DISTINCT FROM OLD.plan THEN
    RAISE EXCEPTION 'puzzle_attempts.plan is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER puzzle_attempts_plan_immutable
  BEFORE UPDATE OF plan ON puzzle_attempts
  FOR EACH ROW EXECUTE FUNCTION forbid_puzzle_attempt_plan_rewrite();

ALTER TABLE puzzle_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE puzzle_pictures ENABLE ROW LEVEL SECURITY;
ALTER TABLE puzzle_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE puzzle_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE puzzle_placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE puzzle_words ENABLE ROW LEVEL SECURITY;
