CREATE TABLE daily_permit_revisions (
  permit_id uuid NOT NULL REFERENCES daily_drafts(id),
  revision integer NOT NULL,
  submission_id uuid NOT NULL UNIQUE,
  submission_digest text NOT NULL,
  area_id uuid NOT NULL REFERENCES permit_areas(id),
  owner_id uuid NOT NULL REFERENCES company_users(id),
  safety_id uuid NOT NULL REFERENCES company_users(id),
  status text NOT NULL CHECK (status IN ('area_owner', 'safety', 'returned', 'rejected', 'approved')),
  submitted_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  starts_at timestamptz NOT NULL,
  finishes_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (permit_id, revision),
  CHECK (owner_id <> safety_id AND finishes_at > starts_at)
);
--> statement-breakpoint
CREATE INDEX daily_permit_revisions_area ON daily_permit_revisions(area_id, updated_at);
--> statement-breakpoint
CREATE TABLE daily_permit_decisions (
  operation_id uuid PRIMARY KEY,
  permit_id uuid NOT NULL,
  revision integer NOT NULL,
  stage text NOT NULL CHECK (stage IN ('area_owner', 'safety')),
  action text NOT NULL CHECK (action IN ('approve', 'return', 'reject')),
  actor_id uuid NOT NULL REFERENCES company_users(id),
  decided_at timestamptz NOT NULL,
  detail jsonb NOT NULL,
  UNIQUE (permit_id, revision, stage),
  FOREIGN KEY (permit_id, revision) REFERENCES daily_permit_revisions(permit_id, revision)
);
