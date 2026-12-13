CREATE TABLE field_learning.zone_twins (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,id),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_boundaries (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  field_revision text NOT NULL CHECK (field_revision ~ '^[a-f0-9]{64}$'),
  shape_digest text NOT NULL CHECK (shape_digest ~ '^[a-f0-9]{64}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 72),
  boundary jsonb NOT NULL CHECK (jsonb_typeof(boundary)='object'),
  origin jsonb NOT NULL CHECK (jsonb_typeof(origin)='object'),
  area_m2 double precision NOT NULL CHECK (area_m2 >= 1 AND area_m2 <= 100000000),
  state text NOT NULL CHECK (state IN ('active','archived')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 4 AND 240),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,id),
  UNIQUE (zone_id,version),
  FOREIGN KEY (org_id,field_id,zone_id) REFERENCES field_learning.zone_twins(org_id,field_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_seasons (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  sowing_day date NOT NULL,
  crop_profile text NOT NULL,
  UNIQUE (org_id,field_id,zone_id,boundary_id,id),
  UNIQUE (boundary_id,sowing_day),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id)
    REFERENCES field_learning.zone_boundaries(org_id,field_id,zone_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_inputs (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  kind text NOT NULL CHECK (kind IN ('settings','soil','irrigation','weather','forecast','moisture','parcel_weather','parcel_forecast','withdrawal')),
  replaces_id text,
  original_digest text NOT NULL CHECK (original_digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  UNIQUE (season_id,sequence),
  UNIQUE (season_id,replaces_id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id)
    REFERENCES field_learning.zone_seasons(org_id,field_id,zone_id,boundary_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id,replaces_id)
    REFERENCES field_learning.zone_inputs(org_id,field_id,zone_id,boundary_id,season_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.zone_assessments (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  as_of_day date NOT NULL,
  cutoff_at timestamptz NOT NULL,
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('current','historical')),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (season_id,kind,digest),
  UNIQUE (org_id,field_id,zone_id,boundary_id,season_id,id),
  FOREIGN KEY (org_id,field_id,zone_id,boundary_id,season_id)
    REFERENCES field_learning.zone_seasons(org_id,field_id,zone_id,boundary_id,id)
);
--> statement-breakpoint
CREATE INDEX zone_twins_field ON field_learning.zone_twins (org_id,field_id,created_at,id);
--> statement-breakpoint
CREATE INDEX zone_boundaries_history ON field_learning.zone_boundaries (org_id,field_id,zone_id,version DESC);
--> statement-breakpoint
CREATE INDEX zone_inputs_cutoff ON field_learning.zone_inputs (org_id,field_id,zone_id,season_id,created_at,sequence);
--> statement-breakpoint
CREATE INDEX zone_assessments_history ON field_learning.zone_assessments (org_id,field_id,zone_id,season_id,as_of_day DESC,created_at DESC,id);
--> statement-breakpoint
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['zone_twins','zone_boundaries','zone_seasons','zone_inputs','zone_assessments'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY organization_scope ON field_learning.%I USING (org_id = current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id = current_setting(''agromax.terra_org'',true))',name);
  END LOOP;
END $$;
