CREATE TABLE field_learning.scout_entries (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  field_id text NOT NULL,
  actor_id text NOT NULL,
  mutation text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$'),
  kind text NOT NULL CHECK (kind IN ('observation','measurement','task')),
  digest text NOT NULL,
  capture jsonb NOT NULL,
  accepted jsonb NOT NULL,
  entry jsonb NOT NULL,
  photo text CHECK (char_length(photo) <= 720000),
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,actor_id,mutation),
  UNIQUE(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX scout_by_field ON field_learning.scout_entries(org_id,field_id,synced_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.scout_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.scout_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scout_org_scope ON field_learning.scout_entries USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.scout_entries FROM PUBLIC;
