CREATE TABLE "contractors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"reference_type" text,
	"reference_number" text,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"active" boolean NOT NULL,
	"revision" integer NOT NULL,
	CONSTRAINT "contractor_reference_pair" CHECK (("contractors"."reference_type" is null) = ("contractors"."reference_number" is null))
);
--> statement-breakpoint
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_company_reference" ON "contractors" USING btree ("company_id","reference_type",lower("reference_number")) WHERE "contractors"."reference_number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contractor_company_name_without_reference" ON "contractors" USING btree ("company_id",lower("name")) WHERE "contractors"."reference_number" is null;