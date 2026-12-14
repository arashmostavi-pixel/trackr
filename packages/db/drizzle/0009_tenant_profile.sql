CREATE TABLE "tenant_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"contact_id" uuid,
	"kind" text NOT NULL,
	"reminder_keys" text[],
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"language" text NOT NULL,
	"amount" numeric(18, 2),
	"currency" text,
	"status" text NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_via" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"noted_on" date NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "receives_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "language" text DEFAULT 'ro' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "tenant_message" ADD CONSTRAINT "tenant_message_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_message" ADD CONSTRAINT "tenant_message_tenant_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_note" ADD CONSTRAINT "tenant_note_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_note" ADD CONSTRAINT "tenant_note_tenant_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "tenant" ADD CONSTRAINT "tenant_language_ck" CHECK ("language" IN ('ro', 'en'));--> statement-breakpoint
ALTER TABLE "tenant_message" ADD CONSTRAINT "tenant_message_kind_ck" CHECK ("kind" IN ('due_soon', 'due_today', 'overdue', 'manual'));--> statement-breakpoint
ALTER TABLE "tenant_message" ADD CONSTRAINT "tenant_message_status_ck" CHECK ("status" IN ('sent', 'failed'));--> statement-breakpoint
ALTER TABLE "tenant_message" ADD CONSTRAINT "tenant_message_language_ck" CHECK ("language" IN ('ro', 'en'));--> statement-breakpoint
CREATE INDEX "tenant_message_tenant_idx" ON "tenant_message" ("org_id", "tenant_id", "sent_at");--> statement-breakpoint
CREATE INDEX "tenant_note_tenant_idx" ON "tenant_note" ("org_id", "tenant_id", "noted_on");
--> statement-breakpoint
CREATE INDEX "tenant_message_keys_idx" ON "tenant_message" USING gin ("reminder_keys");
