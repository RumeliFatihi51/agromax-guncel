CREATE TABLE field_learning.spatial_jobs (
  id text PRIMARY KEY,
  org_id text NOT NULL, field_id text NOT NULL, run_id text NOT NULL, geometry text NOT NULL,
  fingerprint text NOT NULL, manifest jsonb NOT NULL, result jsonb,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','ready','unavailable','failed','superseded')),
  attempts integer NOT NULL DEFAULT 0, attempt_id text, lease_until timestamptz,
  error_code text, available_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id,field_id,run_id) REFERENCES field_learning.runs (org_id,field_id,id),
  UNIQUE (org_id,field_id,fingerprint)
);
--> statement-breakpoint
CREATE INDEX learning_spatial_jobs_pending ON field_learning.spatial_jobs (org_id,available_at,created_at)
  WHERE state IN ('queued','running');
--> statement-breakpoint
CREATE INDEX learning_spatial_jobs_field ON field_learning.spatial_jobs (org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.spatial_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.spatial_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_spatial_tenant ON field_learning.spatial_jobs USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE UNIQUE INDEX learning_spatial_scope ON field_learning.spatial_jobs (org_id,field_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.spatial_measurements (
  id text PRIMARY KEY, org_id text NOT NULL, field_id text NOT NULL, job_id text NOT NULL,
  region_id text NOT NULL, actor_id text NOT NULL, measured_on text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('soil_moisture','vegetation_cover')),
  payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id,field_id,job_id) REFERENCES field_learning.spatial_jobs (org_id,field_id,id),
  UNIQUE (org_id,job_id,region_id,actor_id,metric,measured_on)
);
--> statement-breakpoint
CREATE INDEX learning_spatial_measurements_job ON field_learning.spatial_measurements (org_id,field_id,job_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.spatial_measurements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.spatial_measurements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_spatial_measurement_tenant ON field_learning.spatial_measurements USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
