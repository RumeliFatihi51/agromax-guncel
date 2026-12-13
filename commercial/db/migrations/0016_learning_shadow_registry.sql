ALTER TABLE terra_brain.jobs DROP CONSTRAINT jobs_kind_check;
--> statement-breakpoint
ALTER TABLE terra_brain.jobs ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('import','water_balance','forecast','evaluation','research','replay','pilot_backtest','pilot_intake'));
--> statement-breakpoint
CREATE INDEX learning_matches_shadow_series ON field_learning.pilot_matches (org_id, (result #>> '{shadow,modelId}'), horizon)
  WHERE jsonb_typeof(result #> '{shadow,estimateMm}')='number';
--> statement-breakpoint
CREATE INDEX learning_region_history_day ON field_learning.spatial_jobs(org_id,field_id,geometry,(manifest #>> '{frames,2,day}'))
  WHERE state IN ('ready','unavailable','failed');
--> statement-breakpoint
CREATE TABLE field_learning.shadow_decisions (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  revision integer NOT NULL CHECK (revision>0),
  action text NOT NULL CHECK (action IN ('activate','rollback','pause')),
  job_id text,
  actor_id text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id,revision),
  FOREIGN KEY (org_id,job_id) REFERENCES terra_brain.jobs(org_id,id),
  CHECK ((action='pause')=(job_id IS NULL))
);
--> statement-breakpoint
ALTER TABLE field_learning.shadow_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.shadow_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_shadow_decision_scope ON field_learning.shadow_decisions
  USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
