CREATE TABLE field_learning.earth_consent (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  geometry text NOT NULL,
  version integer NOT NULL CHECK(version > 0),
  allowed boolean NOT NULL,
  actor_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id)
);
--> statement-breakpoint
CREATE TABLE field_learning.earth_consent_events (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  version integer NOT NULL,
  geometry text NOT NULL,
  allowed boolean NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,version)
);
--> statement-breakpoint
CREATE TABLE field_learning.earth_runs (
  org_id text NOT NULL REFERENCES organizations(id),
  id text NOT NULL,
  field_id text NOT NULL,
  geometry text NOT NULL,
  question text NOT NULL CHECK(question IN ('water','cover')),
  digest text NOT NULL,
  receipt jsonb NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id),
  UNIQUE(org_id,field_id,digest)
);
--> statement-breakpoint
CREATE INDEX earth_runs_field ON field_learning.earth_runs(org_id,field_id,created_at DESC);
--> statement-breakpoint
CREATE TABLE field_learning.earth_releases (
  period text PRIMARY KEY,
  summary jsonb NOT NULL,
  members jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
ALTER TABLE field_learning.earth_consent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.earth_consent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY earth_consent_scope ON field_learning.earth_consent
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY earth_consent_release_reader ON field_learning.earth_consent FOR SELECT
  USING (current_setting('agromax.earth_release',true)='true');
--> statement-breakpoint
ALTER TABLE field_learning.earth_consent_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.earth_consent_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY earth_consent_event_scope ON field_learning.earth_consent_events
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.earth_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.earth_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY earth_run_scope ON field_learning.earth_runs
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.earth_releases ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.earth_releases FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY earth_release_internal ON field_learning.earth_releases
  USING (current_setting('agromax.earth_release',true)='true')
  WITH CHECK (current_setting('agromax.earth_release',true)='true');
