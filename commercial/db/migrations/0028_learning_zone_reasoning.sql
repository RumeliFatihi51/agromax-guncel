CREATE TABLE field_learning.zone_reason_runs (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  assessment_id text NOT NULL,
  method text NOT NULL,
  as_of_day date NOT NULL,
  cutoff_at timestamptz NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,digest),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,assessment_id)
    REFERENCES field_learning.zone_assessments(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_reason_checks (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  run_id text NOT NULL,
  protocol text NOT NULL,
  target jsonb,
  control_target jsonb,
  observed_on date,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','observed','canceled')),
  recorded_by text NOT NULL,
  observer_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz,
  payload jsonb,
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (run_id,protocol),
  CHECK ((state = 'open') = (closed_at IS NULL)),
  CHECK ((observed_on IS NOT NULL) = (state = 'observed')),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,run_id)
    REFERENCES field_learning.zone_reason_runs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_reason_handoffs (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  reasoning_id text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,digest),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,reasoning_id)
    REFERENCES field_learning.zone_reason_runs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_reason_refresh (
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text PRIMARY KEY,
  checked_at timestamptz NOT NULL,
  reasoning_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('current','refreshed','blocked')),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,reasoning_id)
    REFERENCES field_learning.zone_reason_runs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE INDEX zone_reason_history ON field_learning.zone_reason_runs (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_reason_run_current ON field_learning.zone_reason_runs (org_id,field_id,zone_id,boundary_id,season_id,cutoff_at DESC,id DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX zone_reason_receipt_one ON field_learning.zone_reason_checks (season_id,(payload #>> '{observation,receipt,id}'))
  WHERE state='observed' AND payload #>> '{observation,receipt,id}' IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX zone_reason_scene_one ON field_learning.zone_reason_checks (season_id,(payload #>> '{observation,key}'))
  WHERE state='observed' AND payload #>> '{observation,key}' IS NOT NULL;
--> statement-breakpoint
CREATE INDEX zone_reason_checks_scope ON field_learning.zone_reason_checks (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_reason_handoff_scope ON field_learning.zone_reason_handoffs (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['zone_reason_runs','zone_reason_checks','zone_reason_handoffs','zone_reason_refresh'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY organization_scope ON field_learning.%I USING (org_id = current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id = current_setting(''agromax.terra_org'',true))',name);
  END LOOP;
END $$;
