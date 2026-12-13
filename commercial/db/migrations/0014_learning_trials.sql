CREATE UNIQUE INDEX learning_experiments_org_id ON field_learning.experiments(org_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.trials (
  id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  experiment_id text NOT NULL, method text NOT NULL, state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','stopped')),
  actor_id text NOT NULL, reason text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), stopped_at timestamptz,
  FOREIGN KEY (org_id,experiment_id) REFERENCES field_learning.experiments(org_id,id),
  UNIQUE (org_id,id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX learning_one_active_trial ON field_learning.trials(org_id) WHERE state='active';
--> statement-breakpoint
CREATE TABLE field_learning.trial_predictions (
  id text PRIMARY KEY, org_id text NOT NULL, trial_id text NOT NULL, field_id text NOT NULL, run_id text NOT NULL,
  geometry text NOT NULL, scene_day text NOT NULL, crop text NOT NULL, season text NOT NULL,
  current_action text NOT NULL CHECK (current_action IN ('inspect','monitor')),
  candidate_action text NOT NULL CHECK (candidate_action IN ('inspect','monitor')),
  requested boolean NOT NULL, audit_block integer NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(), review_through text NOT NULL,
  FOREIGN KEY (org_id,trial_id) REFERENCES field_learning.trials (org_id,id),
  FOREIGN KEY (org_id,field_id,run_id) REFERENCES field_learning.runs (org_id,field_id,id),
  UNIQUE (org_id,trial_id,field_id,geometry,scene_day)
);
--> statement-breakpoint
CREATE INDEX learning_trial_predictions_org ON field_learning.trial_predictions(org_id,trial_id,issued_at,id);
--> statement-breakpoint
CREATE INDEX learning_trial_predictions_episode ON field_learning.trial_predictions(org_id,field_id,geometry,scene_day,issued_at);
--> statement-breakpoint
CREATE UNIQUE INDEX learning_trial_one_audit_per_block ON field_learning.trial_predictions(org_id,trial_id,field_id,audit_block) WHERE requested;
--> statement-breakpoint
ALTER TABLE field_learning.trials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.trials FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.trial_predictions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.trial_predictions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_trials_tenant ON field_learning.trials USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY learning_trial_predictions_tenant ON field_learning.trial_predictions USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE UNIQUE INDEX learning_trial_prediction_identity ON field_learning.trial_predictions(org_id,field_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.trial_visits (
  id text PRIMARY KEY, org_id text NOT NULL, field_id text NOT NULL, prediction_id text NOT NULL,
  actor_id text NOT NULL, observed_on text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('confirmed','not_observed','inconclusive')),
  note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id,field_id,prediction_id) REFERENCES field_learning.trial_predictions (org_id,field_id,id),
  UNIQUE (org_id,prediction_id,actor_id)
);
--> statement-breakpoint
ALTER TABLE field_learning.trial_visits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.trial_visits FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_trial_visits_tenant ON field_learning.trial_visits USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
