-- AI Chat Conversations, Messages, Draft Revisioning & Domain Classification Metadata
-- Coordinated after 000112_paystack_recurring_billing.sql

CREATE TABLE IF NOT EXISTS ai_conversations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New conversation',
    status TEXT NOT NULL DEFAULT 'active'
        CONSTRAINT ai_conversations_status_check CHECK (status IN ('active', 'archived')),
    active_draft_id BIGINT REFERENCES ai_drafts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_conversations_ws_user_idx
    ON ai_conversations (workspace_id, user_id, updated_at DESC, id DESC);

ALTER TABLE ai_drafts
    ADD COLUMN IF NOT EXISTS conversation_id BIGINT REFERENCES ai_conversations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS supplier_name TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS category_path TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS matched_module TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS assistant_summary TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS clarification_question TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS ai_drafts_ws_conv_idx
    ON ai_drafts (workspace_id, conversation_id, id DESC)
    WHERE conversation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ai_messages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    role TEXT NOT NULL
        CONSTRAINT ai_messages_role_check CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL DEFAULT '',
    ai_request_id BIGINT REFERENCES ai_requests(id) ON DELETE SET NULL,
    ai_draft_id BIGINT REFERENCES ai_drafts(id) ON DELETE SET NULL,
    draft_revision INTEGER,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_messages_conv_idx
    ON ai_messages (workspace_id, conversation_id, id ASC);
