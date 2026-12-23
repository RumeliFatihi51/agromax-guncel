CREATE TABLE field_learning.health_checks (
 org_id text NOT NULL, field_id text NOT NULL,
 geometry text NOT NULL CHECK(geometry ~ '^[0-9a-f]{64}$'),
 category text NOT NULL CHECK(category IN ('disease','pest','clear')),
 evidence text NOT NULL CHECK(length(evidence) BETWEEN 4 AND 96),
 actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consent_version integer, cohort text,
 CHECK ((consent_version IS NULL) = (cohort IS NULL)),
 PRIMARY KEY(org_id,field_id,geometry,evidence),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE,
 FOREIGN KEY(org_id,consent_version) REFERENCES field_learning.regional_consent_history(org_id,version)
);
--> statement-breakpoint
CREATE INDEX health_history ON field_learning.health_checks(org_id,field_id,geometry,created_at DESC);
--> statement-breakpoint
CREATE INDEX health_publication ON field_learning.health_checks(cohort,created_at,category,org_id) WHERE consent_version IS NOT NULL;
--> statement-breakpoint
ALTER TABLE field_learning.health_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.health_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY health_owner ON field_learning.health_checks
 USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY health_reporting ON field_learning.health_checks FOR SELECT
 USING(current_setting('agromax.regional_service',true)='yes' AND consent_version IS NOT NULL);
--> statement-breakpoint
REVOKE ALL ON field_learning.health_checks FROM PUBLIC;
