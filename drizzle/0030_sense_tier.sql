ALTER TABLE meanings ADD COLUMN sense_tier VARCHAR(16);
ALTER TABLE meanings ADD CONSTRAINT meanings_sense_tier_check CHECK (sense_tier IN ('core','common','peripheral'));
ALTER TABLE user_settings ADD COLUMN expand_known_words BOOLEAN NOT NULL DEFAULT true;
