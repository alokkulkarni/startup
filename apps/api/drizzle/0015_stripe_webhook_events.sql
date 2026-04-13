-- Migration: Create stripe_webhook_events table
-- Provides idempotency for Stripe webhook processing — prevents duplicate
-- handling of the same event if Stripe delivers it more than once.

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id text        NOT NULL UNIQUE,
  event_type      text        NOT NULL,
  status          text        NOT NULL DEFAULT 'processed',  -- 'processed' | 'failed'
  error_message   text,
  processed_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS stripe_webhook_events_event_id_idx ON stripe_webhook_events (stripe_event_id);
