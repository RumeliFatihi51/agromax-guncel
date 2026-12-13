CREATE TABLE field_learning.study_packets (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  report_id text NOT NULL,
  geometry text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  owner_id text NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,field_id,report_id) REFERENCES field_learning.pilot_reports(org_id,field_id,id),
  UNIQUE (org_id,field_id,digest)
);
--> statement-breakpoint
CREATE INDEX study_packets_report ON field_learning.study_packets(org_id,field_id,report_id,created_at DESC,id);
--> statement-breakpoint
ALTER TABLE field_learning.study_packets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.study_packets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY study_packets_scope ON field_learning.study_packets
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
