CREATE TABLE field_learning.platform_events (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  field_id text NOT NULL,
  id text NOT NULL,
  geometry text,
  kind text NOT NULL,
  source text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  error_code text,
  PRIMARY KEY(org_id,field_id,id),
  CHECK ((state='queued')=(finished_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX platform_events_due ON field_learning.platform_events(org_id,available_at,created_at,id) WHERE state='queued';
--> statement-breakpoint
CREATE INDEX platform_events_pending_field ON field_learning.platform_events(org_id,field_id,created_at,id) WHERE state='queued';
--> statement-breakpoint
CREATE INDEX platform_events_timeline ON field_learning.platform_events(org_id,field_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE TABLE field_learning.decision_tracks (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  field_id text NOT NULL,
  id text NOT NULL,
  anchor text NOT NULL,
  current_run text NOT NULL,
  geometry text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('water','season')),
  state text NOT NULL DEFAULT 'watching' CHECK(state IN ('watching','review','archived','paused')),
  title text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,kind,anchor)
);
--> statement-breakpoint
CREATE INDEX decision_tracks_active ON field_learning.decision_tracks(org_id,field_id,state,created_at DESC,id);
--> statement-breakpoint
CREATE TABLE field_learning.decision_effects (
  org_id text NOT NULL,
  field_id text NOT NULL,
  event_id text NOT NULL,
  track_id text NOT NULL,
  state text NOT NULL CHECK(state IN ('unchanged','recomputed','review','archived')),
  reason text NOT NULL,
  before_run text NOT NULL,
  after_run text,
  evidence jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,event_id,track_id),
  FOREIGN KEY(org_id,field_id,event_id) REFERENCES field_learning.platform_events(org_id,field_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,track_id) REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX decision_effects_by_track ON field_learning.decision_effects(org_id,field_id,track_id,created_at DESC,event_id);
--> statement-breakpoint
ALTER TABLE field_learning.platform_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.platform_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_event_org ON field_learning.platform_events
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_tracks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_tracks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_track_org ON field_learning.decision_tracks
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_effects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_effects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_effect_org ON field_learning.decision_effects
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE FUNCTION field_learning.emit_platform_event(event_org text,event_field text,event_geometry text,event_kind text,
 event_source text,event_revision text,event_payload jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  prior_scope text := current_setting('agromax.terra_org',true);
  event_key text;
BEGIN
  IF event_field IS NULL OR event_source IS NULL OR event_revision IS NULL OR event_org IS NULL THEN RETURN; END IF;
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN; END IF;
  IF NOT EXISTS(SELECT 1 FROM organizations WHERE id=event_org) THEN RETURN; END IF;
  event_key := md5(jsonb_build_array(event_org,event_field,event_kind,event_source,event_revision)::text);
  PERFORM set_config('agromax.terra_org',event_org,true);
  INSERT INTO field_learning.platform_events(org_id,field_id,id,geometry,kind,source,payload)
   VALUES (event_org,event_field,event_key,event_geometry,event_kind,event_source,event_payload)
   ON CONFLICT(org_id,field_id,id) DO NOTHING;
  PERFORM set_config('agromax.terra_org',coalesce(prior_scope,''),true);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION field_learning.project_platform_event() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  n jsonb := to_jsonb(NEW);
  o jsonb := to_jsonb(OLD);
  old_body jsonb;
  new_body jsonb;
  result_body jsonb;
  scope_org text := coalesce(n->>'org_id',n->>'organization_id',n->>'user_id',o->>'user_id');
  scope_field text := coalesce(n->>'field_id',o->>'field_id');
  source_key text := coalesce(n->>'id',o->>'id',n->>'key',n->>'mutation',n->>'digest');
  geometry_key text := coalesce(n->>'geometry',n->>'geometry_version',n->>'geometry_hash');
  revision_key text;
  event_kind text;
  event_data jsonb := '{}';
BEGIN
  IF TG_TABLE_NAME='farm_records' THEN
    old_body := (o->>'body')::jsonb;
    new_body := (n->>'body')::jsonb;
    IF coalesce(n->>'kind',o->>'kind')='field' THEN
      IF TG_OP='UPDATE' AND jsonb_build_array(old_body->'geometry',old_body->'crop',old_body->'sowingDate',old_body->'deletedAt',old_body->'location',old_body->'demo')
        IS NOT DISTINCT FROM jsonb_build_array(new_body->'geometry',new_body->'crop',new_body->'sowingDate',new_body->'deletedAt',new_body->'location',new_body->'demo') THEN RETURN NULL; END IF;
      scope_field := source_key;
      event_kind := 'field';
      revision_key := md5(jsonb_build_array(TG_OP,n,o)::text);
      event_data := jsonb_build_object('boundary',old_body->'geometry' IS DISTINCT FROM new_body->'geometry',
        'removed',TG_OP='DELETE' OR new_body->>'deletedAt' IS NOT NULL);
    ELSIF coalesce(n->>'kind',o->>'kind')='task' THEN
      scope_field := coalesce(new_body->>'fieldId',old_body->>'fieldId');
      IF coalesce(new_body->'source',old_body->'source') IS NULL THEN RETURN NULL; END IF;
      event_kind := 'task';
      revision_key := md5(jsonb_build_array(TG_OP,n,o)::text);
      event_data := jsonb_build_object('decision',coalesce(new_body #>> '{source,decision}',old_body #>> '{source,decision}'),
        'done',coalesce(new_body->'done',old_body->'done'),'removed',TG_OP='DELETE');
    ELSE RETURN NULL;
    END IF;
  ELSIF TG_TABLE_NAME='domain_records' THEN
    IF n->>'field_id' IS NULL AND (o->>'field_id') IS NULL THEN RETURN NULL; END IF;
    IF TG_OP='UPDATE' AND (n->'data',n->'deleted_at',n->'field_id') IS NOT DISTINCT FROM (o->'data',o->'deleted_at',o->'field_id') THEN RETURN NULL; END IF;
    event_kind := 'record';
    revision_key := coalesce(n->>'version',o->>'version') || ':' || TG_OP;
    geometry_key := coalesce(n #>> '{data,fieldContext,geometryHash}',o #>> '{data,fieldContext,geometryHash}');
    event_data := jsonb_build_object('category',coalesce(n->>'kind',o->>'kind'),'version',coalesce(n->'version',o->'version'),
      'day',coalesce(n #>> '{data,date}',n #>> '{data,sowingDate}',o #>> '{data,date}',o #>> '{data,sowingDate}'),
      'previousDay',coalesce(o #>> '{data,date}',o #>> '{data,sowingDate}'),'removed',TG_OP='DELETE' OR n->>'deleted_at' IS NOT NULL);
    IF TG_OP='UPDATE' AND (o->>'field_id') IS DISTINCT FROM (n->>'field_id') THEN
      PERFORM field_learning.emit_platform_event(scope_org,o->>'field_id',o #>> '{data,fieldContext,geometryHash}',event_kind,source_key,revision_key,
        event_data || '{"removed":true}'::jsonb);
    END IF;
  ELSIF TG_TABLE_NAME='farm_analysis_jobs' THEN
    IF n->>'state'<>'completed' OR n->>'result' IS NULL OR (o->>'state'='completed' AND o->>'result'=n->>'result') THEN RETURN NULL; END IF;
    event_kind := 'analysis';
    revision_key := md5(n->>'result');
  ELSIF TG_TABLE_NAME='observation_cache' THEN
    IF n->>'provider'<>'nasa-power' OR (TG_OP='UPDATE' AND o->'body'=n->'body') THEN RETURN NULL; END IF;
    event_kind := 'weather';
    revision_key := md5((n->'body')::text);
    event_data := jsonb_build_object('provider',n->>'provider');
  ELSIF TG_TABLE_NAME='datasets' THEN
    IF n #> '{metadata,correction}' IS NOT NULL THEN RETURN NULL; END IF;
    event_kind := 'dataset';
    revision_key := n->>'digest';
    event_data := jsonb_build_object('category',n->>'kind','season',n->'season','origin',n #>> '{metadata,origin}');
  ELSIF TG_TABLE_NAME='source_corrections' THEN
    event_kind := 'correction';
    revision_key := n->>'replacement_id';
    event_data := jsonb_build_object('category',n->>'kind','before',n->>'previous_id','after',n->>'replacement_id',
      'days',n->'affected_days','season',n->'season');
  ELSIF TG_TABLE_NAME='farm_platform_records' THEN
    IF coalesce(n->>'kind',o->>'kind')<>'observation' THEN RETURN NULL; END IF;
    IF TG_OP='UPDATE' AND (n->'body',n->'status',n->'field_id') IS NOT DISTINCT FROM (o->'body',o->'status',o->'field_id') THEN RETURN NULL; END IF;
    event_kind := 'observation';
    revision_key := md5(jsonb_build_array(TG_OP,n,o)::text);
    new_body := (n->>'body')::jsonb;
    old_body := (o->>'body')::jsonb;
    geometry_key := coalesce(new_body #>> '{fieldSnapshot,geometryHash}',old_body #>> '{fieldSnapshot,geometryHash}');
    event_data := jsonb_build_object('day',coalesce(new_body #>> '{payload,observedAt}',old_body #>> '{payload,observedAt}'),
      'category',coalesce(new_body #>> '{payload,sensor,metric}',old_body #>> '{payload,sensor,metric}'),
      'removed',TG_OP='DELETE' OR n->>'status'='archived');
  ELSIF TG_TABLE_NAME='pilot_reports' THEN
    event_kind := 'pilot';
    revision_key := n->>'digest';
    event_data := jsonb_build_object('season',n->'season','sample',n->'synthetic');
  ELSIF TG_TABLE_NAME='farm_operation_events' THEN
    SELECT field_id,geometry,plan,outcome INTO scope_field,geometry_key,new_body,result_body FROM field_learning.farm_operations
     WHERE org_id=scope_org AND id=n->>'operation_id';
    event_kind := 'operation';
    revision_key := n->>'id';
    event_data := jsonb_build_object('action',n->>'kind','operation',n->>'operation_id','revision',n->'revision',
      'day',new_body->>'day','seasonRun',new_body #>> '{seasonTwin,run}','study',new_body #>> '{source,study}',
      'planned',jsonb_build_object('minutes',new_body->'minutes','water',new_body->'water','cost',new_body->'cost'),
      'actual',case when result_body is null then null else jsonb_build_object('day',result_body->>'observedOn',
        'minutes',result_body->'minutes','water',result_body->'water','cost',result_body->'cost') end);
  ELSIF TG_TABLE_NAME='season_twin_actuals' THEN
    event_kind := 'harvest';
    revision_key := n->>'mutation';
    event_data := jsonb_build_object('run',n->>'run_id','choice',n->'plan','day',n #>> '{data,on}');
  ELSIF TG_TABLE_NAME='pilot_matches' OR TG_TABLE_NAME='dynamic_twin_outcomes' THEN
    IF TG_TABLE_NAME='pilot_matches' THEN event_kind := 'pilot_outcome'; ELSE event_kind := 'water_outcome'; END IF;
    revision_key := source_key;
    event_data := jsonb_build_object('run',coalesce(n->>'report_id',n->>'run_id'),'measurement',coalesce(n->>'measurement_id',n #>> '{result,measurement}'),
      'day',coalesce(n #>> '{result,targetDay}',n #>> '{result,day}'));
  ELSE RETURN NULL;
  END IF;
  PERFORM field_learning.emit_platform_event(scope_org,scope_field,geometry_key,event_kind,source_key,revision_key,event_data);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER field_to_platform_events AFTER INSERT OR UPDATE OR DELETE ON farm_records
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER record_to_platform_events AFTER INSERT OR UPDATE OR DELETE ON domain_records
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER publication_to_platform_events AFTER INSERT OR UPDATE ON farm_analysis_jobs
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER weather_to_platform_events AFTER INSERT OR UPDATE ON observation_cache
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER import_to_platform_events AFTER INSERT ON terra_brain.datasets
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER correction_to_platform_events AFTER INSERT ON field_learning.source_corrections
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER observation_to_platform_events AFTER INSERT OR UPDATE OR DELETE ON farm_platform_records
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER pilot_to_platform_events AFTER INSERT ON field_learning.pilot_reports
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER operations_to_platform_events AFTER INSERT ON field_learning.farm_operation_events
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER harvest_to_platform_events AFTER INSERT ON field_learning.season_twin_actuals
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER pilot_match_to_platform_events AFTER INSERT ON field_learning.pilot_matches
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
CREATE TRIGGER water_match_to_platform_events AFTER INSERT ON field_learning.dynamic_twin_outcomes
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_platform_event();
--> statement-breakpoint
ALTER TABLE field_learning.reassessment_signals DROP CONSTRAINT reassessment_signals_source_kind_check;
--> statement-breakpoint
ALTER TABLE field_learning.reassessment_signals ADD CONSTRAINT reassessment_signals_source_kind_check
 CHECK(source_kind IN ('measurement','spatial_analysis','research_import','water_balance','filiz_review','platform_event'));
