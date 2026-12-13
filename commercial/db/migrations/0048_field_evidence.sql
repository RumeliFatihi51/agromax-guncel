
CREATE TABLE field_learning.field_studies (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  actor text NOT NULL,
  mutation text NOT NULL CHECK(mutation ~ '^[a-f0-9]{32}$'),
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK(state IN ('proposed','active','closed')),
  method text NOT NULL,
  protocol jsonb NOT NULL CHECK(jsonb_typeof(protocol)='object'),
  source jsonb NOT NULL CHECK(jsonb_typeof(source)='object'),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  approval jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,mutation)
);
--> statement-breakpoint
CREATE INDEX field_studies_parcel ON field_learning.field_studies(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.field_study_events (
  org_id text NOT NULL,
  field_id text NOT NULL,
  study_id text NOT NULL,
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  actor text NOT NULL,
  mutation text NOT NULL CHECK(mutation ~ '^[a-f0-9]{32}$'),
  kind text NOT NULL CHECK(kind IN ('approve','sample','sample_batch','intervention','report','close')),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  received_at timestamptz NOT NULL,
  seq int NOT NULL CHECK(seq>0),
  PRIMARY KEY(org_id,field_id,study_id,id),
  UNIQUE(org_id,mutation),
  UNIQUE(org_id,field_id,study_id,seq),
  FOREIGN KEY(org_id,field_id,study_id) REFERENCES field_learning.field_studies(org_id,field_id,id)
);
--> statement-breakpoint
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['field_studies','field_study_events'] LOOP
    EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY org_scope ON field_learning.%I USING (org_id=current_setting(''agromax.terra_org'',true)) WITH CHECK (org_id=current_setting(''agromax.terra_org'',true))',table_name);
  END LOOP;
END $$;
