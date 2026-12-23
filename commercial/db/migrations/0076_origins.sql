CREATE TABLE trade.origins(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{32}$'),
 org_id text NOT NULL, deal text NOT NULL REFERENCES trade.market_contracts(id),
 ticket text NOT NULL, passport text NOT NULL, harvest date NOT NULL, variety text NOT NULL CHECK(length(variety) BETWEEN 1 AND 64),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','private','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(deal,ticket)
);
--> statement-breakpoint
CREATE INDEX origin_owner_date ON trade.origins(org_id,created_at DESC);
--> statement-breakpoint
ALTER TABLE trade.origins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.origins FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY owner_origins ON trade.origins USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY verify_origin ON trade.origins FOR SELECT USING(id=current_setting('agromax.origin_id',true));
--> statement-breakpoint
REVOKE ALL ON trade.origins FROM PUBLIC;
