CREATE TABLE "ndr_inbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"awb" varchar(64) NOT NULL,
	"ndr_id" varchar(64) NOT NULL,
	"brand" varchar(128) NOT NULL,
	"reason_code" varchar(64) NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"source" varchar(16) NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ndr_inbox_awb_idx" ON "ndr_inbox" USING btree ("awb");--> statement-breakpoint
CREATE INDEX "ndr_inbox_received_idx" ON "ndr_inbox" USING btree ("received_at");