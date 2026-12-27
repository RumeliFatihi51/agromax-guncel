CREATE TABLE field_learning.module_ai_cache (
 org_id text NOT NULL, scope_id text NOT NULL, geometry text NOT NULL CHECK(geometry ~ '^[0-9a-f]{64}$'),
 module text NOT NULL, phase text NOT NULL CHECK(phase IN ('pre','live','post')),
 source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
 state_hash text NOT NULL CHECK(state_hash ~ '^[0-9a-f]{64}$'),
 mode text NOT NULL CHECK(mode IN ('local_ml','gemini_grounded')),
 evidence_tier text NOT NULL CHECK(evidence_tier IN ('baseline','hybrid','ml_primary')),
 reasoning_chain jsonb NOT NULL CHECK(jsonb_typeof(reasoning_chain)='array'), scenarios jsonb NOT NULL CHECK(jsonb_typeof(scenarios)='array'), contradictions jsonb NOT NULL CHECK(jsonb_typeof(contradictions)='array'),
 missing_data jsonb NOT NULL CHECK(jsonb_typeof(missing_data)='array'), source_digests jsonb NOT NULL CHECK(jsonb_typeof(source_digests)='array'), result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,scope_id,module,phase,source_digest,state_hash),
 FOREIGN KEY(org_id,scope_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX module_ai_recent ON field_learning.module_ai_cache(org_id,scope_id,module,created_at DESC);
--> statement-breakpoint
CREATE TABLE field_learning.ml_feedback_events (
 org_id text NOT NULL, scope_id text NOT NULL, geometry text NOT NULL, module text NOT NULL,
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'), actor_id text NOT NULL,
 suggestion_digest text NOT NULL CHECK(suggestion_digest ~ '^[0-9a-f]{64}$'), decision text NOT NULL CHECK(decision IN ('accepted','edited','rejected')),
 delta jsonb NOT NULL, evidence jsonb NOT NULL, outcome jsonb, outcome_key text NOT NULL DEFAULT '' CHECK(outcome_key='' OR outcome_key ~ '^[0-9a-f]{64}$'), sample boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,digest),
 UNIQUE(org_id,scope_id,module,suggestion_digest,actor_id,outcome_key),
 FOREIGN KEY(org_id,scope_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX ml_feedback_training ON field_learning.ml_feedback_events(org_id,module,created_at,scope_id);
--> statement-breakpoint
CREATE TABLE field_learning.ml_model_registry (
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, module text NOT NULL,
 family text NOT NULL CHECK(family IN ('calibration','anomaly','priority')),
 version text NOT NULL CHECK(version ~ '^[0-9a-f]{64}$'), evidence_tier text NOT NULL CHECK(evidence_tier IN ('baseline','hybrid','ml_primary')),
 train_count integer NOT NULL CHECK(train_count>0), holdout_count integer NOT NULL CHECK(holdout_count>0),
 error double precision NOT NULL CHECK(error>=0), baseline_error double precision NOT NULL CHECK(baseline_error>=0),
 metrics jsonb NOT NULL, parameters jsonb NOT NULL, eligible boolean NOT NULL,
 status text NOT NULL CHECK(status IN ('candidate','active','previous')),
 CHECK(status<>'active' OR (eligible AND error<=baseline_error AND train_count>=12 AND holdout_count>=5)),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,module,family,version)
);
--> statement-breakpoint
CREATE UNIQUE INDEX ml_model_active ON field_learning.ml_model_registry(org_id,module,family) WHERE status='active';
--> statement-breakpoint
CREATE TABLE field_learning.lifecycle_operations (
 org_id text NOT NULL, scope_id text NOT NULL, geometry text NOT NULL, module text NOT NULL,
 id text NOT NULL CHECK(id ~ '^[0-9a-f]{32}$'), actor_id text NOT NULL,
 state text NOT NULL CHECK(state IN ('prepared','running','completed','failed','queued')),
 request_digest text NOT NULL, result_digest text, receipt jsonb NOT NULL DEFAULT '{}',
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
 PRIMARY KEY(org_id,scope_id,id),
 FOREIGN KEY(org_id,scope_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX lifecycle_operation_recent ON field_learning.lifecycle_operations(org_id,scope_id,module,started_at DESC);
--> statement-breakpoint
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['module_ai_cache','ml_feedback_events','ml_model_registry','lifecycle_operations'] LOOP
  EXECUTE format('ALTER TABLE field_learning.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE field_learning.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE POLICY tenant_scope ON field_learning.%I USING(org_id=current_setting(''agromax.terra_org'',true)) WITH CHECK(org_id=current_setting(''agromax.terra_org'',true))',tab);
  EXECUTE format('REVOKE ALL ON field_learning.%I FROM PUBLIC',tab);
 END LOOP;
END $$;

