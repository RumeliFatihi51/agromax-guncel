ALTER TABLE field_learning.zone_seasons
ADD COLUMN profile_config jsonb CHECK(profile_config IS NULL OR jsonb_typeof(profile_config)='object');
--> statement-breakpoint
CREATE TABLE field_learning.crop_protocols (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  profile text NOT NULL,
  title text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  design jsonb NOT NULL CHECK(jsonb_typeof(design)='object'),
  fit jsonb CHECK(fit IS NULL OR jsonb_typeof(fit)='object'),
  fit_digest text CHECK(fit_digest ~ '^[a-f0-9]{64}$'),
  fitted_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,id),
  UNIQUE(org_id,digest),
  CHECK ((fit IS NULL)=(fit_digest IS NULL) AND (fit IS NULL)=(fitted_at IS NULL))
);
--> statement-breakpoint
CREATE TABLE field_learning.crop_enrollments (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  arm text NOT NULL CHECK(arm IN ('calibration','validation')),
  field_season text NOT NULL,
  manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  active boolean NOT NULL DEFAULT true,
  next_review timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_review timestamptz,
  last_code text,
  last_scored_sequence integer NOT NULL DEFAULT 0,
  withdrawn_by text,
  withdrawn_reason text,
  withdrawn_at timestamptz,
  CHECK(active=(withdrawn_at IS NULL)),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,protocol_id,id),
  UNIQUE(org_id,protocol_id,season_id),
  UNIQUE(org_id,protocol_id,field_id,field_season),
  FOREIGN KEY(org_id,protocol_id) REFERENCES field_learning.crop_protocols(org_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,zone_id,boundary_id,season_id)
    REFERENCES field_learning.zone_seasons(org_id,field_id,zone_id,boundary_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX crop_live_enrollment ON field_learning.crop_enrollments(org_id,season_id) WHERE active;
--> statement-breakpoint
CREATE INDEX crop_enrollment_review ON field_learning.crop_enrollments(org_id,next_review,id) WHERE active AND arm='validation';
--> statement-breakpoint
CREATE INDEX crop_enrollment_field ON field_learning.crop_enrollments(org_id,field_id,active,season_id);
--> statement-breakpoint
CREATE TABLE field_learning.crop_forecasts (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  enrollment_id text NOT NULL,
  issued_day date NOT NULL,
  cutoff_at timestamptz NOT NULL,
  target_day date NOT NULL,
  horizon integer NOT NULL CHECK(horizon IN (1,3,7)),
  manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
  CHECK(target_day=issued_day+horizon-1),
  UNIQUE(org_id,protocol_id,enrollment_id,id),
  UNIQUE(org_id,enrollment_id,issued_day,horizon),
  FOREIGN KEY(org_id,protocol_id,enrollment_id) REFERENCES field_learning.crop_enrollments(org_id,protocol_id,id)
);
--> statement-breakpoint
CREATE INDEX crop_forecast_due ON field_learning.crop_forecasts(org_id,enrollment_id,target_day,id);
--> statement-breakpoint
CREATE TABLE field_learning.crop_scores (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  enrollment_id text NOT NULL,
  forecast_id text NOT NULL,
  version integer NOT NULL CHECK(version>=1),
  status text NOT NULL CHECK(status IN ('matched','needs_data','excluded')),
  evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object'),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  evaluated_at timestamptz NOT NULL,
  UNIQUE(org_id,forecast_id,version),
  FOREIGN KEY(org_id,protocol_id,enrollment_id,forecast_id)
    REFERENCES field_learning.crop_forecasts(org_id,protocol_id,enrollment_id,id)
);
--> statement-breakpoint
CREATE INDEX crop_score_history ON field_learning.crop_scores(org_id,protocol_id,forecast_id,version DESC);
--> statement-breakpoint
CREATE TABLE field_learning.crop_reports (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  revision integer NOT NULL CHECK(revision>=1),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  report jsonb NOT NULL CHECK(jsonb_typeof(report)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,protocol_id,id),
  UNIQUE(org_id,protocol_id,revision),
  UNIQUE(org_id,protocol_id,digest),
  FOREIGN KEY(org_id,protocol_id) REFERENCES field_learning.crop_protocols(org_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.crop_decisions (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  report_id text NOT NULL,
  previous_id text,
  revision integer NOT NULL CHECK(revision>=1),
  action text NOT NULL CHECK(action IN ('endorse_research','reject','pause')),
  reason text NOT NULL CHECK(length(reason)>=12),
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,protocol_id,id),
  UNIQUE(org_id,protocol_id,revision),
  FOREIGN KEY(org_id,protocol_id,report_id) REFERENCES field_learning.crop_reports(org_id,protocol_id,id),
  FOREIGN KEY(org_id,protocol_id,previous_id) REFERENCES field_learning.crop_decisions(org_id,protocol_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.crop_scenarios (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,season_id,digest),
  FOREIGN KEY(org_id,field_id,zone_id,boundary_id,season_id)
    REFERENCES field_learning.zone_seasons(org_id,field_id,zone_id,boundary_id,id)
);
--> statement-breakpoint
CREATE INDEX crop_scenario_scope ON field_learning.crop_scenarios(org_id,field_id,season_id,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE field_learning.crop_fit_attempts (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  protocol_id text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,protocol_id,digest),
  FOREIGN KEY(org_id,protocol_id) REFERENCES field_learning.crop_protocols(org_id,id)
);
--> statement-breakpoint
CREATE INDEX crop_fit_attempt_archive ON field_learning.crop_fit_attempts(org_id,protocol_id,created_at DESC);
--> statement-breakpoint
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['crop_protocols','crop_enrollments','crop_forecasts','crop_scores','crop_reports','crop_decisions','crop_scenarios','crop_fit_attempts'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY organization_scope ON field_learning.%I USING (org_id = current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id = current_setting(''agromax.terra_org'',true))',name);
  END LOOP;
END $$;
