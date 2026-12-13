CREATE TABLE field_learning.discovery_cases (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  signal jsonb NOT NULL CHECK(jsonb_typeof(signal)='object'),
  signal_day date NOT NULL,
  synthetic boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,field_id,id),
  UNIQUE(org_id,field_id,geometry,fingerprint),
  FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX discovery_case_index ON field_learning.discovery_cases(org_id,field_id,geometry,signal_day DESC,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE field_learning.discovery_checks (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  case_id text NOT NULL,
  actor_id text NOT NULL,
  observed_on date NOT NULL,
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,field_id,case_id,fingerprint),
  FOREIGN KEY(org_id,field_id,case_id) REFERENCES field_learning.discovery_cases(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX discovery_checks_index ON field_learning.discovery_checks(org_id,field_id,case_id,created_at,id);
--> statement-breakpoint
CREATE TABLE field_learning.discovery_reviews (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
  org_id text NOT NULL,
  field_id text NOT NULL,
  case_id text NOT NULL,
  method text NOT NULL,
  input_digest text NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
  result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  cutoff_at timestamptz NOT NULL,
  UNIQUE(org_id,field_id,case_id,cutoff_at),
  FOREIGN KEY(org_id,field_id,case_id) REFERENCES field_learning.discovery_cases(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX discovery_reviews_index ON field_learning.discovery_reviews(org_id,field_id,case_id,cutoff_at DESC,id DESC);
--> statement-breakpoint
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['discovery_cases','discovery_checks','discovery_reviews'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY org_scope ON field_learning.%I USING (org_id=current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id=current_setting(''agromax.terra_org'',true))',table_name);
  END LOOP;
END $$;
