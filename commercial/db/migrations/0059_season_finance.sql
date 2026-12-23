CREATE TABLE field_learning.season_finance_runs (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
  geometry text NOT NULL CHECK (geometry ~ '^[a-f0-9]{64}$'),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL, result jsonb NOT NULL, actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,id), UNIQUE (org_id,field_id,digest),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX season_finance_runs_archive ON field_learning.season_finance_runs(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.season_finance_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.season_finance_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.season_finance_runs USING(org_id=current_setting('agromax.terra_org',true))
  WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.season_finance_runs FROM PUBLIC;
