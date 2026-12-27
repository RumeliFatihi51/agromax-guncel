CREATE TABLE field_learning.ai_insights (
 org_id text NOT NULL, field_id text NOT NULL, geometry text NOT NULL CHECK(geometry ~ '^[a-f0-9]{64}$'),
 module text NOT NULL, severity integer NOT NULL CHECK(severity BETWEEN 0 AND 100),
 summary text NOT NULL, metrics jsonb NOT NULL CHECK(jsonb_typeof(metrics)='object'),
 confidence text NOT NULL CHECK(confidence IN ('recorded','research','review')),
 source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,field_id,module),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE field_learning.ai_insights ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.ai_insights FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_insight_scope ON field_learning.ai_insights USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.watch_events DROP CONSTRAINT watch_events_topic_check;
--> statement-breakpoint
ALTER TABLE field_learning.watch_events ADD CONSTRAINT watch_events_topic_check CHECK(topic IN ('sensors','vision','solar','microclimate','soil-twin','regional-intelligence','health-watch','trade','physics-twin','growth-twin','war-room','fleet','station-mesh','clearing','origins','macro','season-finance'));
--> statement-breakpoint
CREATE TABLE field_learning.ai_refresh_queue (
 org_id text NOT NULL, field_id text NOT NULL, revision bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(org_id,field_id),
 FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE field_learning.ai_refresh_queue ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.ai_refresh_queue FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_refresh_scope ON field_learning.ai_refresh_queue USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE FUNCTION field_learning.queue_ai_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o text; f text; item jsonb;
BEGIN
 IF TG_OP='DELETE' THEN
   item=to_jsonb(OLD);
 ELSE
   item=to_jsonb(NEW);
 END IF;
 o=coalesce(item->>'org_id',item->>'organization_id'); f=item->>'field_id';
 IF o=current_setting('agromax.terra_org',true) AND EXISTS(select 1 from farm_records where user_id=o and id=f and kind='field') THEN
   INSERT INTO field_learning.ai_refresh_queue AS q(org_id,field_id) VALUES(o,f)
   ON CONFLICT(org_id,field_id) DO UPDATE SET revision=q.revision+1;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER refresh_agronomy AFTER INSERT OR UPDATE OR DELETE ON field_learning.agronomy_runs FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_environment AFTER INSERT OR UPDATE OR DELETE ON field_learning.environment_runs FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_physics AFTER INSERT OR UPDATE OR DELETE ON field_learning.physics_twin_runs FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_branch AFTER INSERT OR UPDATE OR DELETE ON field_learning.season_branches FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_recipe AFTER INSERT OR UPDATE OR DELETE ON field_learning.application_plans FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_station AFTER INSERT OR UPDATE OR DELETE ON field_learning.field_stations FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_health AFTER INSERT OR UPDATE OR DELETE ON field_learning.health_checks FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_sensor AFTER INSERT ON sensor_readings FOR EACH ROW EXECUTE FUNCTION field_learning.queue_ai_refresh();
--> statement-breakpoint
CREATE TRIGGER refresh_vision AFTER INSERT OR UPDATE ON domain_records FOR EACH ROW WHEN (NEW.kind='vision_job') EXECUTE FUNCTION field_learning.queue_ai_refresh();
