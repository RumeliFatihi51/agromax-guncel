CREATE TABLE field_learning.farm_operations (
  org_id text NOT NULL REFERENCES organizations(id),
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  field_id text NOT NULL,
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  revision integer NOT NULL DEFAULT 1 CHECK(revision > 0),
  state text NOT NULL CHECK(state IN ('draft','approved','completed','cancelled')),
  plan jsonb NOT NULL,
  outcome jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id)
);
--> statement-breakpoint
CREATE INDEX farm_operations_field ON field_learning.farm_operations(org_id,field_id,created_at DESC);
--> statement-breakpoint
CREATE TABLE field_learning.farm_operation_events (
  org_id text NOT NULL,
  operation_id text NOT NULL,
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  actor text NOT NULL,
  kind text NOT NULL,
  revision integer NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,operation_id) REFERENCES field_learning.farm_operations(org_id,id)
);
--> statement-breakpoint
CREATE INDEX farm_operation_events_history ON field_learning.farm_operation_events(org_id,operation_id,created_at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.farm_operations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.farm_operations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY farm_operations_org ON field_learning.farm_operations
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.farm_operation_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.farm_operation_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY farm_operation_events_org ON field_learning.farm_operation_events
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
