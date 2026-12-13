CREATE TABLE field_learning.decision_event_assessments (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  event_id text NOT NULL,
  run_id text NOT NULL,
  geometry text NOT NULL,
  policy text NOT NULL,
  action text NOT NULL CHECK (action IN ('recalculate','request_review','verify_outcome','record_context','archive','skip')),
  reason text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('record','routine','attention')),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt)='object'),
  evaluated_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,track_id,event_id),
  FOREIGN KEY(org_id,field_id,track_id)
    REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,event_id)
    REFERENCES field_learning.platform_events(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX decision_event_assessments_by_track ON field_learning.decision_event_assessments(
  org_id,field_id,track_id,evaluated_at DESC,event_id DESC
);
--> statement-breakpoint
CREATE INDEX decision_event_assessments_by_event ON field_learning.decision_event_assessments(
  org_id,field_id,event_id,track_id
);
--> statement-breakpoint
ALTER TABLE field_learning.decision_event_assessments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_event_assessments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_event_assessments_org ON field_learning.decision_event_assessments
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
