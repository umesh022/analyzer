-- ============================================================
-- Auth Migration — Refresh Tokens + Audit Log
-- Idempotent: safe to run multiple times.
-- Run after schema.sql and schema_v2.sql.
-- ============================================================

-- ── refresh_tokens ────────────────────────────────────────────────────────────
-- Stores hashed refresh token per user/device session.
-- A user may have multiple active refresh tokens (multi-device).
-- Token value stored as a bcrypt hash — plaintext never persists.
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id              SERIAL        PRIMARY KEY,
    user_id         INT           NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash      VARCHAR(255)  NOT NULL UNIQUE,   -- bcrypt hash of the token
    -- Human-readable device hint (from User-Agent), not sensitive
    device_hint     VARCHAR(255),
    ip_address      INET,
    expires_at      TIMESTAMP     NOT NULL,
    revoked_at      TIMESTAMP,                       -- NULL = still valid
    revoke_reason   VARCHAR(100),                    -- 'logout', 'password_change', 'admin_revoke'
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW()
    -- No updated_at: rows are immutable; revocation writes revoked_at once.
);

CREATE INDEX IF NOT EXISTS idx_rt_user_id    ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_rt_expires_at ON refresh_tokens(expires_at);
-- Partial index: only active (non-revoked) tokens
CREATE INDEX IF NOT EXISTS idx_rt_active
    ON refresh_tokens(user_id, expires_at)
    WHERE revoked_at IS NULL;

-- ── auth_audit_log ────────────────────────────────────────────────────────────
-- Immutable security event log. Never update or delete rows.
CREATE TABLE IF NOT EXISTS auth_audit_log (
    id          BIGSERIAL     PRIMARY KEY,
    user_id     INT           REFERENCES users(id) ON DELETE SET NULL,
    email       VARCHAR(150),                        -- captured even if user deleted
    event       VARCHAR(50)   NOT NULL,              -- see CHECK below
    ip_address  INET,
    user_agent  TEXT,
    metadata    JSONB,                               -- extra context (role, endpoint…)
    created_at  TIMESTAMP     NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_audit_event CHECK (event IN (
        'register',
        'login_success',
        'login_failure',
        'logout',
        'token_refresh',
        'token_refresh_failure',
        'password_change',
        'password_reset_request',
        'account_locked',
        'access_denied'
    ))
);

CREATE INDEX IF NOT EXISTS idx_audit_user_id   ON auth_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_event     ON auth_audit_log(event);
CREATE INDEX IF NOT EXISTS idx_audit_created   ON auth_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_ip        ON auth_audit_log(ip_address);

-- ── Add login_attempts + locked_until to users (brute-force protection) ───────
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='users' AND column_name='login_attempts'
    ) THEN
        ALTER TABLE users ADD COLUMN login_attempts  INT       NOT NULL DEFAULT 0;
        ALTER TABLE users ADD COLUMN locked_until    TIMESTAMP;
        ALTER TABLE users ADD COLUMN last_login_at   TIMESTAMP;
        ALTER TABLE users ADD COLUMN last_login_ip   INET;
        ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMP;
    END IF;
END;
$$;

-- ── Cleanup job helper view: expired tokens older than 30 days ─────────────────
CREATE OR REPLACE VIEW v_expired_refresh_tokens AS
SELECT id, user_id, ip_address, expires_at, revoke_reason
FROM   refresh_tokens
WHERE  expires_at < NOW() - INTERVAL '30 days'
OR     (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '30 days');

-- ── Periodic cleanup: delete tokens that expired > 30 days ago ────────────────
-- Call this from a cron / pg_cron job:
--   DELETE FROM refresh_tokens
--   WHERE expires_at < NOW() - INTERVAL '30 days';
