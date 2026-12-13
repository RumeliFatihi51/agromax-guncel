CREATE TABLE field_learning.dynamic_twin_runs (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  report_id text NOT NULL,
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  season integer NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by text NOT NULL,
  UNIQUE(org_id,field_id,digest),
  UNIQUE(org_id,field_id,id),
  FOREIGN KEY(org_id,field_id,report_id) REFERENCES field_learning.pilot_reports(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX dynamic_twin_recent ON field_learning.dynamic_twin_runs(org_id,field_id,geometry,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.dynamic_twin_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.dynamic_twin_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dynamic_twin_org ON field_learning.dynamic_twin_runs
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE TABLE field_learning.dynamic_twin_outcomes (
  org_id text NOT NULL,
  field_id text NOT NULL,
  run_id text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,run_id,digest),
  FOREIGN KEY(org_id,field_id,run_id) REFERENCES field_learning.dynamic_twin_runs(org_id,field_id,id)
);
--> statement-breakpoint
ALTER TABLE field_learning.dynamic_twin_outcomes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.dynamic_twin_outcomes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dynamic_twin_outcomes_org ON field_learning.dynamic_twin_outcomes
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
