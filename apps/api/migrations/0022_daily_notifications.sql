CREATE TABLE daily_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES company_users(id),
  permit_id uuid NOT NULL,
  revision integer NOT NULL,
  kind text NOT NULL,
  event_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  seen_at timestamptz,
  push boolean NOT NULL,
  FOREIGN KEY (permit_id, revision) REFERENCES daily_permit_revisions(permit_id, revision) ON DELETE CASCADE,
  UNIQUE (employee_id, permit_id, revision, kind, event_id)
);
CREATE INDEX daily_notifications_inbox ON daily_notifications(employee_id, due_at DESC);
CREATE INDEX daily_notifications_due ON daily_notifications(due_at) WHERE push;
--> statement-breakpoint
CREATE TABLE push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES company_users(id),
  session_id text NOT NULL UNIQUE REFERENCES "session"(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  keys jsonb NOT NULL,
  enabled_at timestamptz NOT NULL,
  last_test_at timestamptz
);
CREATE INDEX push_devices_employee ON push_devices(employee_id);
--> statement-breakpoint
CREATE TABLE push_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
  notice_id uuid REFERENCES daily_notifications(id) ON DELETE CASCADE,
  next_attempt timestamptz NOT NULL,
  ready_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  outcome text,
  UNIQUE (device_id, notice_id)
);
CREATE INDEX push_deliveries_pending ON push_deliveries(next_attempt) WHERE outcome IS NULL;
