CREATE TABLE field_learning.coop_grants (
  hub_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  farm_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK(scope IN ('monitor','dispatch')),
  granted_by text NOT NULL REFERENCES auth_users(id),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY(hub_id,farm_id),
  CHECK(hub_id<>farm_id)
);
--> statement-breakpoint
CREATE INDEX coop_grants_farm ON field_learning.coop_grants(farm_id,hub_id);
--> statement-breakpoint
CREATE TABLE field_learning.coop_engineers (
  hub_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true,
  capacity smallint NOT NULL CHECK(capacity BETWEEN 1 AND 50),
  PRIMARY KEY(hub_id,user_id)
);
--> statement-breakpoint
CREATE INDEX coop_engineer_account ON field_learning.coop_engineers(user_id,hub_id) WHERE active;
--> statement-breakpoint
CREATE TABLE field_learning.coop_dispatch_rules (
  hub_id text PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  min_risk text NOT NULL CHECK(min_risk IN ('urgent','inspect')),
  sla_hours smallint NOT NULL CHECK(sla_hours BETWEEN 1 AND 168),
  next_scan timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE field_learning.coop_tasks (
  hub_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  farm_id text NOT NULL,
  field_id text NOT NULL,
  id text NOT NULL,
  created_by text NOT NULL,
  mutation text NOT NULL,
  request_digest text NOT NULL,
  assigned_to text NOT NULL,
  mode text NOT NULL CHECK(mode IN ('manual','auto')),
  title text NOT NULL,
  notes text NOT NULL,
  evidence jsonb NOT NULL,
  signal text,
  state text NOT NULL CHECK(state IN ('assigned','in_progress','done','cancelled')),
  revision integer NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  due_at timestamptz NOT NULL,
  closed_at timestamptz,
  PRIMARY KEY(hub_id,id),
  UNIQUE(hub_id,created_by,mutation),
  UNIQUE(hub_id,farm_id,field_id,signal),
  FOREIGN KEY(farm_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(hub_id,assigned_to) REFERENCES field_learning.coop_engineers(hub_id,user_id),
  CHECK((state IN ('done','cancelled'))=(closed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX coop_tasks_one_open ON field_learning.coop_tasks(hub_id,farm_id,field_id)
 WHERE state IN ('assigned','in_progress');
--> statement-breakpoint
CREATE INDEX coop_tasks_due ON field_learning.coop_tasks(hub_id,due_at,id);
--> statement-breakpoint
CREATE INDEX coop_tasks_assigned ON field_learning.coop_tasks(assigned_to,due_at,id);
--> statement-breakpoint
CREATE INDEX coop_tasks_farm ON field_learning.coop_tasks(farm_id,due_at,id);
--> statement-breakpoint
CREATE TABLE field_learning.coop_task_history (
  hub_id text NOT NULL,
  task_id text NOT NULL,
  revision integer NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  details jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(hub_id,task_id,revision),
  FOREIGN KEY(hub_id,task_id) REFERENCES field_learning.coop_tasks(hub_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE field_learning.coop_connectors (
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id text NOT NULL,
  field_id text,
  label text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('erp','weather','machine')),
  token_digest text NOT NULL,
  created_by text NOT NULL REFERENCES auth_users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE field_learning.coop_deliveries (
  org_id text NOT NULL,
  connector_id text NOT NULL,
  event_id text NOT NULL,
  field_id text NOT NULL,
  digest text NOT NULL,
  entry jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,connector_id,event_id),
  FOREIGN KEY(org_id,connector_id) REFERENCES field_learning.coop_connectors(org_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX coop_deliveries_recent ON field_learning.coop_deliveries(org_id,received_at DESC,event_id);
--> statement-breakpoint
CREATE INDEX coop_deliveries_quota ON field_learning.coop_deliveries(org_id,connector_id,received_at DESC);
--> statement-breakpoint
ALTER TABLE field_learning.coop_grants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_grants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_grant_party ON field_learning.coop_grants
 USING(current_setting('agromax.coop_org',true) IN (hub_id,farm_id))
 WITH CHECK(farm_id=current_setting('agromax.coop_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.coop_engineers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_engineers FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_engineer_party ON field_learning.coop_engineers
 USING(hub_id=current_setting('agromax.coop_org',true) OR user_id=current_setting('agromax.coop_actor',true))
 WITH CHECK(hub_id=current_setting('agromax.coop_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.coop_dispatch_rules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_dispatch_rules FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_rule_hub ON field_learning.coop_dispatch_rules USING(hub_id=current_setting('agromax.coop_org',true));
--> statement-breakpoint
CREATE POLICY coop_grant_engineer_read ON field_learning.coop_grants FOR SELECT
 USING(EXISTS(SELECT 1 FROM field_learning.coop_engineers e
   WHERE e.hub_id=coop_grants.hub_id AND e.user_id=current_setting('agromax.coop_actor',true) AND e.active));
--> statement-breakpoint
ALTER TABLE field_learning.coop_tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_tasks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_task_party ON field_learning.coop_tasks
 USING((current_setting('agromax.coop_org',true) IN (hub_id,farm_id) OR
   (assigned_to=current_setting('agromax.coop_actor',true)
    AND EXISTS(SELECT 1 FROM field_learning.coop_engineers e
      WHERE (e.hub_id,e.user_id)=(coop_tasks.hub_id,coop_tasks.assigned_to) AND e.active)))
   AND (hub_id=farm_id OR EXISTS(SELECT 1 FROM field_learning.coop_grants g
     WHERE (g.hub_id,g.farm_id)=(coop_tasks.hub_id,coop_tasks.farm_id) AND g.revoked_at IS NULL AND g.scope='dispatch')))
 WITH CHECK(hub_id=current_setting('agromax.coop_org',true) OR assigned_to=current_setting('agromax.coop_actor',true));
--> statement-breakpoint
ALTER TABLE field_learning.coop_task_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_task_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_task_history_party ON field_learning.coop_task_history
 USING(EXISTS(SELECT 1 FROM field_learning.coop_tasks t WHERE (t.hub_id,t.id)=(coop_task_history.hub_id,coop_task_history.task_id)));
--> statement-breakpoint
ALTER TABLE field_learning.coop_connectors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_connectors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_connector_farm ON field_learning.coop_connectors USING(org_id=current_setting('agromax.coop_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.coop_deliveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.coop_deliveries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY coop_delivery_farm ON field_learning.coop_deliveries USING(org_id=current_setting('agromax.coop_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.coop_grants,field_learning.coop_engineers,field_learning.coop_dispatch_rules,
 field_learning.coop_tasks,field_learning.coop_task_history,field_learning.coop_connectors,field_learning.coop_deliveries FROM PUBLIC;
