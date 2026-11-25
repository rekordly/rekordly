CREATE TABLE paystack_billing_plans (
    plan_version_id BIGINT PRIMARY KEY REFERENCES plan_versions(id) ON DELETE RESTRICT,
    provider_plan_code TEXT NOT NULL UNIQUE CHECK (provider_plan_code LIKE 'PLN\_%' ESCAPE '\'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE paystack_billing_subscriptions (
    provider_subscription_code TEXT PRIMARY KEY CHECK (provider_subscription_code LIKE 'SUB\_%' ESCAPE '\'),
    subscription_id BIGINT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
    checkout_intent_id BIGINT NOT NULL UNIQUE REFERENCES checkout_intents(id) ON DELETE RESTRICT,
    provider_plan_code TEXT NOT NULL REFERENCES paystack_billing_plans(provider_plan_code) ON DELETE RESTRICT,
    provider_customer_code TEXT NOT NULL CHECK (provider_customer_code LIKE 'CUS\_%' ESCAPE '\'),
    replaced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX paystack_billing_subscriptions_current
    ON paystack_billing_subscriptions (subscription_id)
    WHERE replaced_at IS NULL;

CREATE TABLE paystack_recurring_checkouts (
    checkout_intent_id BIGINT PRIMARY KEY REFERENCES checkout_intents(id) ON DELETE CASCADE,
    provider_plan_code TEXT NOT NULL REFERENCES paystack_billing_plans(provider_plan_code) ON DELETE RESTRICT
);
