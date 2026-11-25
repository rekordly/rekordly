-- Add role descriptions for custom & built-in roles, and link payroll staff_members
-- to workspace memberships / invitations ("Give app access").
ALTER TABLE roles
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

ALTER TABLE staff_members
    ADD COLUMN IF NOT EXISTS membership_id BIGINT REFERENCES memberships(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS staff_members_membership_id_idx
    ON staff_members (membership_id)
    WHERE membership_id IS NOT NULL;

ALTER TABLE invitations
    ADD COLUMN IF NOT EXISTS staff_member_id BIGINT REFERENCES staff_members(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS invitations_staff_member_id_idx
    ON invitations (staff_member_id)
    WHERE staff_member_id IS NOT NULL;
