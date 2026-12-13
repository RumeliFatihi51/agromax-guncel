CREATE TABLE field_learning.season_twin_runs (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  previous text,
  digest text NOT NULL,
  manifest jsonb NOT NULL,
  result jsonb NOT NULL,
  result_digest text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,digest),
  FOREIGN KEY(org_id,field_id,previous) REFERENCES field_learning.season_twin_runs(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX season_twin_recent ON field_learning.season_twin_runs(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.season_twin_actuals (
  org_id text NOT NULL,
  field_id text NOT NULL,
  run_id text NOT NULL,
  mutation text NOT NULL,
  plan integer NOT NULL CHECK(plan BETWEEN 0 AND 3),
  data jsonb NOT NULL,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,run_id,mutation),
  FOREIGN KEY(org_id,field_id,run_id) REFERENCES field_learning.season_twin_runs(org_id,field_id,id)
);
--> statement-breakpoint
ALTER TABLE field_learning.season_twin_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.season_twin_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY season_twin_run_scope ON field_learning.season_twin_runs
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.season_twin_actuals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.season_twin_actuals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY season_twin_actual_scope ON field_learning.season_twin_actuals
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
