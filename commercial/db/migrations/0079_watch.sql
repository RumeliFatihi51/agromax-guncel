CREATE TABLE field_learning.active_watch (
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 field_id text NOT NULL, geometry text NOT NULL, checked_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL, revision bigint NOT NULL CHECK(revision>0),
 topics jsonb NOT NULL CHECK(jsonb_typeof(topics)='array'),
 missing jsonb NOT NULL CHECK(jsonb_typeof(missing)='array'),
 PRIMARY KEY(org_id,field_id)
);
--> statement-breakpoint
CREATE INDEX watch_latest ON field_learning.active_watch(org_id,checked_at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.active_watch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.active_watch FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY watch_scope ON field_learning.active_watch USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
