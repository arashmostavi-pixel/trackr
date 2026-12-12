ALTER TABLE "property" ADD COLUMN "latitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "longitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "year_built" integer;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "cover_photo_id" uuid;