ALTER TABLE "organization" ADD COLUMN "commercial_vat_pct" numeric(5, 2) DEFAULT '21' NOT NULL;--> statement-breakpoint
ALTER TABLE "lease" ADD COLUMN "vat_pct" numeric(5, 2);