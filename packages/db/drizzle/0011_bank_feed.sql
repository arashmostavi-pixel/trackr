CREATE TABLE "bank_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"direction" text NOT NULL,
	"match_key" text NOT NULL,
	"label" text NOT NULL,
	CONSTRAINT "bank_rule_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "bank_rule_uq" UNIQUE("org_id","direction","match_key")
);
--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "balance" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "balance_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "einvoice_received" ADD COLUMN "paid_on" date;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_connection_fk" FOREIGN KEY ("org_id","connection_id") REFERENCES "public"."connection"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_bank_tx_idx" ON "payment" USING btree ("org_id","bank_transaction_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_booked_idx" ON "bank_transaction" USING btree ("org_id","bank_account_id","booked_on");--> statement-breakpoint
CREATE INDEX "reconciliation_match_expected_idx" ON "reconciliation_match" USING btree ("org_id","expected_type","expected_id");