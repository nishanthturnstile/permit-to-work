CREATE TABLE "permit_area_memberships" (
	"unit_id" uuid PRIMARY KEY NOT NULL,
	"area_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "permit_areas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid,
	"second_approver_id" uuid,
	CONSTRAINT "permit_area_default" CHECK (
    ("permit_areas"."id" = "permit_areas"."plant_id" and "permit_areas"."name" = 'Default Area' and "permit_areas"."owner_id" is null and "permit_areas"."second_approver_id" is null)
    or ("permit_areas"."id" <> "permit_areas"."plant_id" and lower("permit_areas"."name") <> 'default area' and "permit_areas"."owner_id" is not null)
  ),
	CONSTRAINT "permit_area_distinct_approvers" CHECK ("permit_areas"."owner_id" is distinct from "permit_areas"."second_approver_id" or "permit_areas"."second_approver_id" is null)
);
--> statement-breakpoint
ALTER TABLE "permit_area_memberships" ADD CONSTRAINT "permit_area_memberships_unit_id_organization_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."organization_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_area_memberships" ADD CONSTRAINT "permit_area_memberships_area_id_permit_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."permit_areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_areas" ADD CONSTRAINT "permit_areas_plant_id_organization_units_id_fk" FOREIGN KEY ("plant_id") REFERENCES "public"."organization_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_areas" ADD CONSTRAINT "permit_areas_owner_id_company_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."company_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_areas" ADD CONSTRAINT "permit_areas_second_approver_id_company_users_id_fk" FOREIGN KEY ("second_approver_id") REFERENCES "public"."company_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "permit_area_name_in_plant" ON "permit_areas" USING btree ("plant_id",lower("name"));
--> statement-breakpoint
INSERT INTO "permit_areas" ("id", "plant_id", "name")
SELECT unit.id, unit.id, 'Default Area'
FROM "organization_units" unit
JOIN "companies" company ON company.id = unit.company_id
WHERE unit.level_id::text = company.hierarchy_levels->>'plantId';
