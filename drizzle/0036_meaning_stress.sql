-- Stress belongs to how a Meaning is said (impact: noun ˈim·pact, verb im·ˈpact), not to the Word.
ALTER TABLE pronunciations ADD COLUMN stressed_index SMALLINT CHECK (stressed_index >= 0);
ALTER TABLE words DROP COLUMN stressed_index;
