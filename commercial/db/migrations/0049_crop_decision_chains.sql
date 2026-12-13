
CREATE TABLE field_learning.crop_decision_chains (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  zone_id text NOT NULL,
  boundary_id text NOT NULL,
  season_id text NOT NULL,
  assessment_id text NOT NULL,
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  revision integer NOT NULL CHECK(revision>0),
  previous_id text,
  method text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,assessment_id),
  UNIQUE(org_id,field_id,boundary_id,season_id,revision),
  FOREIGN KEY(org_id,field_id,previous_id) REFERENCES field_learning.crop_decision_chains(org_id,field_id,id) DEFERRABLE INITIALLY DEFERRED
);
--> statement-breakpoint
CREATE INDEX crop_decision_field_idx ON field_learning.crop_decision_chains(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.crop_decision_scenarios (
  org_id text NOT NULL,
  field_id text NOT NULL,
  decision_id text NOT NULL,
  scenario_id text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  actor text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,decision_id,scenario_id),
  FOREIGN KEY(org_id,field_id,decision_id) REFERENCES field_learning.crop_decision_chains(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX crop_decision_operation_idx ON field_learning.farm_operations(org_id,field_id,(plan #>> '{cropDecision,id}'))
  WHERE plan ? 'cropDecision';
--> statement-breakpoint
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['crop_decision_chains','crop_decision_scenarios'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY org_scope ON field_learning.%I USING (org_id=current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id=current_setting(''agromax.terra_org'',true))',table_name);
  END LOOP;
END $$;
