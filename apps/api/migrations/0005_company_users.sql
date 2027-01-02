CREATE TABLE "company_users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"job_title" text NOT NULL,
	"phone" text NOT NULL,
	"location" text NOT NULL,
	"revision" integer NOT NULL,
	"auth_user_id" text,
	"disabled_at" timestamp with time zone,
	"invitation_digest" text,
	"invitation_expires_at" timestamp with time zone,
	CONSTRAINT "company_users_email_unique" UNIQUE("email"),
	CONSTRAINT "company_users_auth_user_id_unique" UNIQUE("auth_user_id"),
	CONSTRAINT "company_users_invitation_digest_unique" UNIQUE("invitation_digest")
);
--> statement-breakpoint
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_role_id_permit_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."permit_roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_unit_id_organization_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."organization_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_users" ADD CONSTRAINT "company_users_auth_user_id_user_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;