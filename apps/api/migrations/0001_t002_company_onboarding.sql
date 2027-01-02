ALTER TABLE "administrators" ADD COLUMN "provider_setup" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "legal_name" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "business_address" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "main_contact" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "details_saved_at" timestamp with time zone;