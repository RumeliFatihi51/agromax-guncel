CREATE TABLE field_learning.attributions (
  id text PRIMARY KEY, org_id text NOT NULL, field_id text NOT NULL, job_id text NOT NULL,
  version integer NOT NULL CHECK (version>0), digest text NOT NULL,
  manifest jsonb NOT NULL, result jsonb NOT NULL, changes jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id,field_id,job_id) REFERENCES field_learning.spatial_jobs (org_id,field_id,id),
  UNIQUE (org_id,job_id,digest),
  UNIQUE (org_id,job_id,version)
);
--> statement-breakpoint
CREATE INDEX learning_attribution_latest ON field_learning.attributions (org_id,field_id,job_id,version DESC);
--> statement-breakpoint
ALTER TABLE field_learning.attributions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.attributions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_attribution_tenant ON field_learning.attributions USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
