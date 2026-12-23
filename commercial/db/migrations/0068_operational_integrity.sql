ALTER TABLE domain_records ADD CONSTRAINT domain_record_field_tenant_fk
  FOREIGN KEY (organization_id,field_id) REFERENCES farm_records(user_id,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE analysis_claims ADD CONSTRAINT claim_field_tenant_fk
  FOREIGN KEY (organization_id,field_id) REFERENCES farm_records(user_id,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE farm_analysis_jobs ADD CONSTRAINT analysis_job_field_tenant_fk
  FOREIGN KEY (user_id,field_id) REFERENCES farm_records(user_id,id) NOT VALID;
--> statement-breakpoint
CREATE INDEX domain_records_field_timeline ON domain_records(organization_id,field_id,kind,created_at DESC,id)
  WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE FUNCTION public.sensor_value_bounds(payload jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
SELECT CASE
  WHEN jsonb_typeof(payload)<>'object' OR payload='{}'::jsonb THEN false
  ELSE NOT EXISTS (
    SELECT 1 FROM jsonb_each(payload) AS reading(metric,value)
    LEFT JOIN (VALUES ('soilMoistureVwc',0,1),('soilEcDsM',0,60),('soilPh',0,14),
      ('airTemperatureC',-90,80),('airHumidityPercent',0,100),('rainMm',0,2000)) AS units(key,lo,hi)
      ON reading.metric=units.key
    WHERE CASE WHEN units.key IS NULL OR jsonb_typeof(value)<>'number' THEN true
      ELSE (value#>>'{}')::numeric NOT BETWEEN units.lo AND units.hi END
  ) END
$$;
--> statement-breakpoint
ALTER TABLE sensor_readings ADD CONSTRAINT sensor_values_physical CHECK (
  public.sensor_value_bounds(values) AND measured_at<=received_at+interval '5 minutes'
  AND checksum ~ '^[a-f0-9]{64}$') NOT VALID;
--> statement-breakpoint
CREATE FUNCTION trade.assert_chain_link() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE predecessor text; successor text; position integer; previous_scope text;
BEGIN
  IF TG_TABLE_NAME='audit' THEN
    position:=NEW.seq;
    previous_scope:=current_setting('agromax.terra_org',true);
    PERFORM set_config('agromax.terra_org',NEW.org_id,true);
    SELECT digest INTO predecessor FROM trade.audit WHERE org_id=NEW.org_id AND seq=NEW.seq-1;
    SELECT prior INTO successor FROM trade.audit WHERE org_id=NEW.org_id AND seq=NEW.seq+1;
    PERFORM set_config('agromax.terra_org',coalesce(previous_scope,''),true);
  ELSIF TG_TABLE_NAME='deal_messages' THEN
    position:=NEW.serial;
    SELECT digest INTO predecessor FROM trade.deal_messages WHERE room=NEW.room AND serial=NEW.serial-1;
    SELECT prior INTO successor FROM trade.deal_messages WHERE room=NEW.room AND serial=NEW.serial+1;
  ELSE
    position:=NEW.serial;
    SELECT digest INTO predecessor FROM trade.settlement_events WHERE deal=NEW.deal AND serial=NEW.serial-1;
    SELECT prior INTO successor FROM trade.settlement_events WHERE deal=NEW.deal AND serial=NEW.serial+1;
  END IF;
  IF position=1 THEN
    predecessor := repeat('0',64);
  END IF;
  IF predecessor IS DISTINCT FROM NEW.prior OR (successor IS NOT NULL AND successor<>NEW.digest) THEN
    RAISE EXCEPTION 'invalid append-only digest chain link' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trade_audit_previous_link AFTER INSERT ON trade.audit
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trade.assert_chain_link();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER deal_previous_link AFTER INSERT ON trade.deal_messages
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trade.assert_chain_link();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER escrow_previous_link AFTER INSERT ON trade.settlement_events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trade.assert_chain_link();
