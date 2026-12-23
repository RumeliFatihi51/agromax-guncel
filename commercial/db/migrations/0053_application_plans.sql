CREATE TABLE field_learning.application_plans (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL, geometry text NOT NULL,
  state text NOT NULL CHECK (state IN ('draft','approved','completed','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  plan jsonb NOT NULL, outcome jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,id),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX application_plans_field_time ON field_learning.application_plans(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.application_events (
  org_id text NOT NULL, field_id text NOT NULL, plan_id text NOT NULL, mutation text NOT NULL,
  actor_id text NOT NULL, version integer NOT NULL, action text NOT NULL, digest text NOT NULL, snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,mutation),
  FOREIGN KEY (org_id,field_id,plan_id) REFERENCES field_learning.application_plans(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX application_events_plan ON field_learning.application_events(org_id,field_id,plan_id,version DESC);
--> statement-breakpoint
ALTER TABLE field_learning.application_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.application_plans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.application_plans USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.application_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.application_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.application_events USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.application_plans,field_learning.application_events FROM PUBLIC;
