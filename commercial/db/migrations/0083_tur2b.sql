-- Extend the existing lifecycle stores to support real organization workspaces.
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['module_ai_cache','ml_feedback_events','lifecycle_operations'] LOOP
  EXECUTE format('ALTER TABLE field_learning.%I DROP CONSTRAINT %I',tab,tab||'_org_id_scope_id_fkey');
  EXECUTE format('ALTER TABLE field_learning.%I ADD COLUMN scope_kind text NOT NULL DEFAULT ''field'' CHECK(scope_kind IN (''field'',''organization''))',tab);
  EXECUTE format('ALTER TABLE field_learning.%I ADD COLUMN field_scope text GENERATED ALWAYS AS (CASE WHEN scope_kind=''field'' THEN scope_id ELSE NULL END) STORED',tab);
  EXECUTE format('ALTER TABLE field_learning.%I ADD CONSTRAINT %I CHECK(scope_kind=''field'' OR scope_id=org_id)',tab,tab||'_scope_check');
  EXECUTE format('ALTER TABLE field_learning.%I ADD FOREIGN KEY(org_id,field_scope) REFERENCES farm_records(user_id,id) ON DELETE CASCADE',tab);
  EXECUTE format('ALTER TABLE field_learning.%I ADD FOREIGN KEY(org_id) REFERENCES organizations(id) ON DELETE CASCADE',tab);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE TABLE field_learning.automation_actions (
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 id text NOT NULL CHECK(id ~ '^[a-f0-9]{64}$'), kind text NOT NULL CHECK(kind IN ('frost_scout','capacity_sync')),
 field_id text, geometry text, resource text NOT NULL,
 state text NOT NULL CHECK(state IN ('deferred','draft','paused','resumed','expired')),
 source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'), proposal_id text REFERENCES assistant_proposals(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX automation_field ON field_learning.automation_actions(org_id,field_id,kind,updated_at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.automation_actions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.automation_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY automation_scope ON field_learning.automation_actions USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.clearing_entries ADD COLUMN availability_paused boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE trade.market_lots ADD COLUMN availability_paused boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE trade.moderation_appeals (
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'), admission_id text NOT NULL REFERENCES trade.admissions(id),
 actor_id text NOT NULL REFERENCES auth_users(id), reason text NOT NULL CHECK(length(reason) BETWEEN 10 AND 1500),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('open','granted','denied')), resolution jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), resolved_at timestamptz,
 PRIMARY KEY(org_id,id), UNIQUE(org_id,admission_id,digest),
 CHECK((state='open')=(resolved_at IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX moderation_one_open_appeal ON trade.moderation_appeals(org_id,admission_id) WHERE state='open';
--> statement-breakpoint
CREATE TABLE trade.ocr_reviews (
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 id text NOT NULL CHECK(id ~ '^[a-f0-9]{64}$'), admission_id text REFERENCES trade.admissions(id),
 document_id text, source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 media_kind text NOT NULL, byte_count integer CHECK(byte_count IS NULL OR byte_count>0),
 state text NOT NULL CHECK(state IN ('ocr_pending','reviewed_clear','reviewed_flagged')),
 evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object'),
 reviewed_by text, reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,id), CHECK(admission_id IS NOT NULL OR document_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX ocr_pending_queue ON trade.ocr_reviews(org_id,state,created_at DESC);
--> statement-breakpoint
ALTER TABLE trade.moderation_appeals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.moderation_appeals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY moderation_appeal_scope ON trade.moderation_appeals USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE trade.ocr_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.ocr_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ocr_review_scope ON trade.ocr_reviews USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.automation_actions,trade.moderation_appeals,trade.ocr_reviews FROM PUBLIC;
