ALTER TABLE "conversations" ADD COLUMN "brand" varchar(128) DEFAULT 'your brand' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "product_name" varchar(256);--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "attempted_at" timestamp with time zone;