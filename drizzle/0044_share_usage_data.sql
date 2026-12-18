-- "Share usage data" (docs/DECISIONS.md "Product analytics"): NULL until answered; the server sends events only when true.
ALTER TABLE user_settings ADD COLUMN share_usage_data BOOLEAN;
