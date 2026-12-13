CREATE TABLE field_learning.zone_economy_tariffs (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  previous_id text,
  revision integer NOT NULL CHECK (revision>0),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on>=starts_on),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,digest),
  UNIQUE (previous_id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,previous_id) REFERENCES field_learning.zone_economy_tariffs(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id) REFERENCES field_learning.zone_seasons(org_id,field_id,zone_id,boundary_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_economy_runs (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  handoff_id text NOT NULL,
  tariff_id text NOT NULL,
  method text NOT NULL,
  request_id text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,request_id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,handoff_id) REFERENCES field_learning.zone_reason_handoffs(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,tariff_id) REFERENCES field_learning.zone_economy_tariffs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_economy_plans (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  run_id text NOT NULL,
  candidate_digest text NOT NULL CHECK (candidate_digest ~ '^[a-f0-9]{64}$'),
  request_id text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'confirmed' CHECK (state IN ('confirmed','closed','canceled')),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  closed_at timestamptz,
  close_note text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,request_id),
  CHECK ((state='confirmed')=(closed_at IS NULL)),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,run_id) REFERENCES field_learning.zone_economy_runs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_economy_slots (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  plan_id text NOT NULL,
  work_on date NOT NULL,
  resource text NOT NULL CHECK (resource ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440 AND end_minute>start_minute),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','performed','skipped','canceled')),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE(plan_id,work_on),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,plan_id) REFERENCES field_learning.zone_economy_plans(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_economy_actuals (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  plan_id text NOT NULL,
  slot_id text NOT NULL,
  previous_id text,
  receipt_id text,
  performed_on date NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  outcome text NOT NULL CHECK (outcome IN ('performed','skipped')),
  request_id text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE(slot_id,revision),
  UNIQUE(season_id,request_id),
  UNIQUE(previous_id),
  CHECK ((outcome='performed')=(receipt_id IS NOT NULL)),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,plan_id) REFERENCES field_learning.zone_economy_plans(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,slot_id) REFERENCES field_learning.zone_economy_slots(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,receipt_id) REFERENCES field_learning.zone_inputs(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,previous_id) REFERENCES field_learning.zone_economy_actuals(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_economy_events (
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$') PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  plan_id text NOT NULL,
  slot_id text,
  request_id text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  event text NOT NULL CHECK (event IN ('confirmed','canceled','actual_recorded','actual_revised','closed','expense_batch')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(plan_id,request_id,event),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,plan_id) REFERENCES field_learning.zone_economy_plans(org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,slot_id) REFERENCES field_learning.zone_economy_slots(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE INDEX zone_economy_tariffs_scope ON field_learning.zone_economy_tariffs (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_economy_runs_scope ON field_learning.zone_economy_runs (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_economy_plans_scope ON field_learning.zone_economy_plans (org_id,field_id,zone_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_economy_slots_resource ON field_learning.zone_economy_slots (org_id,field_id,resource,work_on,start_minute)
  WHERE state IN ('pending','performed');
--> statement-breakpoint
CREATE INDEX zone_economy_slots_shared ON field_learning.zone_economy_slots (org_id,resource,work_on,start_minute)
  WHERE state IN ('pending','performed');
--> statement-breakpoint
CREATE INDEX zone_economy_slots_plan ON field_learning.zone_economy_slots (org_id,field_id,plan_id,work_on);
--> statement-breakpoint
CREATE INDEX zone_economy_actuals_plan ON field_learning.zone_economy_actuals (org_id,field_id,plan_id,slot_id,revision DESC);
--> statement-breakpoint
CREATE INDEX zone_economy_actuals_day ON field_learning.zone_economy_actuals (org_id,field_id,zone_id,boundary_id,season_id,performed_on)
  WHERE outcome='performed';
--> statement-breakpoint
CREATE INDEX zone_economy_events_plan ON field_learning.zone_economy_events (org_id,field_id,plan_id,created_at,id);
--> statement-breakpoint
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['zone_economy_tariffs','zone_economy_runs','zone_economy_plans',
    'zone_economy_slots','zone_economy_actuals','zone_economy_events'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY organization_scope ON field_learning.%I USING (org_id = current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id = current_setting(''agromax.terra_org'',true))',name);
  END LOOP;
END $$;
