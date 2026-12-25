CREATE TABLE "month_close" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"month" text NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" text,
	"blob_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "month_close" ADD CONSTRAINT "month_close_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_close" ADD CONSTRAINT "month_close_blob_fk" FOREIGN KEY ("org_id","blob_id") REFERENCES "public"."file_blob"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "month_close_live_uq" ON "month_close" USING btree ("org_id","month") WHERE deleted_at is null;