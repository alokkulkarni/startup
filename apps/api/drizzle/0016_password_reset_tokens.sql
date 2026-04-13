-- Migration: Create password_reset_tokens table
-- Stores short-lived, single-use tokens for email password reset flows.
-- Raw tokens are never stored — only their SHA-256 hashes.

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text        NOT NULL UNIQUE,  -- SHA-256 of the raw token
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_hash_idx ON password_reset_tokens (token_hash);
CREATE        INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id);
