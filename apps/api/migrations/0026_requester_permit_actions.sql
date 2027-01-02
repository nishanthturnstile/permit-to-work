ALTER TABLE daily_permit_revisions DROP CONSTRAINT daily_permit_revisions_status_check;
--> statement-breakpoint
ALTER TABLE daily_permit_revisions ADD CONSTRAINT daily_permit_revisions_status_check
  CHECK (status IN ('area_owner', 'safety', 'returned', 'recalled', 'rejected', 'approved', 'legacy_hold', 'closed', 'held', 'revoked', 'cancelled'));
--> statement-breakpoint
ALTER TABLE daily_permit_decisions DROP CONSTRAINT daily_permit_decisions_stage_action_check;
--> statement-breakpoint
ALTER TABLE daily_permit_decisions ADD CONSTRAINT daily_permit_decisions_stage_action_check
  CHECK (
    (stage IN ('area_owner', 'safety') AND action IN ('approve', 'return', 'reject'))
    OR (stage = 'hold' AND action = 'hold')
    OR (stage = 'intervention' AND action IN ('reject', 'cancel'))
    OR (stage = 'requester_recall' AND action = 'recall')
    OR (stage = 'requester_cancel' AND action = 'cancel')
  );
--> statement-breakpoint
CREATE TABLE vehicle_permit_submissions (
  vehicle_id uuid NOT NULL REFERENCES vehicle_permits(id) ON DELETE CASCADE,
  version integer NOT NULL,
  plant_id uuid NOT NULL REFERENCES organization_units(id),
  security_id uuid REFERENCES company_users(id),
  safety_id uuid REFERENCES company_users(id),
  submitted_at timestamptz NOT NULL,
  status text NOT NULL,
  content jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  verification jsonb,
  PRIMARY KEY (vehicle_id, version)
);
--> statement-breakpoint
INSERT INTO vehicle_permit_submissions
  (vehicle_id, version, plant_id, security_id, safety_id, submitted_at, status, content, snapshot, verification)
SELECT p.id, s.version, p.plant_id, p.security_id, p.safety_id, s.occurred_at, p.status,
  CASE WHEN v.version IS NULL THEN p.content ELSE
    p.content || '{"arrival":{"registration":"","driver":"","licence":"","licenceUntil":"","registrationRecord":"","insurance":"","insuranceUntil":"","pollution":"","pollutionUntil":"","load":"","rating":"","notes":"","checks":{"identity":false,"documents":false,"condition":false,"lifting":false,"capacity":false}}}'::jsonb END,
  p.snapshot, CASE WHEN v.version IS NOT NULL THEN p.content->'arrival' END
FROM vehicle_permits p
JOIN LATERAL (
  SELECT version, occurred_at FROM vehicle_events
  WHERE vehicle_id = p.id AND action = 'submit' ORDER BY version DESC LIMIT 1
) s ON true
LEFT JOIN LATERAL (
  SELECT version FROM vehicle_events
  WHERE vehicle_id = p.id AND action = 'verify' AND version > s.version ORDER BY version DESC LIMIT 1
) v ON true
WHERE p.snapshot IS NOT NULL;
