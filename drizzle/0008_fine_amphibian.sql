CREATE TABLE "twilio_demo_links" (
	"recipient_key" varchar(64) PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"awb" varchar(64) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "twilio_demo_links_conversation_idx" ON "twilio_demo_links" USING btree ("conversation_id");