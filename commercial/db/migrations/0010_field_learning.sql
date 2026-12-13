CREATE SCHEMA IF NOT EXISTS "field_learning";
--> statement-breakpoint
REVOKE ALL ON SCHEMA "field_learning" FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE "field_learning"."runs" (
  "id" text PRIMARY KEY, "org_id" text NOT NULL, "field_id" text NOT NULL,
  "geometry" text NOT NULL, "digest" text NOT NULL, "method" text NOT NULL,
  "manifest" jsonb NOT NULL, "result" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY ("org_id","field_id") REFERENCES "farm_records" ("user_id","id"),
  UNIQUE ("org_id","field_id","id"),
  UNIQUE ("org_id","field_id","digest")
);
--> statement-breakpoint
CREATE INDEX "field_learning_recent" ON "field_learning"."runs" ("org_id","field_id","created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE TABLE "field_learning"."work" (
  "org_id" text NOT NULL, "field_id" text NOT NULL, "last_checked" timestamptz NOT NULL,
  "latest_run" text, "last_error" text,
  PRIMARY KEY ("org_id","field_id"),
  FOREIGN KEY ("org_id","field_id") REFERENCES "farm_records" ("user_id","id"),
  FOREIGN KEY ("org_id","field_id","latest_run") REFERENCES "field_learning"."runs" ("org_id","field_id","id")
);
--> statement-breakpoint
CREATE TABLE "field_learning"."feedback" (
  "id" text PRIMARY KEY, "org_id" text NOT NULL, "field_id" text NOT NULL, "run_id" text NOT NULL,
  "actor_id" text NOT NULL, "observed_on" text NOT NULL, "outcome" text NOT NULL
    CHECK ("outcome" IN ('confirmed','not_observed','inconclusive')),
  "note" text NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY ("org_id","field_id","run_id") REFERENCES "field_learning"."runs" ("org_id","field_id","id"),
  UNIQUE ("org_id","run_id","actor_id")
);
--> statement-breakpoint
ALTER TABLE "field_learning"."runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "field_learning"."work" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "field_learning"."feedback" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "field_learning"."runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "field_learning"."work" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "field_learning"."feedback" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "learning_runs_tenant" ON "field_learning"."runs" USING (org_id = current_setting('agromax.terra_org', true)) WITH CHECK (org_id = current_setting('agromax.terra_org', true));
--> statement-breakpoint
CREATE POLICY "learning_work_tenant" ON "field_learning"."work" USING (org_id = current_setting('agromax.terra_org', true)) WITH CHECK (org_id = current_setting('agromax.terra_org', true));
--> statement-breakpoint
CREATE POLICY "learning_feedback_tenant" ON "field_learning"."feedback" USING (org_id = current_setting('agromax.terra_org', true)) WITH CHECK (org_id = current_setting('agromax.terra_org', true));
