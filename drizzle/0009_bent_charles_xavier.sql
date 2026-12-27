CREATE TABLE "shipment_outcomes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_event_id" varchar(128) NOT NULL,
	"awb" varchar(64) NOT NULL,
	"ndr_id" varchar(64) NOT NULL,
	"cohort" varchar(16) NOT NULL,
	"outcome" varchar(16) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ndr_inbox" ADD COLUMN "cohort" varchar(16) DEFAULT 'HISTORICAL' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "shipment_outcomes_source_event_idx" ON "shipment_outcomes" USING btree ("source_event_id");--> statement-breakpoint
CREATE INDEX "shipment_outcomes_ndr_idx" ON "shipment_outcomes" USING btree ("awb","ndr_id","occurred_at");