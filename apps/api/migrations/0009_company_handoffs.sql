CREATE TABLE "company_handoffs" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"id" uuid NOT NULL,
	"provider_user_id" text NOT NULL,
	"recipient_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"client_user_id" text,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "company_handoffs_id_unique" UNIQUE("id"),
	CONSTRAINT "company_handoff_accepted" CHECK (("company_handoffs"."client_user_id" is null) = ("company_handoffs"."accepted_at" is null))
);
--> statement-breakpoint
ALTER TABLE "company_handoffs" ADD CONSTRAINT "company_handoffs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_handoffs" ADD CONSTRAINT "company_handoffs_provider_user_id_user_id_fk" FOREIGN KEY ("provider_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_handoffs" ADD CONSTRAINT "company_handoffs_recipient_id_company_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."company_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_handoffs" ADD CONSTRAINT "company_handoffs_client_user_id_user_id_fk" FOREIGN KEY ("client_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;