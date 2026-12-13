CREATE TABLE field_learning.decision_run_sources (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  run_id text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN
    ('field','record','analysis','dataset','pilot','discovery','discovery_review','water_run','balance_run')),
  source_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('input','context')),
  revision text,
  detail jsonb NOT NULL,
  PRIMARY KEY (org_id,field_id,track_id,run_id,source_type,source_id),
  FOREIGN KEY (org_id,field_id,track_id)
    REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX decision_sources_reverse ON field_learning.decision_run_sources(org_id,field_id,source_type,source_id,track_id);
--> statement-breakpoint
CREATE TABLE field_learning.decision_run_receipts (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  run_id text NOT NULL,
  geometry text NOT NULL,
  run_digest text NOT NULL,
  result_digest text NOT NULL,
  manifest_method text NOT NULL,
  projection_digest text NOT NULL,
  source_count integer NOT NULL CHECK (source_count > 0),
  window_start date NOT NULL,
  window_end date NOT NULL,
  evidence_cutoff timestamptz,
  synthetic boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,track_id,run_id),
  FOREIGN KEY (org_id,field_id,track_id)
    REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE,
  CHECK (window_start<=window_end)
);
--> statement-breakpoint
CREATE TABLE field_learning.decision_memory_actions (
  org_id text NOT NULL,
  field_id text NOT NULL,
  mutation text NOT NULL,
  actor text NOT NULL,
  action text NOT NULL CHECK (action IN ('pause','resume','retry')),
  track_id text,
  event_id text,
  request_digest text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,mutation),
  FOREIGN KEY(org_id,field_id,track_id)
    REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,event_id)
    REFERENCES field_learning.platform_events(org_id,field_id,id) ON DELETE CASCADE,
  CHECK ((action='retry' AND event_id IS NOT NULL AND track_id IS NULL)
    OR (action IN ('pause','resume') AND event_id IS NULL AND track_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX decision_memory_one_recovery_per_failure
 ON field_learning.decision_memory_actions(org_id,field_id,event_id) WHERE action='retry';
--> statement-breakpoint
CREATE INDEX decision_memory_actions_timeline
 ON field_learning.decision_memory_actions(org_id,field_id,created_at DESC,mutation DESC);
--> statement-breakpoint
ALTER TABLE field_learning.decision_run_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_run_sources FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_run_sources_org ON field_learning.decision_run_sources
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_run_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_run_receipts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_run_receipts_org ON field_learning.decision_run_receipts
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_memory_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_memory_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_memory_actions_org ON field_learning.decision_memory_actions
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
