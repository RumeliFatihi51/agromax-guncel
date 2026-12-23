CREATE SCHEMA IF NOT EXISTS trade;
--> statement-breakpoint
REVOKE ALL ON SCHEMA trade FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE trade.admission_gate(id integer PRIMARY KEY CHECK(id=1));
--> statement-breakpoint
INSERT INTO trade.admission_gate VALUES(1);
--> statement-breakpoint
CREATE TABLE trade.profiles (org_id text PRIMARY KEY REFERENCES organizations(id), data jsonb NOT NULL);
--> statement-breakpoint
CREATE TABLE trade.roles (org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL, roles jsonb NOT NULL, PRIMARY KEY(org_id,actor));
--> statement-breakpoint
CREATE TABLE trade.checks (org_id text NOT NULL REFERENCES organizations(id), kind text NOT NULL, state text NOT NULL CHECK(state IN ('pending','verified','rejected','expired')),
  actor text NOT NULL, value_hint text NOT NULL, provider text, receipt text, challenge text, attempts integer NOT NULL DEFAULT 0, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires timestamptz, PRIMARY KEY(org_id,kind));
--> statement-breakpoint
CREATE TABLE trade.factors (org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL, sealed text NOT NULL,
  enabled boolean NOT NULL DEFAULT false, last_step bigint NOT NULL DEFAULT -1, failures integer NOT NULL DEFAULT 0, attempt_window timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,actor));
--> statement-breakpoint
CREATE TABLE trade.passports (org_id text NOT NULL, field_id text NOT NULL, id text NOT NULL UNIQUE,
  geometry text NOT NULL, tier integer NOT NULL CHECK(tier BETWEEN 0 AND 3), version integer NOT NULL DEFAULT 1, region text NOT NULL,
  PRIMARY KEY(org_id,field_id), UNIQUE(org_id,id), FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id));
--> statement-breakpoint
CREATE TABLE trade.grants (org_id text NOT NULL, passport text NOT NULL, buyer text NOT NULL REFERENCES organizations(id) CHECK(buyer<>org_id),
  version integer NOT NULL, tier integer NOT NULL CHECK(tier BETWEEN 2 AND 3), nda text, accepted_by text, revoked boolean NOT NULL DEFAULT false,
  expires timestamptz NOT NULL, PRIMARY KEY(org_id,passport,buyer), FOREIGN KEY(org_id,passport) REFERENCES trade.passports(org_id,id));
--> statement-breakpoint
CREATE TABLE trade.admissions (org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL UNIQUE, actor text NOT NULL,
  kind text NOT NULL, commodity text NOT NULL, price bigint NOT NULL CHECK(price>0), currency text NOT NULL,
  images jsonb NOT NULL, state text NOT NULL CHECK(state IN ('ready','review','rejected')), flags jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,id));
--> statement-breakpoint
CREATE INDEX trade_admission_daily ON trade.admissions(org_id,actor,kind,at DESC);
--> statement-breakpoint
CREATE INDEX trade_admission_image_exact ON trade.admissions USING gin(images jsonb_path_ops);
--> statement-breakpoint
CREATE INDEX trade_admission_image_recent ON trade.admissions(at DESC) WHERE jsonb_array_length(images)>0;
--> statement-breakpoint
CREATE TABLE trade.references (commodity text NOT NULL, currency text NOT NULL, amount bigint NOT NULL CHECK(amount>0),
  source text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(commodity,currency));
--> statement-breakpoint
CREATE TABLE trade.reports (org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL,
  target text NOT NULL REFERENCES trade.admissions(id), actor text NOT NULL, reason text NOT NULL,
  state text NOT NULL CHECK(state IN ('open','upheld','dismissed')), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id), UNIQUE(org_id,target,actor));
--> statement-breakpoint
CREATE TABLE trade.blocks (org_id text NOT NULL REFERENCES organizations(id), peer text NOT NULL REFERENCES organizations(id) CHECK(peer<>org_id),
 PRIMARY KEY(org_id,peer));
--> statement-breakpoint
CREATE TABLE trade.blacklist (org_id text PRIMARY KEY REFERENCES organizations(id), reason text NOT NULL, actor text NOT NULL);
--> statement-breakpoint
CREATE TABLE trade.decisions (org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL UNIQUE,
  maker text NOT NULL, checker text, data jsonb NOT NULL, digest text NOT NULL, threshold bigint NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','approved','rejected')), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id), CHECK(checker IS NULL OR checker<>maker));
--> statement-breakpoint
CREATE TABLE trade.attestations (org_id text NOT NULL REFERENCES organizations(id), decision text NOT NULL REFERENCES trade.decisions(id),
  actor text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(org_id,decision));
--> statement-breakpoint
CREATE TABLE trade.outcomes (org_id text NOT NULL REFERENCES organizations(id), decision text NOT NULL UNIQUE REFERENCES trade.decisions(id),
  data jsonb NOT NULL, actor text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,decision));
--> statement-breakpoint
CREATE TABLE trade.audit (org_id text NOT NULL REFERENCES organizations(id), seq integer NOT NULL,
  prior text NOT NULL, digest text NOT NULL, payload jsonb NOT NULL, PRIMARY KEY(org_id,seq));
--> statement-breakpoint
CREATE FUNCTION trade.audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'Trade audit is append-only'; END $$;
--> statement-breakpoint
CREATE TRIGGER trade_audit_sealed BEFORE UPDATE OR DELETE OR TRUNCATE ON trade.audit
 FOR EACH STATEMENT EXECUTE FUNCTION trade.audit_append_only();
--> statement-breakpoint
DO $$ DECLARE name text;
 BEGIN
  FOREACH name IN ARRAY ARRAY['profiles','roles','checks','factors','passports','grants','admissions','reports','blocks','blacklist','decisions','attestations','outcomes','audit'] LOOP
    EXECUTE format('ALTER TABLE trade.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE trade.%I FORCE ROW LEVEL SECURITY',name);
    IF name NOT IN ('checks','factors','roles','audit') THEN
      EXECUTE format($s$CREATE POLICY trade_read ON trade.%I FOR SELECT USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.trade_reader',true)='yes')$s$,name);
    ELSE
      EXECUTE format($s$CREATE POLICY trade_read ON trade.%I FOR SELECT USING(org_id=current_setting('agromax.terra_org',true))$s$,name);
    END IF;
    EXECUTE format($s$CREATE POLICY trade_write ON trade.%I FOR ALL USING(org_id=current_setting('agromax.terra_org',true))
      WITH CHECK(org_id=current_setting('agromax.terra_org',true))$s$,name);
  END LOOP;
 END $$;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA trade FROM PUBLIC;
