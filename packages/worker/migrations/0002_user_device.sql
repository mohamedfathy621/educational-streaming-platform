-- The phone the account is linked to. NULL until the user's first login.
ALTER TABLE users ADD COLUMN device_id TEXT;
