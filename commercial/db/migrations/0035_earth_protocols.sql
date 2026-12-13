CREATE TABLE field_learning.earth_protocols (
  org_id text NOT NULL REFERENCES organizations(id),
  field_id text NOT NULL,
  geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL CHECK(version>0),
  actor_id text NOT NULL,
  method text NOT NULL,
  rationale text NOT NULL CHECK(char_length(rationale) BETWEEN 20 AND 700),
  accept_mae_mm numeric NOT NULL CHECK(accept_mae_mm BETWEEN 0.5 AND 60),
  accept_missed_pct numeric NOT NULL CHECK(accept_missed_pct BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,version)
);
--> statement-breakpoint
ALTER TABLE field_learning.earth_protocols ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.earth_protocols FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY earth_protocol_scope ON field_learning.earth_protocols
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
