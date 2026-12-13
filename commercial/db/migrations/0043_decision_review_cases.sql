CREATE TABLE field_learning.decision_review_cases (
  org_id text NOT NULL,
  field_id text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$'),
  track_id text NOT NULL,
  run_id text NOT NULL,
  geometry text NOT NULL,
  blocker text NOT NULL CHECK (length(blocker) BETWEEN 1 AND 80),
  state text NOT NULL CHECK (state IN ('open','in_review','needs_data','closed','superseded','archived')),
  revision integer NOT NULL CHECK (revision BETWEEN 1 AND 1000000),
  assignee text,
  required_input text CHECK (required_input IN ('soil_profile','field_measurement','irrigation_log','weather_source','cost_record','field_check','other')),
  due_on date,
  last_event_id text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,track_id,blocker),
  FOREIGN KEY(org_id,field_id,track_id) REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,last_event_id) REFERENCES field_learning.platform_events(org_id,field_id,id),
  CHECK ((state='needs_data')=(required_input IS NOT NULL)),
  CHECK ((due_on IS NULL) OR state='needs_data'),
  CHECK ((state NOT IN ('in_review','needs_data')) OR assignee IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX decision_review_queue ON field_learning.decision_review_cases(
  org_id,field_id,state,updated_at DESC,id
);
--> statement-breakpoint
CREATE INDEX decision_review_by_track ON field_learning.decision_review_cases(
  org_id,field_id,track_id,updated_at DESC,id
);
--> statement-breakpoint
CREATE TABLE field_learning.decision_review_entries (
  org_id text NOT NULL,
  field_id text NOT NULL,
  case_id text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$'),
  revision integer NOT NULL CHECK (revision >= 1),
  action text NOT NULL CHECK (action IN ('open','refresh','supersede','archive','claim','request_data','attachment','resolve','reopen','note')),
  actor text,
  event_id text,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  state_after jsonb NOT NULL CHECK (jsonb_typeof(state_after)='object'),
  detail jsonb NOT NULL CHECK (jsonb_typeof(detail)='object'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,case_id,revision),
  FOREIGN KEY(org_id,field_id,case_id) REFERENCES field_learning.decision_review_cases(org_id,field_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,event_id) REFERENCES field_learning.platform_events(org_id,field_id,id)
);
--> statement-breakpoint
CREATE INDEX review_entries_timeline ON field_learning.decision_review_entries(org_id,field_id,case_id,revision DESC);
--> statement-breakpoint
ALTER TABLE field_learning.decision_review_cases ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_review_cases FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_review_cases_org ON field_learning.decision_review_cases
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_review_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_review_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_review_entries_org ON field_learning.decision_review_entries
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
