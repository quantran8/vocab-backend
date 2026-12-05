-- Daily challenge content: syllables, stress and common misspellings per word.
ALTER TABLE words
    ADD COLUMN syllables JSONB, -- cut by spelling; NULL: no data yet
    ADD COLUMN stressed_index SMALLINT, -- from 0; NULL: one syllable, or no single fixed stress
    ADD CHECK (jsonb_typeof(syllables) = 'array' AND jsonb_array_length(syllables) >= 1),
    ADD CHECK (stressed_index IS NULL OR (syllables IS NOT NULL AND stressed_index >= 0 AND stressed_index < jsonb_array_length(syllables)));

CREATE TABLE word_misspellings (
    id UUID PRIMARY KEY,
    word_id UUID NOT NULL REFERENCES words(id) ON DELETE CASCADE,
    shown TEXT NOT NULL,
    wrong_index SMALLINT NOT NULL CHECK (wrong_index >= 0 AND wrong_index < char_length(shown)),
    correct_fix VARCHAR(1) NOT NULL, -- '' deletes the wrong letter
    decoys JSONB NOT NULL CHECK (jsonb_typeof(decoys) = 'array' AND jsonb_array_length(decoys) = 2),
    UNIQUE (word_id, shown)
);

-- Clients never reach this table directly; the API runs as the owner.
ALTER TABLE word_misspellings ENABLE ROW LEVEL SECURITY;
