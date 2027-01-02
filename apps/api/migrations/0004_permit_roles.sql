CREATE TABLE "permit_roles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"permissions" text[] NOT NULL,
	"revision" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "permit_roles" ADD CONSTRAINT "permit_roles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;