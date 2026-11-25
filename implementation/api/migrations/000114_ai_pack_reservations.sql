CREATE TABLE ai_pack_reservations (
    reservation_id BIGINT PRIMARY KEY REFERENCES ai_usage_reservations(id) ON DELETE CASCADE,
    addon_instance_id BIGINT NOT NULL REFERENCES add_on_instances(id) ON DELETE CASCADE
);

CREATE INDEX ai_pack_reservations_addon ON ai_pack_reservations (addon_instance_id);
