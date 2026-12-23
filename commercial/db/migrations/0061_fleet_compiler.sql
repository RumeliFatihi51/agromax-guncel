CREATE TABLE field_learning.fleet_assets (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, id text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0), data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,id)
);
--> statement-breakpoint
CREATE TABLE field_learning.fleet_plans (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, id text NOT NULL, parent_id text,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'), result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL, result jsonb NOT NULL, actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id), UNIQUE(org_id,digest),
  FOREIGN KEY(org_id,parent_id) REFERENCES field_learning.fleet_plans(org_id,id) DEFERRABLE INITIALLY DEFERRED
);
--> statement-breakpoint
CREATE INDEX fleet_recent ON field_learning.fleet_plans(org_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.fleet_assets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fleet_assets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fleet_plans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fleet_plans FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.fleet_assets USING(org_id=current_setting('agromax.terra_org',true))
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.fleet_plans USING(org_id=current_setting('agromax.terra_org',true))
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.fleet_assets,field_learning.fleet_plans FROM PUBLIC;
