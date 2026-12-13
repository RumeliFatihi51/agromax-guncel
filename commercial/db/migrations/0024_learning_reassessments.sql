CREATE TABLE field_learning.reassessment_signals (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  geometry text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('measurement','spatial_analysis','research_import','water_balance')),
  source_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  eligible_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','applied','superseded','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  run_id text,
  error_code text,
  finished_at timestamptz,
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id),
  FOREIGN KEY (org_id,field_id,run_id) REFERENCES field_learning.runs(org_id,field_id,id),
  UNIQUE (org_id,field_id,geometry,source_kind,source_id),
  CHECK ((state='applied')=(run_id IS NOT NULL)),
  CHECK ((state='queued')=(finished_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX learning_signal_due ON field_learning.reassessment_signals(org_id,eligible_at,field_id)
  WHERE state='queued';
--> statement-breakpoint
CREATE INDEX learning_signal_history ON field_learning.reassessment_signals(org_id,field_id,created_at DESC,id);
--> statement-breakpoint
ALTER TABLE field_learning.reassessment_signals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.reassessment_signals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_signal_scope ON field_learning.reassessment_signals
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
