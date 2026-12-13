CREATE UNIQUE INDEX irrigation_searches_scope ON field_learning.irrigation_searches(org_id,field_id,id);
--> statement-breakpoint
CREATE TABLE field_learning.irrigation_followups (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  search_id text NOT NULL,
  geometry text NOT NULL,
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  cutoff timestamptz NOT NULL,
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
  FOREIGN KEY (org_id,field_id,search_id) REFERENCES field_learning.irrigation_searches(org_id,field_id,id),
  UNIQUE (org_id,field_id,search_id,digest)
);
--> statement-breakpoint
CREATE INDEX irrigation_followups_latest ON field_learning.irrigation_followups(org_id,field_id,search_id,cutoff DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.irrigation_followups ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.irrigation_followups FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY irrigation_followup_scope ON field_learning.irrigation_followups
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
