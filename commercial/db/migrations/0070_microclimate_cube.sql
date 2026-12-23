
CREATE TABLE field_learning.environment_observations (
 org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
 geometry text NOT NULL CHECK (geometry ~ '^[a-f0-9]{64}$'),
 captured_at timestamptz NOT NULL, available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 payload jsonb NOT NULL, digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'), actor_id text NOT NULL,
 PRIMARY KEY(org_id,field_id,id), UNIQUE(org_id,field_id,digest),
 CHECK (captured_at<=available_at),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX environment_observation_history ON field_learning.environment_observations(org_id,field_id,geometry,captured_at DESC,available_at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.environment_observations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.environment_observations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY environment_org ON field_learning.environment_observations USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE TABLE field_learning.environment_runs (
 org_id text NOT NULL,field_id text NOT NULL,id text NOT NULL,
 geometry text NOT NULL CHECK (geometry ~ '^[a-f0-9]{64}$'),
 kind text NOT NULL CHECK (kind IN ('climate','cube')),
 digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
 result_digest text NOT NULL CHECK (result_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_id text NOT NULL,
 manifest jsonb NOT NULL, summary jsonb NOT NULL,
 PRIMARY KEY(org_id,field_id,id), UNIQUE(org_id,field_id,kind,digest),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX environment_run_history ON field_learning.environment_runs(org_id,field_id,geometry,kind,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.environment_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.environment_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY environment_org ON field_learning.environment_runs USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.environment_observations,field_learning.environment_runs FROM PUBLIC;

