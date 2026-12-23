CREATE TABLE field_learning.roi_mrv_reports (
  org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL,
  geometry text NOT NULL, boundary_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('roi','mrv')),
  digest text NOT NULL, result_digest text NOT NULL,
  manifest jsonb NOT NULL, result jsonb NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,field_id,id),
  UNIQUE (org_id,field_id,digest),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX roi_mrv_archive ON field_learning.roi_mrv_reports (org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.roi_mrv_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.roi_mrv_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.roi_mrv_reports USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.roi_mrv_reports FROM PUBLIC;
