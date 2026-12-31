CREATE TABLE "permit_area_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"area_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"revoked_at" timestamp with time zone,
	"revocation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permit_area_assignment_dates" CHECK ("permit_area_assignments"."valid_to" is null or "permit_area_assignments"."valid_from" <= "permit_area_assignments"."valid_to"),
	CONSTRAINT "permit_area_assignment_revocation" CHECK (("permit_area_assignments"."revoked_at" is null) = ("permit_area_assignments"."revocation_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "permit_area_assignments" ADD CONSTRAINT "permit_area_assignments_area_id_permit_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."permit_areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_area_assignments" ADD CONSTRAINT "permit_area_assignments_employee_id_company_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."company_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_area_assignments" ADD CONSTRAINT "permit_area_assignments_role_id_permit_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."permit_roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "permit_area_assignment_lookup" ON "permit_area_assignments" USING btree ("area_id","employee_id","role_id");