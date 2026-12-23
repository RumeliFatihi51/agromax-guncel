CREATE TABLE field_learning.live_scout_sessions (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
  geometry text NOT NULL, actor_id text NOT NULL, label text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('observation','rehearsal')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  stage integer NOT NULL DEFAULT 0 CHECK(stage BETWEEN 0 AND 6),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  pulse jsonb, application_id text,
  PRIMARY KEY (org_id,field_id,id),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,field_id,application_id) REFERENCES field_learning.application_plans(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX live_scout_sessions_recent ON field_learning.live_scout_sessions(org_id,field_id,started_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.live_scout_events (
  org_id text NOT NULL, field_id text NOT NULL, session_id text NOT NULL, mutation text NOT NULL,
  version integer NOT NULL, actor_id text NOT NULL, hash text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,session_id,mutation),
  UNIQUE (org_id,field_id,session_id,version),
  FOREIGN KEY(org_id,field_id,session_id) REFERENCES field_learning.live_scout_sessions(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE field_learning.live_scout_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.live_scout_sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.live_scout_sessions USING(org_id=current_setting('agromax.terra_org',true))
  WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.live_scout_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.live_scout_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.live_scout_events USING(org_id=current_setting('agromax.terra_org',true))
  WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.live_scout_sessions,field_learning.live_scout_events FROM PUBLIC;
