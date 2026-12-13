CREATE UNIQUE INDEX terra_dataset_correction_scope ON terra_brain.datasets(org_id,field_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.source_corrections (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  geometry text NOT NULL,
  season integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('weather','forecast_weather','irrigation','moisture')),
  previous_id text NOT NULL,
  replacement_id text NOT NULL,
  job_id text NOT NULL,
  actor_id text NOT NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 12 AND 700),
  affected_days jsonb NOT NULL CHECK (jsonb_typeof(affected_days)='array'),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,previous_id) REFERENCES terra_brain.datasets(org_id,field_id,id),
  FOREIGN KEY (org_id,field_id,replacement_id) REFERENCES terra_brain.datasets(org_id,field_id,id),
  FOREIGN KEY (org_id,job_id) REFERENCES terra_brain.jobs(org_id,id),
  UNIQUE (org_id,field_id,previous_id),
  UNIQUE (org_id,field_id,replacement_id),
  CHECK (previous_id<>replacement_id)
);
--> statement-breakpoint
CREATE INDEX source_corrections_lookup ON field_learning.source_corrections(org_id,field_id,geometry,season,published_at);
--> statement-breakpoint
ALTER TABLE field_learning.source_corrections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.source_corrections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY source_corrections_scope ON field_learning.source_corrections
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
