CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"awb" varchar(64) NOT NULL,
	"status" varchar(32) DEFAULT 'OPEN' NOT NULL,
	"language" varchar(16),
	"owner" varchar(32) DEFAULT 'AUTOMATION' NOT NULL,
	"encrypted_tms_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"awb" varchar(64) NOT NULL,
	"type" varchar(32) NOT NULL,
	"canonical_payload" text NOT NULL,
	"idempotency_key" varchar(64) NOT NULL,
	"status" varchar(16) NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"tms_response" jsonb,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipment_timeline_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"awb" varchar(64) NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"action_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_actions_idempotency_key_idx" ON "delivery_actions" USING btree ("idempotency_key");