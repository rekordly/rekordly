ALTER TABLE salary_setups
    ADD COLUMN employer_key text GENERATED ALWAYS AS (lower(btrim(coalesce(setup->>'employer_name', '')))) STORED,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    DROP CONSTRAINT salary_setups_pkey,
    ADD PRIMARY KEY (workspace_id, employer_key);
