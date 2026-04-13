-- Migration: Remove Keycloak ID from users table
-- Keycloak has been replaced with Auth.js (NextAuth v5).
-- The keycloak_id column was made nullable in 0010_native_auth.sql;
-- now that all users have been migrated to native auth we can drop it.

ALTER TABLE users DROP COLUMN IF EXISTS keycloak_id;
