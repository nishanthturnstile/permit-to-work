-- Retain the existing inbox and delivery receipts. Revision holds the version
-- of the referenced vehicle or Daily Work Permit.
ALTER TABLE daily_notifications
  ALTER COLUMN permit_id DROP NOT NULL,
  ADD COLUMN vehicle_id uuid REFERENCES vehicle_permits(id) ON DELETE CASCADE,
  ADD CONSTRAINT notification_subject CHECK (num_nonnulls(permit_id, vehicle_id) = 1);
CREATE UNIQUE INDEX vehicle_notification_event ON daily_notifications(employee_id, vehicle_id, event_id)
  WHERE vehicle_id IS NOT NULL;
CREATE INDEX vehicle_notification_subject ON daily_notifications(vehicle_id, revision)
  WHERE vehicle_id IS NOT NULL;
