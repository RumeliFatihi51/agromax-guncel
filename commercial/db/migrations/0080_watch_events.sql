CREATE TABLE field_learning.watch_events (
 org_id text NOT NULL, field_id text NOT NULL, geometry text NOT NULL,
 topic text NOT NULL CHECK(topic IN ('sensors','vision','solar','microclimate','soil-twin')),
 priority integer NOT NULL CHECK(priority BETWEEN 1 AND 100),
 revision bigint NOT NULL, at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,field_id,topic,revision),
 FOREIGN KEY(org_id,field_id) REFERENCES field_learning.active_watch(org_id,field_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX watch_event_latest ON field_learning.watch_events(org_id,field_id,at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.watch_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.watch_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY event_scope ON field_learning.watch_events USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
