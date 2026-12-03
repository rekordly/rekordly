-- Isolated Platform Admin Accounts & Sessions (completely separate from customer users)

CREATE TABLE IF NOT EXISTS platform_admins (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'super_admin'
        CONSTRAINT platform_admins_role_check CHECK (role IN ('super_admin', 'support', 'ops')),
    password_hash TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_admin_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id BIGINT NOT NULL REFERENCES platform_admins(id) ON DELETE CASCADE,
    token_digest BYTEA NOT NULL UNIQUE,
    csrf_token TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_admin_sessions_admin_idx
    ON platform_admin_sessions (admin_id, expires_at DESC);

ALTER TABLE platform_admin_audit_logs
    ADD COLUMN IF NOT EXISTS actor_admin_id BIGINT REFERENCES platform_admins(id) ON DELETE SET NULL;

ALTER TABLE platform_contact_settings
    ADD COLUMN IF NOT EXISTS updated_by_admin_id BIGINT REFERENCES platform_admins(id) ON DELETE SET NULL;
