-- WhatsApp-to-AI Bridge & free user-initiated wa.me phone linking

CREATE TABLE IF NOT EXISTS whatsapp_link_codes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    requested_phone TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS whatsapp_link_codes_active_idx
    ON whatsapp_link_codes (code)
    WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS whatsapp_inbound_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    provider_message_id TEXT NOT NULL UNIQUE,
    from_phone TEXT NOT NULL,
    user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    workspace_id BIGINT REFERENCES workspaces(id) ON DELETE SET NULL,
    message_text TEXT NOT NULL DEFAULT '',
    action_taken TEXT NOT NULL DEFAULT '',
    reply_text TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_whatsapp_phone_idx
    ON users (whatsapp_phone)
    WHERE whatsapp_phone <> '';
