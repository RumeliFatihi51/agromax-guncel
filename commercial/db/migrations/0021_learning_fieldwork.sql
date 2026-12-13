CREATE TABLE field_learning.fieldwork_campaigns (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  actor_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 100),
  method text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  starts_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  UNIQUE (org_id,id),
  UNIQUE (org_id,digest)
);
--> statement-breakpoint
CREATE TABLE field_learning.fieldwork_tasks (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  field_id text NOT NULL,
  campaign_id text NOT NULL,
  task_key text NOT NULL,
  geometry text NOT NULL,
  scheduled_on date NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','observed','unavailable','dismissed')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision>=0),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
  FOREIGN KEY (org_id,campaign_id) REFERENCES field_learning.fieldwork_campaigns(org_id,id),
  FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id),
  UNIQUE (org_id,id),
  UNIQUE (org_id,campaign_id,task_key)
);
--> statement-breakpoint
CREATE UNIQUE INDEX fieldwork_active_task ON field_learning.fieldwork_tasks(org_id,task_key) WHERE state='open';
--> statement-breakpoint
CREATE INDEX fieldwork_tasks_dates ON field_learning.fieldwork_tasks(org_id,scheduled_on,field_id);
--> statement-breakpoint
CREATE TABLE field_learning.fieldwork_events (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  task_id text NOT NULL,
  actor_id text NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  event text NOT NULL CHECK (event IN ('observed','unavailable','dismissed','reopen')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 8 AND 800),
  evidence jsonb,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (org_id,task_id) REFERENCES field_learning.fieldwork_tasks(org_id,id),
  UNIQUE (org_id,task_id,revision),
  CHECK ((event='observed')=(evidence IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_campaigns ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_campaigns FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fieldwork_campaign_scope ON field_learning.fieldwork_campaigns
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_tasks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fieldwork_task_scope ON field_learning.fieldwork_tasks
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.fieldwork_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY fieldwork_event_scope ON field_learning.fieldwork_events
  USING (org_id=current_setting('agromax.terra_org',true))
  WITH CHECK (org_id=current_setting('agromax.terra_org',true));
