CREATE TABLE "anaf_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"endpoint" text NOT NULL,
	"cif" text,
	"http_status" integer,
	"ok" boolean NOT NULL,
	"ms" integer,
	"message" text,
	"ref_id" text
);
--> statement-breakpoint
CREATE TABLE "connection_secret" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"connection_id" uuid NOT NULL,
	"ciphertext" text NOT NULL,
	CONSTRAINT "connection_secret_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "connection_secret_uq" UNIQUE("org_id","connection_id")
);
--> statement-breakpoint
CREATE TABLE "einvoice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"legal_entity_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lease_id" uuid,
	"kind" text DEFAULT 'invoice' NOT NULL,
	"corrects_id" uuid,
	"number" text,
	"issue_date" date NOT NULL,
	"due_date" date,
	"currency" text DEFAULT 'RON' NOT NULL,
	"fx_rate" numeric(14, 6),
	"fx_date" date,
	"net" numeric(18, 2) NOT NULL,
	"vat" numeric(18, 2) NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"lines" jsonb NOT NULL,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exemption_reason" text,
	"charge_ids" uuid[] DEFAULT '{}' NOT NULL,
	"b2c" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"deadline" date,
	"environment" text,
	"upload_id" text,
	"download_id" text,
	"anaf_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"xml_blob_id" uuid,
	"signed_blob_id" uuid,
	CONSTRAINT "einvoice_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "einvoice_number_uq" UNIQUE("org_id","legal_entity_id","number")
);
--> statement-breakpoint
CREATE TABLE "einvoice_received" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"legal_entity_id" uuid,
	"message_id" text NOT NULL,
	"upload_id" text,
	"environment" text DEFAULT 'prod' NOT NULL,
	"received_at" timestamp with time zone,
	"supplier_cui" text,
	"supplier_name" text,
	"number" text,
	"issue_date" date,
	"due_date" date,
	"currency" text,
	"net" numeric(18, 2),
	"vat" numeric(18, 2),
	"total" numeric(18, 2),
	"parsed" jsonb,
	"suggestion" jsonb,
	"status" text DEFAULT 'new' NOT NULL,
	"property_id" uuid,
	"expense_ids" uuid[] DEFAULT '{}' NOT NULL,
	"booked_at" timestamp with time zone,
	"xml_blob_id" uuid,
	"signed_blob_id" uuid,
	CONSTRAINT "einvoice_received_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "einvoice_received_message_uq" UNIQUE("org_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"supplier_cui" text NOT NULL,
	"supplier_name" text,
	"property_id" uuid,
	"cost_line" text NOT NULL,
	"recoverable" boolean DEFAULT false NOT NULL,
	"auto_book" boolean DEFAULT false NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "supplier_rule_org_id_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "supplier_rule_cui_uq" UNIQUE("org_id","supplier_cui")
);
--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "reg_com" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "street" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "county" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "iban" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "invoice_series" text;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "invoice_next" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "invoice_due_days" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "anaf_profile" jsonb;--> statement-breakpoint
ALTER TABLE "legal_entity" ADD COLUMN "anaf_checked_on" date;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "anaf_profile" jsonb;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "anaf_checked_on" date;--> statement-breakpoint
ALTER TABLE "anaf_log" ADD CONSTRAINT "anaf_log_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_secret" ADD CONSTRAINT "connection_secret_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_secret" ADD CONSTRAINT "connection_secret_connection_fk" FOREIGN KEY ("org_id","connection_id") REFERENCES "public"."connection"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_entity_fk" FOREIGN KEY ("org_id","legal_entity_id") REFERENCES "public"."legal_entity"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_tenant_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_lease_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_received" ADD CONSTRAINT "einvoice_received_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_received" ADD CONSTRAINT "einvoice_received_entity_fk" FOREIGN KEY ("org_id","legal_entity_id") REFERENCES "public"."legal_entity"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_received" ADD CONSTRAINT "einvoice_received_property_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_rule" ADD CONSTRAINT "supplier_rule_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_rule" ADD CONSTRAINT "supplier_rule_property_fk" FOREIGN KEY ("org_id","property_id") REFERENCES "public"."property"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "anaf_log_created_idx" ON "anaf_log" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "einvoice_status_idx" ON "einvoice" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "einvoice_received_status_idx" ON "einvoice_received" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "einvoice_charge_ids_gin" ON "einvoice" USING gin ("charge_ids");--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_status_chk" CHECK ("status" IN ('draft', 'issued', 'sent', 'accepted', 'rejected', 'cancelled'));--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_kind_chk" CHECK ("kind" IN ('invoice', 'storno'));--> statement-breakpoint
ALTER TABLE "einvoice" ADD CONSTRAINT "einvoice_number_chk" CHECK ("status" = 'draft' OR "status" = 'cancelled' OR "number" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "einvoice_received" ADD CONSTRAINT "einvoice_received_status_chk" CHECK ("status" IN ('new', 'booked', 'ignored'));--> statement-breakpoint
ALTER TABLE "supplier_rule" ADD CONSTRAINT "supplier_rule_line_chk" CHECK ("cost_line" IN ('utilities', 'maintenance', 'cleaning_security', 'property_management', 'insurance', 'property_tax', 'marketing_leasing', 'other_opex'));--> statement-breakpoint
ALTER TABLE "legal_entity" ADD CONSTRAINT "legal_entity_invoice_next_chk" CHECK ("invoice_next" >= 1);
