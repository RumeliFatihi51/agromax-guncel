CREATE TABLE field_learning.region_models (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  method text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report)='object'),
  UNIQUE (org_id,id),
  UNIQUE (org_id,digest)
);
--> statement-breakpoint
CREATE TABLE field_learning.region_model_decisions (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  model_id text,
  revision integer NOT NULL CHECK (revision>0),
  action text NOT NULL CHECK (action IN ('activate','pause','rollback')),
  actor_id text NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 12 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,model_id) REFERENCES field_learning.region_models(org_id,id),
  UNIQUE (org_id,revision),
  UNIQUE (org_id,id,model_id),
  CHECK ((action='pause')=(model_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE field_learning.region_predictions (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  job_id text NOT NULL,
  geometry text NOT NULL,
  region_id text NOT NULL,
  model_id text NOT NULL,
  decision_id text NOT NULL,
  scene_day date NOT NULL,
  first_visit date NOT NULL,
  last_visit date NOT NULL CHECK (last_visit>=first_visit),
  issued_at timestamptz NOT NULL,
  protocol text NOT NULL CHECK (char_length(protocol) BETWEEN 3 AND 120),
  cohort text NOT NULL,
  block text NOT NULL,
  footprint jsonb NOT NULL CHECK (jsonb_typeof(footprint)='array'),
  sample_key text NOT NULL,
  baseline integer NOT NULL CHECK (baseline IN (0,1)),
  prediction integer CHECK (prediction IN (0,1)),
  support jsonb NOT NULL CHECK (jsonb_typeof(support)='object'),
  FOREIGN KEY (org_id,decision_id,model_id) REFERENCES field_learning.region_model_decisions(org_id,id,model_id),
  FOREIGN KEY (org_id,field_id,job_id) REFERENCES field_learning.spatial_jobs(org_id,field_id,id),
  UNIQUE (org_id,field_id,geometry,scene_day),
  CHECK (first_visit > (issued_at AT TIME ZONE 'UTC')::date AND last_visit <= scene_day+14)
);
--> statement-breakpoint
CREATE INDEX region_predictions_model_log ON field_learning.region_predictions(org_id,model_id,issued_at DESC,id);
--> statement-breakpoint
CREATE INDEX region_predictions_visits ON field_learning.region_predictions(org_id,field_id,geometry,last_visit,issued_at);
--> statement-breakpoint
ALTER TABLE field_learning.region_models ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.region_models FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY region_models_scope ON field_learning.region_models
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.region_model_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.region_model_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY region_model_decisions_scope ON field_learning.region_model_decisions
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.region_predictions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.region_predictions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY region_predictions_scope ON field_learning.region_predictions
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
