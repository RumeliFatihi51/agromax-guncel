CREATE TABLE field_learning.experiments (
  id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  digest text NOT NULL, method text NOT NULL, status text NOT NULL CHECK (status IN ('needs_data','rejected','review_ready')),
  manifest jsonb NOT NULL, report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id,digest)
);
--> statement-breakpoint
CREATE INDEX field_learning_experiments_org ON field_learning.experiments (org_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.experiment_schedule (
  org_id text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL
);
--> statement-breakpoint
ALTER TABLE field_learning.experiments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.experiments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.experiment_schedule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.experiment_schedule FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY learning_experiment_tenant ON field_learning.experiments USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY learning_schedule_tenant ON field_learning.experiment_schedule USING (org_id = current_setting('agromax.terra_org',true)) WITH CHECK (org_id = current_setting('agromax.terra_org',true));
