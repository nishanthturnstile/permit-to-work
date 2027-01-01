CREATE TABLE daily_drafts (
  id uuid PRIMARY KEY,
  requester_id uuid NOT NULL REFERENCES company_users(id),
  area_id uuid NOT NULL REFERENCES permit_areas(id),
  revision integer NOT NULL,
  updated_at timestamptz NOT NULL,
  content jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX daily_drafts_requester ON daily_drafts(requester_id, updated_at);
