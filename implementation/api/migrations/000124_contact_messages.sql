-- Messages sent from the public contact page (rekordly.app/contact).
-- Not tied to a workspace: the sender may not have an account yet.

CREATE TABLE IF NOT EXISTS contact_messages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    email TEXT NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
    message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000),
    source TEXT NOT NULL DEFAULT 'contact_page',
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'replied', 'spam')),
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contact_messages_status_created_idx
    ON contact_messages (status, created_at DESC);
