ALTER TABLE terra_brain.jobs DROP CONSTRAINT jobs_kind_check;
--> statement-breakpoint
ALTER TABLE terra_brain.jobs ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('import','water_balance','forecast','evaluation','research','replay','pilot_backtest'));
--> statement-breakpoint
CREATE TABLE field_learning.pilot_reports (
  id text PRIMARY KEY, org_id text NOT NULL, field_id text NOT NULL, geometry text NOT NULL, season integer NOT NULL,
  digest text NOT NULL, issued_at timestamptz NOT NULL, synthetic boolean NOT NULL,
  manifest jsonb NOT NULL, result jsonb NOT NULL,
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id),
  UNIQUE (org_id,field_id,geometry,season,digest),
  UNIQUE (org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX learning_pilot_history ON field_learning.pilot_reports(org_id,field_id,season,issued_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.pilot_matches (
  id text PRIMARY KEY, org_id text NOT NULL, field_id text NOT NULL, geometry text NOT NULL, season integer NOT NULL,
  report_id text NOT NULL, horizon integer NOT NULL CHECK (horizon IN (1,3,7)),
  measurement_id text NOT NULL, irrigation_id text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id,field_id,report_id) REFERENCES field_learning.pilot_reports(org_id,field_id,id),
  UNIQUE (org_id,report_id,horizon,measurement_id,irrigation_id)
);
--> statement-breakpoint
CREATE INDEX learning_pilot_matches ON field_learning.pilot_matches(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.pilot_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.pilot_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.pilot_matches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.pilot_matches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_pilot_report_scope ON field_learning.pilot_reports
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY learning_pilot_match_scope ON field_learning.pilot_matches
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE TABLE field_learning.pilot_protocols (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  method text NOT NULL, actor_id text NOT NULL, limits jsonb NOT NULL, reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id,method)
);
--> statement-breakpoint
ALTER TABLE field_learning.pilot_protocols ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.pilot_protocols FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_pilot_protocol_scope ON field_learning.pilot_protocols
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
