CREATE TABLE field_learning.season_branches (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
  geometry text NOT NULL CHECK (geometry ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('branch')),
  actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary)='object'),
  PRIMARY KEY (org_id,field_id,id), UNIQUE(org_id,field_id,kind,digest),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX season_branch_run_history ON field_learning.season_branches(org_id,field_id,kind,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.season_branches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.season_branches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped_season_branch ON field_learning.season_branches
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));