-- Integrity fixes from the normalization review: docs/DECISIONS.md "Locale and language codes".

-- A row's user_id must be its session's owner.
ALTER TABLE memory_observations DROP CONSTRAINT memory_observations_session_id_fkey;
ALTER TABLE memory_observations ADD FOREIGN KEY (session_id, user_id) REFERENCES learning_sessions(id, user_id);
ALTER TABLE learning_point_awards DROP CONSTRAINT learning_point_awards_session_id_fkey;
ALTER TABLE learning_point_awards ADD FOREIGN KEY (session_id, user_id) REFERENCES learning_sessions(id, user_id);

-- A placed piece belongs to a picture that exists.
ALTER TABLE puzzle_placements DROP CONSTRAINT puzzle_placements_set_id_fkey;
ALTER TABLE puzzle_placements ADD FOREIGN KEY (set_id, picture) REFERENCES puzzle_pictures(set_id, picture);

-- The last misspelling asked is one of this word's.
ALTER TABLE word_misspellings ADD UNIQUE (id, word_id);
ALTER TABLE puzzle_words DROP CONSTRAINT puzzle_words_last_misspelling_id_fkey;
ALTER TABLE puzzle_words ADD FOREIGN KEY (last_misspelling_id, word_id) REFERENCES word_misspellings(id, word_id) ON DELETE SET NULL (last_misspelling_id);

-- Replaced by sense_tier (0030).
ALTER TABLE meanings DROP COLUMN popularity;

-- Known codes; adding a locale or language is an INSERT in a migration.
CREATE TABLE locales (code VARCHAR(32) PRIMARY KEY);
CREATE TABLE languages (code VARCHAR(16) PRIMARY KEY);
ALTER TABLE locales ENABLE ROW LEVEL SECURITY;
ALTER TABLE languages ENABLE ROW LEVEL SECURITY;
INSERT INTO locales (code) VALUES
    ('vi-VN'), ('en-US'), ('en-GB'), ('zh-CN'), ('zh-TW'), ('ja-JP'), ('ko-KR'),
    ('th-TH'), ('id-ID'), ('hi-IN'), ('ar-SA'), ('es-MX'), ('pt-BR');
INSERT INTO languages (code) VALUES ('en');

ALTER TABLE user_settings
    ADD FOREIGN KEY (learning_language) REFERENCES languages(code),
    ADD FOREIGN KEY (explanation_locale) REFERENCES locales(code),
    ADD FOREIGN KEY (ui_locale) REFERENCES locales(code);
ALTER TABLE words ADD FOREIGN KEY (language) REFERENCES languages(code);
ALTER TABLE lexical_drafts
    ADD FOREIGN KEY (language) REFERENCES languages(code),
    ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE collection_localizations ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE topic_localizations ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE pronunciations ADD FOREIGN KEY (accent_locale) REFERENCES locales(code);
ALTER TABLE meaning_localizations ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE example_localizations ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE meaning_publications ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE user_meaning_overrides ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE practice_item_localizations ADD FOREIGN KEY (locale) REFERENCES locales(code);
ALTER TABLE challenge_chapters ADD FOREIGN KEY (explanation_locale) REFERENCES locales(code);
ALTER TABLE content_reports ADD FOREIGN KEY (explanation_locale) REFERENCES locales(code);
