ALTER TABLE "property" ADD COLUMN "epc_class" text;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "energy_kwh_sqm_year" numeric(8, 1);--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "seismic_class" text;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "flood_zone" boolean;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "sum_insured" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "sum_insured_currency" text;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "insurance_ends_on" date;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "fire_safety_permit" boolean;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "credit_grade" integer;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "credit_grade_on" date;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "credit_source" text;--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "hedged_pct" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "hedge_kind" text;--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "hedge_ends_on" date;--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "cap_strike_pct" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_epc_class_check" CHECK ("epc_class" IS NULL OR "epc_class" IN ('A+','A','B','C','D','E','F','G'));--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_seismic_class_check" CHECK ("seismic_class" IS NULL OR "seismic_class" IN ('RsI','RsII','RsIII','RsIV','not_assessed'));--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_energy_check" CHECK ("energy_kwh_sqm_year" IS NULL OR "energy_kwh_sqm_year" >= 0);--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_sum_insured_check" CHECK ("sum_insured" IS NULL OR "sum_insured" >= 0);--> statement-breakpoint
ALTER TABLE "tenant" ADD CONSTRAINT "tenant_credit_grade_check" CHECK ("credit_grade" IS NULL OR "credit_grade" BETWEEN 1 AND 5);--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_hedged_pct_check" CHECK ("hedged_pct" IS NULL OR "hedged_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_hedge_kind_check" CHECK ("hedge_kind" IS NULL OR "hedge_kind" IN ('swap','cap','none'));
