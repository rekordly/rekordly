ALTER TABLE service_jobs DROP CONSTRAINT service_jobs_status_check;
ALTER TABLE service_jobs ADD CONSTRAINT service_jobs_status_check
    CHECK (status IN ('open', 'in_progress', 'on_hold', 'completed', 'cancelled'));
ALTER TABLE service_jobs ADD COLUMN completed_at timestamptz;
UPDATE service_jobs SET completed_at = updated_at WHERE status = 'completed';
CREATE INDEX service_jobs_workspace_completed_idx ON service_jobs (workspace_id, completed_at)
    WHERE status = 'completed';
