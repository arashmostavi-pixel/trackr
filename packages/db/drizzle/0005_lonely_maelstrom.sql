ALTER TABLE "development_sale" ADD COLUMN "unit_type" text DEFAULT 'apartment' NOT NULL;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "building" text;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "floor" text;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "rooms" integer;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "area_sqm" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "outdoor_sqm" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "buyer_contact" text;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "vat_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "reserved_on" date;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "reserved_until" date;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "pre_contract_on" date;--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "deposit_amount" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "development_sale" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "development_sale" ADD CONSTRAINT "development_sale_org_id_id_unique" UNIQUE("org_id","id");