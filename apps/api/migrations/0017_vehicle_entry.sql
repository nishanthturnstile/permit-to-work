CREATE TABLE "vehicle_permits" (
  "id" uuid PRIMARY KEY,
  "plant_id" uuid NOT NULL REFERENCES "organization_units"("id"),
  "requester_id" uuid NOT NULL REFERENCES "company_users"("id"),
  "number" integer GENERATED ALWAYS AS IDENTITY NOT NULL UNIQUE,
  "version" integer NOT NULL,
  "status" text NOT NULL,
  "content" jsonb NOT NULL,
  "snapshot" jsonb,
  "security_id" uuid REFERENCES "company_users"("id"),
  "safety_id" uuid REFERENCES "company_users"("id"),
  "updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "vehicle_permits_plant" ON "vehicle_permits" ("plant_id", "updated_at");
--> statement-breakpoint
CREATE TABLE "vehicle_work_links" (
  "vehicle_id" uuid NOT NULL REFERENCES "vehicle_permits"("id"),
  "work_id" uuid NOT NULL REFERENCES "daily_drafts"("id"),
  "released_at" timestamp with time zone,
  PRIMARY KEY ("vehicle_id", "work_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_work_current" ON "vehicle_work_links" ("work_id") WHERE "released_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "vehicle_events" (
  "operation_id" uuid PRIMARY KEY,
  "vehicle_id" uuid NOT NULL REFERENCES "vehicle_permits"("id"),
  "actor_id" uuid NOT NULL REFERENCES "company_users"("id"),
  "actor_name" text NOT NULL,
  "action" text NOT NULL,
  "version" integer NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "digest" text NOT NULL,
  "reason" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "vehicle_events_permit" ON "vehicle_events" ("vehicle_id", "version");
