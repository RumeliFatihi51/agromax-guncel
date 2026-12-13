CREATE TABLE field_learning.decision_state_history (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  id text NOT NULL,
  run_id text NOT NULL,
  geometry text NOT NULL,
  state text NOT NULL CHECK (state IN ('watching','review','archived','paused')),
  title text NOT NULL,
  transition text NOT NULL CHECK (transition IN ('started','advanced','archived','paused','resumed','review','updated','adopted')),
  cause text,
  cause_event text,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (org_id,field_id,track_id,id),
  FOREIGN KEY (org_id,field_id,track_id) REFERENCES field_learning.decision_tracks(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX decision_state_history_cutoff ON field_learning.decision_state_history(org_id,field_id,track_id,recorded_at DESC,id DESC);
--> statement-breakpoint
ALTER TABLE field_learning.decision_state_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_state_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_state_history_org ON field_learning.decision_state_history
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE FUNCTION field_learning.project_decision_state() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  reason text := nullif(current_setting('agromax.memory_reason',true),'');
  event_key text := nullif(current_setting('agromax.memory_event',true),'');
  change text;
  stamp timestamptz := clock_timestamp();
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' THEN
    change := 'started';
  ELSE
    IF (OLD.current_run,OLD.state,OLD.title) IS NOT DISTINCT FROM (NEW.current_run,NEW.state,NEW.title) THEN RETURN NULL; END IF;
    IF NOT EXISTS(SELECT 1 FROM field_learning.decision_state_history h
      WHERE (h.org_id,h.field_id,h.track_id)=(OLD.org_id,OLD.field_id,OLD.id)) THEN
      INSERT INTO field_learning.decision_state_history(org_id,field_id,track_id,id,run_id,geometry,state,title,transition,recorded_at)
      VALUES(OLD.org_id,OLD.field_id,OLD.id,md5(OLD.id||':adopted'),OLD.current_run,OLD.geometry,OLD.state,OLD.title,'adopted',stamp);
      stamp := stamp+interval '1 microsecond';
    END IF;
    change := CASE
      WHEN NEW.state='archived' AND OLD.state<>'archived' THEN 'archived'
      WHEN NEW.state='paused' AND OLD.state<>'paused' THEN 'paused'
      WHEN NEW.current_run<>OLD.current_run THEN 'advanced'
      WHEN OLD.state='paused' AND NEW.state='watching' THEN 'resumed'
      WHEN NEW.state='review' AND OLD.state<>'review' THEN 'review'
      ELSE 'updated'
    END;
  END IF;
  INSERT INTO field_learning.decision_state_history(org_id,field_id,track_id,id,run_id,geometry,state,title,transition,cause,cause_event,recorded_at)
  VALUES(NEW.org_id,NEW.field_id,NEW.id,md5(jsonb_build_array(NEW.id,stamp,NEW.current_run,NEW.state)::text),
    NEW.current_run,NEW.geometry,NEW.state,NEW.title,change,reason,event_key,stamp);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER decision_state_history AFTER INSERT OR UPDATE ON field_learning.decision_tracks
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_decision_state();
--> statement-breakpoint
CREATE FUNCTION field_learning.project_discovery_event() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  item jsonb := to_jsonb(NEW);
  study field_learning.discovery_cases%ROWTYPE;
  category text;
  revision text;
  day_seen text;
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='discovery_cases' THEN
    study := NEW;
    category := 'signal';
    revision := study.fingerprint;
    day_seen := study.signal_day::text;
  ELSE
    SELECT * INTO study FROM field_learning.discovery_cases
    WHERE (org_id,field_id,id)=(NEW.org_id,NEW.field_id,NEW.case_id);
    category := CASE TG_TABLE_NAME WHEN 'discovery_checks' THEN 'check' ELSE 'assessment' END;
    revision := coalesce(item->>'fingerprint',item->>'result_digest');
    day_seen := coalesce(item->>'observed_on',study.signal_day::text);
  END IF;
  IF study.id IS NULL THEN RETURN NULL; END IF;
  PERFORM field_learning.emit_platform_event(study.org_id,study.field_id,study.geometry,'discovery',item->>'id',revision,
    jsonb_build_object('category',category,'study',study.id,'day',day_seen,'synthetic',study.synthetic));
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER discovery_case_platform_event AFTER INSERT ON field_learning.discovery_cases
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_discovery_event();
--> statement-breakpoint
CREATE TRIGGER discovery_check_platform_event AFTER INSERT ON field_learning.discovery_checks
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_discovery_event();
--> statement-breakpoint
CREATE TRIGGER discovery_review_platform_event AFTER INSERT ON field_learning.discovery_reviews
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_discovery_event();
