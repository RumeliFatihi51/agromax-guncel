CREATE TABLE field_learning.decision_resource_slots (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  run_id text NOT NULL,
  option_index integer NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  slot_index integer NOT NULL CHECK (slot_index BETWEEN 0 AND 35),
  day date NOT NULL,
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  team_key text,
  equipment_key text,
  title text NOT NULL,
  option_title text NOT NULL,
  PRIMARY KEY(org_id,field_id,track_id,run_id,option_index,slot_index),
  FOREIGN KEY(org_id,field_id,track_id,run_id)
    REFERENCES field_learning.decision_run_receipts(org_id,field_id,track_id,run_id) ON DELETE CASCADE,
  CHECK (start_minute<end_minute AND (team_key IS NOT NULL OR equipment_key IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX decision_slot_team ON field_learning.decision_resource_slots(org_id,team_key,day,start_minute,end_minute)
 WHERE team_key IS NOT NULL;
--> statement-breakpoint
CREATE INDEX decision_slot_equipment ON field_learning.decision_resource_slots(org_id,equipment_key,day,start_minute,end_minute)
 WHERE equipment_key IS NOT NULL;
--> statement-breakpoint
CREATE TABLE field_learning.resource_unavailability (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id text NOT NULL,
  field_id text NOT NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('team','equipment')),
  resource_key text NOT NULL CHECK (length(resource_key) BETWEEN 1 AND 300),
  resource_name text NOT NULL CHECK (length(resource_name) BETWEEN 1 AND 150),
  day date NOT NULL,
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  reason text NOT NULL CHECK (reason IN ('maintenance','unavailable','reserved')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_by text,
  revoked_at timestamptz,
  PRIMARY KEY(org_id,id),
  CHECK(start_minute<end_minute AND (revoked_at IS NULL)=(revoked_by IS NULL))
);
--> statement-breakpoint
CREATE INDEX resource_unavailability_active ON field_learning.resource_unavailability(org_id,day,resource_type,resource_key,start_minute)
 WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE field_learning.resource_calendar_mutations (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  mutation text NOT NULL,
  window_id text NOT NULL,
  actor text NOT NULL,
  request_digest text NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY(org_id,mutation),
  FOREIGN KEY(org_id,window_id) REFERENCES field_learning.resource_unavailability(org_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE field_learning.decision_resource_checks (
  org_id text NOT NULL,
  field_id text NOT NULL,
  track_id text NOT NULL,
  run_id text NOT NULL,
  event_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('clear','conflict','history','incomplete')),
  digest text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,field_id,track_id,event_id),
  FOREIGN KEY(org_id,field_id,track_id,run_id)
    REFERENCES field_learning.decision_run_receipts(org_id,field_id,track_id,run_id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id,event_id)
    REFERENCES field_learning.platform_events(org_id,field_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX decision_resources_latest ON field_learning.decision_resource_checks(org_id,field_id,track_id,run_id,created_at DESC,event_id DESC);
--> statement-breakpoint
CREATE INDEX decision_resource_event_track ON field_learning.platform_events(org_id,field_id,source,(payload->>'run'),created_at DESC)
 WHERE kind='resource_check';
--> statement-breakpoint
CREATE INDEX decision_resource_active_tracks ON field_learning.decision_tracks(org_id,field_id,id)
 WHERE kind='season' AND state IN ('watching','review');
--> statement-breakpoint
ALTER TABLE field_learning.decision_resource_slots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_resource_slots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_resource_slots_org ON field_learning.decision_resource_slots
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.resource_unavailability ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.resource_unavailability FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY resource_unavailability_org ON field_learning.resource_unavailability
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.resource_calendar_mutations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.resource_calendar_mutations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY resource_calendar_mutations_org ON field_learning.resource_calendar_mutations
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.decision_resource_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.decision_resource_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_resource_checks_org ON field_learning.decision_resource_checks
 USING (org_id=current_setting('agromax.terra_org',true)) WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE INDEX memory_reserved_operation_days ON field_learning.farm_operations(org_id,(plan->>'day'))
 WHERE state IN ('approved','completed');
--> statement-breakpoint
CREATE FUNCTION field_learning.project_operation_booking() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  previous jsonb;
  current jsonb;
  result jsonb;
  old_data jsonb := to_jsonb(OLD);
  new_data jsonb := to_jsonb(NEW);
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN NULL; END IF;
  IF old_data->>'state' IN ('approved','completed') THEN
    previous := jsonb_build_object('day',old_data#>>'{plan,day}','start',old_data#>'{plan,start}','minutes',old_data#>'{plan,minutes}',
      'team',old_data#>>'{plan,team}','equipment',old_data#>>'{plan,equipment}');
  END IF;
  IF new_data->>'state' IN ('approved','completed') THEN
    current := jsonb_build_object('day',new_data#>>'{plan,day}','start',new_data#>'{plan,start}','minutes',new_data#>'{plan,minutes}',
      'team',new_data#>>'{plan,team}','equipment',new_data#>>'{plan,equipment}');
  END IF;
  IF current IS NOT DISTINCT FROM previous
    AND (current IS NULL OR (new_data->>'field_id',new_data->>'geometry') IS NOT DISTINCT FROM (old_data->>'field_id',old_data->>'geometry')) THEN
    RETURN NULL;
  END IF;
  result := jsonb_build_object('operation',coalesce(new_data->>'id',old_data->>'id'),'previous',previous,'current',current);
  PERFORM field_learning.emit_platform_event(
    coalesce(new_data->>'org_id',old_data->>'org_id'),coalesce(new_data->>'field_id',old_data->>'field_id'),null,
    'resource_change',coalesce(new_data->>'id',old_data->>'id'),coalesce(new_data->>'revision',old_data->>'revision')||':'||TG_OP,result);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER operation_to_resource_calendar AFTER INSERT OR UPDATE OR DELETE ON field_learning.farm_operations
 FOR EACH ROW EXECUTE FUNCTION field_learning.project_operation_booking();
