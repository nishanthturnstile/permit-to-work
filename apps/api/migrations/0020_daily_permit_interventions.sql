ALTER TABLE daily_permit_revisions DROP CONSTRAINT daily_permit_revisions_status_check;
--> statement-breakpoint
ALTER TABLE daily_permit_revisions ADD CONSTRAINT daily_permit_revisions_status_check
  CHECK (status IN ('area_owner', 'safety', 'returned', 'rejected', 'approved', 'legacy_hold', 'closed', 'held', 'revoked', 'cancelled'));
--> statement-breakpoint
ALTER TABLE daily_permit_decisions DROP CONSTRAINT daily_permit_decisions_stage_check,
  DROP CONSTRAINT daily_permit_decisions_action_check;
--> statement-breakpoint
ALTER TABLE daily_permit_decisions ADD CONSTRAINT daily_permit_decisions_stage_action_check
  CHECK (
    (stage IN ('area_owner', 'safety') AND action IN ('approve', 'return', 'reject'))
    OR (stage = 'hold' AND action = 'hold')
    OR (stage = 'intervention' AND action IN ('reject', 'cancel'))
  );
