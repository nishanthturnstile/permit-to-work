CREATE TABLE daily_permit_work_events (
  operation_id uuid PRIMARY KEY,
  permit_id uuid NOT NULL,
  revision integer NOT NULL,
  action text NOT NULL CHECK (action IN ('accept', 'brief', 'start', 'hold', 'replace')),
  actor_id uuid NOT NULL REFERENCES company_users(id),
  recorded_at timestamptz NOT NULL,
  replacement_id uuid UNIQUE,
  detail jsonb NOT NULL,
  FOREIGN KEY (permit_id, revision) REFERENCES daily_permit_revisions(permit_id, revision),
  CHECK ((action = 'replace') = (replacement_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX daily_permit_work_one_action ON daily_permit_work_events (permit_id, revision, action) WHERE action <> 'replace';
--> statement-breakpoint
CREATE INDEX daily_permit_work_revision ON daily_permit_work_events (permit_id, revision);
