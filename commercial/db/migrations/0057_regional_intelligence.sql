CREATE TABLE field_learning.regional_consent (
  org_id text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  allowed boolean NOT NULL,
  version integer NOT NULL CHECK(version>0),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL
);
--> statement-breakpoint
CREATE TABLE field_learning.regional_consent_history (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version integer NOT NULL,
  allowed boolean NOT NULL,
  at timestamptz NOT NULL,
  actor text NOT NULL,
  PRIMARY KEY(org_id,version)
);
--> statement-breakpoint
CREATE TABLE field_learning.regional_cases (
  org_id text NOT NULL,
  field_id text NOT NULL,
  id text NOT NULL,
  report_id text NOT NULL,
  geometry text NOT NULL,
  consent_version integer NOT NULL,
  season integer NOT NULL,
  cohort text NOT NULL,
  profile jsonb NOT NULL,
  satellite boolean NOT NULL,
  local_alert boolean NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome jsonb,
  reviewed_at timestamptz,
  notification jsonb,
  PRIMARY KEY(org_id,id),
  UNIQUE(org_id,field_id,report_id,consent_version),
  FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,consent_version) REFERENCES field_learning.regional_consent_history(org_id,version),
  CHECK ((outcome IS NULL)=(reviewed_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX regional_cases_field ON field_learning.regional_cases(org_id,field_id,enrolled_at DESC);
--> statement-breakpoint
CREATE INDEX regional_cases_peer ON field_learning.regional_cases(cohort,reviewed_at DESC) WHERE outcome IS NOT NULL;
--> statement-breakpoint
CREATE TABLE field_learning.regional_weekly (
  week date NOT NULL,
  cohort text NOT NULL,
  members jsonb NOT NULL,
  summary jsonb,
  PRIMARY KEY(week,cohort)
);
--> statement-breakpoint
ALTER TABLE field_learning.regional_consent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.regional_consent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY regional_consent_scope ON field_learning.regional_consent
 USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.regional_service',true)='yes')
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.regional_consent_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.regional_consent_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY regional_consent_history_scope ON field_learning.regional_consent_history
 USING(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.regional_cases ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.regional_cases FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY regional_case_scope ON field_learning.regional_cases
 USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.regional_service',true)='yes')
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.regional_weekly ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.regional_weekly FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY regional_weekly_internal ON field_learning.regional_weekly
 USING(current_setting('agromax.regional_service',true)='yes');
--> statement-breakpoint
REVOKE ALL ON field_learning.regional_consent,field_learning.regional_consent_history,field_learning.regional_cases,field_learning.regional_weekly FROM PUBLIC;
