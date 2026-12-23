CREATE TABLE field_learning.field_stations (
 org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL, actor_id text NOT NULL,
 geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), next_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,field_id,id),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX station_worker_due ON field_learning.field_stations(org_id,next_at) WHERE next_at IS NOT NULL;
--> statement-breakpoint
CREATE TABLE field_learning.station_rehearsals (
 org_id text NOT NULL,field_id text NOT NULL,station_id text NOT NULL,id text NOT NULL,
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('calendar','manual')), slot timestamptz,
 manifest jsonb NOT NULL, summary jsonb NOT NULL, scout_id text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,field_id,id),
 UNIQUE(org_id,field_id,station_id,digest), UNIQUE(org_id,field_id,station_id,slot),
 CHECK((mode='calendar')=(slot IS NOT NULL)),
 FOREIGN KEY(org_id,field_id,station_id) REFERENCES field_learning.field_stations(org_id,field_id,id) ON DELETE CASCADE,
 FOREIGN KEY(org_id,field_id,scout_id) REFERENCES field_learning.live_scout_sessions(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX station_rehearsal_archive ON field_learning.station_rehearsals(org_id,field_id,station_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.field_stations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.field_stations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.station_rehearsals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.station_rehearsals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY station_scope ON field_learning.field_stations USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY station_scope ON field_learning.station_rehearsals USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.field_stations,field_learning.station_rehearsals FROM PUBLIC;
