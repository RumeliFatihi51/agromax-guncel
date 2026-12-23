CREATE TABLE trade.catalog_overrides (
 id text PRIMARY KEY, data jsonb NOT NULL, actor text NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE TABLE trade.market_lots (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL,
 admission text NOT NULL UNIQUE REFERENCES trade.admissions(id), product text NOT NULL, mode text NOT NULL,
 state text NOT NULL CHECK(state IN ('open','closed','cancelled')), stock int NOT NULL CHECK(stock>=0),
 ends timestamptz NOT NULL, initial_ends timestamptz NOT NULL, data jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE INDEX market_discovery ON trade.market_lots(mode,product,ends,id) WHERE state='open';
--> statement-breakpoint
CREATE TABLE trade.market_capacity_entries (entry text PRIMARY KEY REFERENCES field_learning.clearing_entries(id), lot text NOT NULL UNIQUE REFERENCES trade.market_lots(id));
--> statement-breakpoint
CREATE TABLE trade.market_offers (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL,
 lot text NOT NULL REFERENCES trade.market_lots(id), admission text NOT NULL UNIQUE REFERENCES trade.admissions(id),
 decision text REFERENCES trade.decisions(id), token text NOT NULL, payload_hash text NOT NULL, price bigint NOT NULL,
 quantity int NOT NULL CHECK(quantity>0), state text NOT NULL, data jsonb NOT NULL,
 parent text REFERENCES trade.market_offers(id), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(org_id,token)
);
--> statement-breakpoint
CREATE INDEX market_offer_order ON trade.market_offers(lot,state,price DESC,created_at,id);
--> statement-breakpoint
CREATE TABLE trade.market_actions (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL, lot text NOT NULL REFERENCES trade.market_lots(id),
 offer text NOT NULL REFERENCES trade.market_offers(id), decision text NOT NULL UNIQUE REFERENCES trade.decisions(id),
 state text NOT NULL, UNIQUE(org_id,offer)
);
--> statement-breakpoint
CREATE TABLE trade.market_contracts (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), buyer text NOT NULL REFERENCES organizations(id), lot text NOT NULL REFERENCES trade.market_lots(id),
 offer text NOT NULL UNIQUE REFERENCES trade.market_offers(id), data jsonb NOT NULL, digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE TABLE trade.market_deliveries (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), contract text NOT NULL REFERENCES trade.market_contracts(id),
 actor text NOT NULL, token text NOT NULL, quantity integer NOT NULL CHECK(quantity>0), state text NOT NULL, data jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(contract,token)
);
--> statement-breakpoint
CREATE TABLE trade.market_pool_parts (
 lot text NOT NULL REFERENCES trade.market_lots(id), source text NOT NULL UNIQUE REFERENCES trade.market_lots(id),
 org_id text NOT NULL REFERENCES organizations(id), decision text NOT NULL UNIQUE REFERENCES trade.decisions(id),
 quantity int NOT NULL CHECK(quantity>0), PRIMARY KEY(lot,source)
);
--> statement-breakpoint
CREATE TABLE trade.market_inbox (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), kind text NOT NULL, lot text NOT NULL REFERENCES trade.market_lots(id),
 reference text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(org_id,kind,reference)
);
--> statement-breakpoint
CREATE TABLE trade.market_purchase_costs (
 id text PRIMARY KEY REFERENCES trade.market_deliveries(id), org_id text NOT NULL REFERENCES organizations(id),
 field_id text NOT NULL, geometry text NOT NULL, day date NOT NULL, currency text NOT NULL, amount bigint NOT NULL CHECK(amount>=0),
 contract text NOT NULL REFERENCES trade.market_contracts(id), plan text NOT NULL,
 FOREIGN KEY (org_id,field_id) REFERENCES farm_records(user_id,id)
);
--> statement-breakpoint
CREATE INDEX market_purchase_field ON trade.market_purchase_costs(org_id,field_id,geometry,day);
--> statement-breakpoint
DO $$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['market_lots','market_offers','market_actions','market_contracts','market_deliveries','market_pool_parts','market_inbox','market_purchase_costs'] LOOP
  EXECUTE format('ALTER TABLE trade.%I ENABLE ROW LEVEL SECURITY',name);
  EXECUTE format('ALTER TABLE trade.%I FORCE ROW LEVEL SECURITY',name);
  EXECUTE format($p$CREATE POLICY market_read ON trade.%I FOR SELECT USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.market_read',true)='yes')$p$,name);
  EXECUTE format($p$CREATE POLICY market_write ON trade.%I FOR ALL USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.market_write',true)='yes')
   WITH CHECK(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.market_write',true)='yes')$p$,name);
 END LOOP;
END $$;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA trade FROM PUBLIC;
