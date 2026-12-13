CREATE UNIQUE INDEX spatial_measurements_survey_source ON field_learning.spatial_measurements(org_id,field_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.paired_surveys (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  job_id text NOT NULL,
  geometry text NOT NULL,
  region_id text NOT NULL,
  actor_id text NOT NULL,
  measured_on date NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  source_csv text NOT NULL CHECK (octet_length(source_csv) <= 160000),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,job_id) REFERENCES field_learning.spatial_jobs(org_id,field_id,id),
  UNIQUE (org_id,field_id,digest),
  UNIQUE (org_id,field_id,id,actor_id),
  UNIQUE (org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX paired_surveys_field_queue ON field_learning.paired_surveys(org_id,field_id,geometry,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE field_learning.paired_survey_decisions (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  survey_id text NOT NULL,
  submitter_id text NOT NULL,
  actor_id text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('accept','reject')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 12 AND 500),
  measurement_id text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,survey_id,submitter_id) REFERENCES field_learning.paired_surveys(org_id,field_id,id,actor_id),
  FOREIGN KEY (org_id,field_id,measurement_id) REFERENCES field_learning.spatial_measurements(org_id,field_id,id),
  UNIQUE (org_id,field_id,survey_id),
  CHECK (actor_id <> submitter_id),
  CHECK ((decision='accept')=(measurement_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX paired_survey_measurement ON field_learning.paired_survey_decisions(org_id,field_id,measurement_id)
  WHERE measurement_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE field_learning.paired_surveys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.paired_surveys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY paired_surveys_scope ON field_learning.paired_surveys
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.paired_survey_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.paired_survey_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY paired_survey_decisions_scope ON field_learning.paired_survey_decisions
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
