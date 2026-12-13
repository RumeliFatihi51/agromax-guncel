CREATE TABLE field_learning.forecast_investigations (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  report_id text NOT NULL,
  geometry text NOT NULL,
  actor_id text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 140),
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,report_id) REFERENCES field_learning.pilot_reports(org_id,field_id,id),
  UNIQUE (org_id,field_id,digest)
);
--> statement-breakpoint
CREATE INDEX forecast_investigations_reports ON field_learning.forecast_investigations(org_id,field_id,report_id,created_at DESC,id);
--> statement-breakpoint
ALTER TABLE field_learning.forecast_investigations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.forecast_investigations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY forecast_investigation_scope ON field_learning.forecast_investigations
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
