-- Migration: Create audit_logs table
-- Stores an immutable log of API activity for security and compliance.
-- Written by the onResponse hook in apps/api/src/middleware/audit.ts.

CREATE TABLE IF NOT EXISTS audit_logs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        REFERENCES users(id) ON DELETE SET NULL,
  action      text        NOT NULL,        -- e.g. "GET /api/v1/projects"
  method      text        NOT NULL,
  route       text        NOT NULL,
  status_code integer     NOT NULL,
  ip          text,
  request_id  text,
  duration_ms integer,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_user_idx    ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at);
