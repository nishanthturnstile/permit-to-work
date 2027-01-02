ALTER TABLE installations ADD COLUMN permit_pause text;
--> statement-breakpoint
ALTER TABLE installations ADD COLUMN permit_epoch uuid NOT NULL DEFAULT gen_random_uuid();
--> statement-breakpoint
ALTER TABLE vehicle_permits ADD COLUMN restored_hold boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE daily_draft_receipts (
  actor_id uuid NOT NULL REFERENCES company_users(id),
  operation_id uuid NOT NULL,
  draft_id uuid NOT NULL REFERENCES daily_drafts(id),
  revision integer NOT NULL,
  digest text NOT NULL,
  PRIMARY KEY (actor_id, operation_id)
);
