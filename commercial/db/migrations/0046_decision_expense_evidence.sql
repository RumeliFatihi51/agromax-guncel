CREATE FUNCTION field_learning.freeze_expense_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  prior_scope text := current_setting('agromax.terra_org',true);
  previous_row jsonb := to_jsonb(OLD);
  next_row jsonb := to_jsonb(NEW);
  org text := coalesce(next_row->>'organization_id',previous_row->>'organization_id');
  expense_id text := coalesce(next_row->>'id',previous_row->>'id');
  revision text := coalesce(next_row->>'version',previous_row->>'version') || ':' || TG_OP;
  previous_expense jsonb;
  next_expense jsonb;
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' OR
    coalesce(next_row->>'kind',previous_row->>'kind') IS DISTINCT FROM 'cost' THEN RETURN NULL; END IF;
  IF previous_row IS NOT NULL AND previous_row->>'deleted_at' IS NULL THEN
    previous_expense := jsonb_build_object(
      'field',previous_row->>'field_id','geometry',previous_row#>>'{data,fieldContext,geometryHash}',
      'version',previous_row->'version','day',previous_row#>>'{data,date}',
      'currency',previous_row#>>'{data,currency}','amountMinor',previous_row#>'{data,amountMinor}',
      'category',previous_row#>>'{data,category}');
  END IF;
  IF next_row IS NOT NULL AND next_row->>'deleted_at' IS NULL THEN
    next_expense := jsonb_build_object(
      'field',next_row->>'field_id','geometry',next_row#>>'{data,fieldContext,geometryHash}',
      'version',next_row->'version','day',next_row#>>'{data,date}',
      'currency',next_row#>>'{data,currency}','amountMinor',next_row#>'{data,amountMinor}',
      'category',next_row#>>'{data,category}');
  END IF;
  PERFORM set_config('agromax.terra_org',org,true);
  UPDATE field_learning.platform_events p SET payload=p.payload || jsonb_build_object('expense',
    jsonb_build_object('before',case when previous_expense->>'field'=p.field_id then previous_expense end,
      'after',case when next_expense->>'field'=p.field_id then next_expense end))
    WHERE p.org_id=org AND p.kind='record' AND p.state='queued'
      AND p.field_id IN (previous_row->>'field_id',next_row->>'field_id')
      AND p.id=md5(jsonb_build_array(org,p.field_id,'record',expense_id,revision)::text);
  PERFORM set_config('agromax.terra_org',coalesce(prior_scope,''),true);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER record_to_platform_expense_revision AFTER INSERT OR UPDATE OR DELETE ON domain_records
 FOR EACH ROW EXECUTE FUNCTION field_learning.freeze_expense_revision();
--> statement-breakpoint
CREATE INDEX decision_events_source ON field_learning.platform_events(org_id,field_id,kind,source,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX decision_events_operation ON field_learning.platform_events(org_id,field_id,(payload->>'operation'),created_at DESC,id DESC)
 WHERE kind='operation';
--> statement-breakpoint
CREATE INDEX decision_effects_before_run ON field_learning.decision_effects(org_id,field_id,before_run,event_id);
--> statement-breakpoint
CREATE INDEX decision_effects_after_run ON field_learning.decision_effects(org_id,field_id,after_run,event_id);
