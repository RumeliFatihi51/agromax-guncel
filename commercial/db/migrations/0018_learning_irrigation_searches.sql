CREATE TABLE field_learning.irrigation_searches (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  report_id text NOT NULL,
  geometry text NOT NULL,
  actor_id text NOT NULL,
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 100),
  input jsonb NOT NULL CHECK (jsonb_typeof(input)='object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,report_id) REFERENCES field_learning.pilot_reports(org_id,field_id,id),
  UNIQUE (org_id,field_id,digest)
);
--> statement-breakpoint
CREATE INDEX irrigation_searches_by_report ON field_learning.irrigation_searches(org_id,field_id,report_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.irrigation_searches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.irrigation_searches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY irrigation_search_scope ON field_learning.irrigation_searches
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
