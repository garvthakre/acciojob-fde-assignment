CREATE TABLE "telegram_chat_links" (
	"chat_id" varchar(64) PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"awb" varchar(64) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "telegram_chat_links_conversation_idx" ON "telegram_chat_links" USING btree ("conversation_id");