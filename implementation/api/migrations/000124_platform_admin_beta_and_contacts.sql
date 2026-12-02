-- Platform Super-Admin Portal, Beta Waitlist, Contact Details & Contact Inquiries

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS disabled_reason TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS users_platform_admin_idx
    ON users (id) WHERE is_platform_admin = true;

CREATE TABLE IF NOT EXISTS beta_waitlist_entries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    business_name TEXT NOT NULL DEFAULT '',
    use_case TEXT NOT NULL DEFAULT 'business',
    status TEXT NOT NULL DEFAULT 'pending' CONSTRAINT beta_waitlist_status_check CHECK (status IN ('pending', 'invited', 'joined', 'rejected')),
    notes TEXT NOT NULL DEFAULT '',
    invited_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS beta_waitlist_status_idx
    ON beta_waitlist_entries (status, created_at DESC);

CREATE TABLE IF NOT EXISTS contact_inquiries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'website',
    status TEXT NOT NULL DEFAULT 'new' CONSTRAINT contact_inquiry_status_check CHECK (status IN ('new', 'in_progress', 'resolved', 'spam')),
    admin_notes TEXT NOT NULL DEFAULT '',
    assigned_to_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contact_inquiries_status_idx
    ON contact_inquiries (status, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_contact_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    support_email TEXT NOT NULL DEFAULT 'support@rekordly.com',
    sales_email TEXT NOT NULL DEFAULT 'sales@rekordly.com',
    support_phone TEXT NOT NULL DEFAULT '',
    whatsapp_number TEXT NOT NULL DEFAULT '',
    office_address TEXT NOT NULL DEFAULT '',
    business_hours TEXT NOT NULL DEFAULT 'Mon–Fri, 9:00 AM – 6:00 PM WAT',
    twitter_url TEXT NOT NULL DEFAULT '',
    instagram_url TEXT NOT NULL DEFAULT '',
    linkedin_url TEXT NOT NULL DEFAULT '',
    updated_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_contact_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_admin_audit_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_admin_audit_logs_created_idx
    ON platform_admin_audit_logs (created_at DESC);
