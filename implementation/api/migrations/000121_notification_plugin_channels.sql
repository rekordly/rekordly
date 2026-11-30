-- Notification Plugin Layer: multi-channel outbox (in_app, push, email, whatsapp),
-- Web/Mobile push endpoints, per-channel delivery tracking, and user WhatsApp phone.

ALTER TABLE notification_preferences DROP CONSTRAINT IF EXISTS notif_pref_channel_check;
ALTER TABLE notification_preferences ADD CONSTRAINT notif_pref_channel_check
    CHECK (channel IN ('in_app', 'push', 'email', 'whatsapp'));

ALTER TABLE notification_outbox
    ADD COLUMN IF NOT EXISTS channels TEXT[] NOT NULL DEFAULT ARRAY['in_app']::TEXT[],
    ADD COLUMN IF NOT EXISTS external_recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS whatsapp_template TEXT NOT NULL DEFAULT '';

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS user_push_endpoints (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id BIGINT REFERENCES workspaces(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CONSTRAINT user_push_platform_check CHECK (platform IN ('web', 'android', 'ios')),
    provider TEXT NOT NULL DEFAULT 'fcm' CONSTRAINT user_push_provider_check CHECK (provider IN ('fcm', 'webpush', 'apns')),
    endpoint_or_token TEXT NOT NULL,
    p256dh_key TEXT NOT NULL DEFAULT '',
    auth_secret TEXT NOT NULL DEFAULT '',
    device_label TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT user_push_endpoints_user_token_uidx UNIQUE (user_id, endpoint_or_token)
);

CREATE INDEX IF NOT EXISTS user_push_endpoints_active_user_idx
    ON user_push_endpoints (user_id)
    WHERE is_active = true;

CREATE TABLE IF NOT EXISTS notification_deliveries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    outbox_id BIGINT NOT NULL REFERENCES notification_outbox(id) ON DELETE CASCADE,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    recipient_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    recipient_address TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL CONSTRAINT notif_delivery_channel_check CHECK (channel IN ('in_app', 'push', 'email', 'whatsapp')),
    status TEXT NOT NULL DEFAULT 'pending' CONSTRAINT notif_delivery_status_check CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
    provider TEXT NOT NULL DEFAULT '',
    provider_message_id TEXT NOT NULL DEFAULT '',
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_error TEXT NOT NULL DEFAULT '',
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notif_deliveries_pending_idx
    ON notification_deliveries (next_attempt_at, id)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS notif_deliveries_outbox_idx
    ON notification_deliveries (outbox_id);
