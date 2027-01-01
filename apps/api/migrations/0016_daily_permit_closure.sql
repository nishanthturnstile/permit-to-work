CREATE TABLE daily_permit_closures (
  permit_id uuid PRIMARY KEY,
  revision integer NOT NULL,
  operation_id uuid NOT NULL UNIQUE,
  actor_id uuid NOT NULL REFERENCES company_users(id),
  actor_name text NOT NULL,
  closed_at timestamptz NOT NULL,
  photo text,
  digest text NOT NULL,
  FOREIGN KEY (permit_id, revision) REFERENCES daily_permit_revisions(permit_id, revision)
);
--> statement-breakpoint
ALTER TABLE daily_permit_revisions DROP CONSTRAINT daily_permit_revisions_status_check;
--> statement-breakpoint
ALTER TABLE daily_permit_revisions ADD CONSTRAINT daily_permit_revisions_status_check
  CHECK (status IN ('area_owner', 'safety', 'returned', 'rejected', 'approved', 'legacy_hold', 'closed'));
--> statement-breakpoint
UPDATE daily_permit_revisions AS permit
SET status = 'legacy_hold'
WHERE permit.status = 'approved'
  AND EXISTS (
    SELECT 1 FROM daily_permit_work_events AS event
    WHERE event.permit_id = permit.permit_id AND event.revision = permit.revision AND event.action = 'hold'
  );
--> statement-breakpoint
UPDATE permit_roles
SET permissions = array_remove(array_remove(array_remove(permissions, 'permit.start'), 'permit.hold'), 'permit.close'),
    revision = revision + 1
WHERE permissions && ARRAY['permit.start', 'permit.hold', 'permit.close'];
--> statement-breakpoint
REVOKE ALL ON TABLE daily_permit_work_events FROM ptw_api;
