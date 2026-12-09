CREATE TABLE "attachment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"blob_id" uuid NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "file_blob" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"data" "bytea" NOT NULL,
	CONSTRAINT "file_blob_org_id_id_unique" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "payment_frequency_months" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "first_payment_date" date;--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "base_rate_pct" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "loan" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "bank_account" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "import_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "ignored" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_blob_fk" FOREIGN KEY ("org_id","blob_id") REFERENCES "public"."file_blob"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_blob" ADD CONSTRAINT "file_blob_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_org_id_id_unique" UNIQUE("org_id","id");