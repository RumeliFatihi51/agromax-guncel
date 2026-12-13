CREATE TABLE field_learning.decision_region_impacts (
  org_id text NOT NULL,
  field_id text NOT NULL,
  id text NOT NULL CHECK (id ~ '^[a-f0-9]{32}$'),
  event_id text NOT NULL,
  domain text NOT NULL CHECK (domain IN ('discovery','zone')),
  subject text NOT NULL,
  before_version text,
  after_version text,
  state text NOT NULL CHECK (state IN ('context','review','published','archived','unverified')),
  evaluated_at timestamptz NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL CHECK (jsonb_typeof(receipt)='object'),
  PRIMARY KEY(org_id,field_id,id),
  UNIQUE(org_id,field_id,event_id,domain,subject),
  FOREIGN KEY(org_id,field_id,event_id)
    REFERENCES field_learning.platform_events(org_id,field_id,id) ON DELETE CASCADE,
  CHECK(before_version IS NOT NULL OR after_version IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX decision_region_impacts_page ON field_learning.decision_region_impacts(org_id,field_id,evaluated_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX decision_region_impacts_subject ON field_learning.decision_region_impacts(
  org_id,field_id,domain,subject,evaluated_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX zone_reason_field_memory ON field_learning.zone_reason_runs(org_id,field_id,boundary_id,season_id,created_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.decision_region_impacts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_region_impacts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_region_impacts_org ON field_learning.decision_region_impacts
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE FUNCTION field_learning.emit_region_memory_event() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  row_data jsonb := to_jsonb(NEW);
  boundary_geometry text;
  event_kind text;
  event_data jsonb;
  event_revision text;
  event_source text := NEW.id;
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='zone_boundaries' THEN
    IF NEW.version<2 THEN RETURN NULL; END IF;
    SELECT id,field_revision INTO event_source,boundary_geometry FROM field_learning.zone_boundaries
      WHERE (org_id,field_id,zone_id,version)=(NEW.org_id,NEW.field_id,NEW.zone_id,NEW.version-1) AND state='active';
    IF event_source IS NULL THEN RETURN NULL; END IF;
    event_kind := 'zone_boundary';
    event_revision := NEW.id;
    event_data := jsonb_build_object('zone',NEW.zone_id,'boundary',event_source,'nextBoundary',NEW.id,'nextState',NEW.state);
  ELSIF TG_TABLE_NAME='spatial_measurements' THEN
    SELECT geometry INTO boundary_geometry FROM field_learning.spatial_jobs
      WHERE (org_id,field_id,id)=(NEW.org_id,NEW.field_id,NEW.job_id);
    IF boundary_geometry IS NULL THEN RETURN NULL; END IF;
    event_kind := 'region_measurement';
    event_revision := NEW.id;
    event_data := jsonb_build_object('job',NEW.job_id,'region',NEW.region_id,'day',NEW.measured_on,'category',NEW.metric);
  ELSE
    SELECT field_revision INTO boundary_geometry FROM field_learning.zone_boundaries
      WHERE (org_id,field_id,zone_id,id)=(NEW.org_id,NEW.field_id,NEW.zone_id,NEW.boundary_id);
    IF boundary_geometry IS NULL THEN RETURN NULL; END IF;
    event_data := jsonb_build_object('zone',NEW.zone_id,'boundary',NEW.boundary_id,'season',NEW.season_id);
    IF TG_TABLE_NAME='zone_reason_runs' THEN
      event_kind := 'zone_reason_publication';
      event_revision := NEW.result_digest;
      event_data := event_data || jsonb_build_object('day',NEW.as_of_day::text);
    ELSIF TG_TABLE_NAME='zone_reason_checks' THEN
      IF TG_OP<>'UPDATE' OR OLD.state=NEW.state OR NEW.state<>'observed' THEN RETURN NULL; END IF;
      event_kind := 'zone_check';
      event_revision := NEW.state;
      event_data := event_data || jsonb_build_object('run',NEW.run_id,'day',NEW.observed_on::text,'category',NEW.protocol);
    ELSE
      event_kind := 'zone_input';
      event_revision := NEW.original_digest;
      event_data := event_data || jsonb_build_object('category',NEW.kind,'before',row_data->>'replaces_id','sequence',NEW.sequence);
    END IF;
  END IF;
  PERFORM field_learning.emit_platform_event(NEW.org_id,NEW.field_id,boundary_geometry,event_kind,event_source,event_revision,event_data);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER region_memory_measurement AFTER INSERT ON field_learning.spatial_measurements
 FOR EACH ROW EXECUTE FUNCTION field_learning.emit_region_memory_event();
--> statement-breakpoint
CREATE TRIGGER region_memory_zone_publication AFTER INSERT ON field_learning.zone_reason_runs
 FOR EACH ROW EXECUTE FUNCTION field_learning.emit_region_memory_event();
--> statement-breakpoint
CREATE TRIGGER region_memory_zone_input AFTER INSERT ON field_learning.zone_inputs
 FOR EACH ROW EXECUTE FUNCTION field_learning.emit_region_memory_event();
--> statement-breakpoint
CREATE TRIGGER region_memory_zone_check AFTER UPDATE OF state ON field_learning.zone_reason_checks
 FOR EACH ROW EXECUTE FUNCTION field_learning.emit_region_memory_event();
--> statement-breakpoint
CREATE TRIGGER region_memory_zone_boundary AFTER INSERT ON field_learning.zone_boundaries
 FOR EACH ROW EXECUTE FUNCTION field_learning.emit_region_memory_event();
