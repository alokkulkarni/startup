-- Migration: Add AI token budget tracking to users table
-- Tracks monthly AI token consumption per user for plan enforcement.

ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_tokens_used_this_month integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_tokens_reset_at timestamptz;
