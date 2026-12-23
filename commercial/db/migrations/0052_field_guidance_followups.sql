CREATE TABLE field_learning.guidance_followups (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  geometry text NOT NULL,
  opened_by text NOT NULL REFERENCES auth_users(id),
  opened_at timestamptz NOT NULL,
  locale text NOT NULL CHECK (locale IN ('tr','en')),
  before_revision text NOT NULL,
  before_snapshot jsonb NOT NULL,
  closed_by text REFERENCES auth_users(id),
  closed_at timestamptz,
  outcome jsonb,
  FOREIGN KEY (org_id, field_id) REFERENCES farm_records(user_id, id) ON DELETE CASCADE,
  UNIQUE (org_id, field_id, geometry, before_revision),
  CHECK ((closed_at IS NULL AND closed_by IS NULL AND outcome IS NULL)
      OR (closed_at IS NOT NULL AND closed_by IS NOT NULL AND outcome IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX guidance_followups_field_idx ON field_learning.guidance_followups(org_id,field_id,opened_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.guidance_followups ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.guidance_followups FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_scope ON field_learning.guidance_followups USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.guidance_followups FROM PUBLIC;
