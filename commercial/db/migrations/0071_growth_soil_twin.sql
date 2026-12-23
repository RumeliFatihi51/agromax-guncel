CREATE TABLE field_learning.agronomy_runs (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
  geometry text NOT NULL CHECK (geometry ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('growth','soil')),
  actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary)='object'),
  PRIMARY KEY (org_id,field_id,id), UNIQUE(org_id,field_id,kind,digest),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX agronomy_run_history ON field_learning.agronomy_runs(org_id,field_id,kind,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.agronomy_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.agronomy_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped_agronomy ON field_learning.agronomy_runs
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE TABLE field_learning.agronomy_harvests (
  org_id text NOT NULL,field_id text NOT NULL,run_id text NOT NULL,id text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  actor_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,run_id,id), UNIQUE(org_id,field_id,run_id,digest),
  FOREIGN KEY (org_id,field_id,run_id) REFERENCES field_learning.agronomy_runs(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE field_learning.agronomy_harvests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.agronomy_harvests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scoped_harvests ON field_learning.agronomy_harvests
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.agronomy_runs,field_learning.agronomy_harvests FROM PUBLIC;
