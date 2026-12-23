CREATE TABLE trade.deal_rooms (
 id text PRIMARY KEY, lot text NOT NULL REFERENCES trade.market_lots(id), owner text NOT NULL REFERENCES organizations(id),
 guest text NOT NULL REFERENCES organizations(id), CHECK(owner<>guest), UNIQUE(lot,guest)
);
--> statement-breakpoint
CREATE TABLE trade.deal_messages (
 id text PRIMARY KEY, room text NOT NULL REFERENCES trade.deal_rooms(id), org_id text NOT NULL REFERENCES organizations(id),
 actor text NOT NULL, token text NOT NULL, serial integer NOT NULL, prior text NOT NULL, digest text NOT NULL, data jsonb NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(room,serial), UNIQUE(room,org_id,token)
);
--> statement-breakpoint
CREATE TABLE trade.deal_reads (
 room text NOT NULL REFERENCES trade.deal_rooms(id), org_id text NOT NULL REFERENCES organizations(id),
 serial integer NOT NULL CHECK(serial>=0), PRIMARY KEY(room,org_id)
);
--> statement-breakpoint
CREATE TABLE trade.settlements (
 id text PRIMARY KEY REFERENCES trade.market_contracts(id), seller text NOT NULL REFERENCES organizations(id),
 buyer text NOT NULL REFERENCES organizations(id), data jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE TABLE trade.settlement_events (
 id text PRIMARY KEY, deal text NOT NULL REFERENCES trade.settlements(id), org_id text NOT NULL REFERENCES organizations(id),
 actor text NOT NULL, token text NOT NULL, serial integer NOT NULL, prior text NOT NULL, digest text NOT NULL, data jsonb NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(deal,serial), UNIQUE(deal,org_id,token)
);
--> statement-breakpoint
CREATE TABLE trade.escrow_postings (
 event text NOT NULL REFERENCES trade.settlement_events(id), line integer NOT NULL,
 debit text NOT NULL CHECK(debit IN ('local_funding','held','seller_release','buyer_refund','disputed')),
 credit text NOT NULL CHECK(credit IN ('local_funding','held','seller_release','buyer_refund','disputed')),
 amount bigint NOT NULL CHECK(amount>0 AND debit<>credit), PRIMARY KEY(event,line)
);
--> statement-breakpoint
CREATE TABLE trade.settlement_approvals (
 deal text NOT NULL REFERENCES trade.settlements(id), org_id text NOT NULL REFERENCES organizations(id),
 token text NOT NULL, decision text NOT NULL UNIQUE REFERENCES trade.decisions(id), hash text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(deal,org_id,token)
);
--> statement-breakpoint
CREATE TABLE trade.trade_documents (
 id text PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), room text REFERENCES trade.deal_rooms(id),
 deal text REFERENCES trade.settlements(id), kind text NOT NULL, media text NOT NULL,
 digest text NOT NULL, encoded text NOT NULL CHECK(length(encoded)<=400000), CHECK((room IS NULL)<>(deal IS NULL))
);
--> statement-breakpoint
CREATE TABLE trade.settlement_reviews (
 deal text NOT NULL REFERENCES trade.settlements(id), org_id text NOT NULL REFERENCES organizations(id),
 target text NOT NULL REFERENCES organizations(id), score integer NOT NULL CHECK(score BETWEEN 1 AND 5),
 comment text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(deal,org_id), CHECK(org_id<>target)
);
--> statement-breakpoint
CREATE TABLE trade.settlement_samples (
 deal text PRIMARY KEY REFERENCES trade.settlements(id), seller text NOT NULL REFERENCES organizations(id),
 buyer text NOT NULL REFERENCES organizations(id), product text NOT NULL, region text NOT NULL, grade text NOT NULL,
 badge boolean NOT NULL, price bigint NOT NULL CHECK(price>0), on_time boolean NOT NULL,
 deviation numeric NOT NULL, disputed boolean NOT NULL, closed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE INDEX settlement_sample_region ON trade.settlement_samples(product,region,grade,closed_at);
--> statement-breakpoint
CREATE TABLE trade.market_watch (
 org_id text NOT NULL REFERENCES organizations(id), product text NOT NULL, region text NOT NULL, grade text NOT NULL,
 PRIMARY KEY(org_id,product,region,grade)
);
--> statement-breakpoint
CREATE TABLE trade.market_peer_follow (
 org_id text NOT NULL REFERENCES organizations(id), peer text NOT NULL REFERENCES organizations(id),
 PRIMARY KEY(org_id,peer), CHECK(org_id<>peer)
);
--> statement-breakpoint
DO $$ DECLARE name text;
 BEGIN
 FOREACH name IN ARRAY ARRAY['deal_rooms','deal_messages','deal_reads','settlements','settlement_events','escrow_postings','settlement_approvals',
 'trade_documents','settlement_reviews','settlement_samples','market_watch','market_peer_follow'] LOOP
 EXECUTE format('ALTER TABLE trade.%I ENABLE ROW LEVEL SECURITY',name);
 EXECUTE format('ALTER TABLE trade.%I FORCE ROW LEVEL SECURITY',name);
 EXECUTE format($f$CREATE POLICY settlement_read ON trade.%I FOR SELECT USING(current_setting('agromax.deal_read',true)='yes')$f$,name);
 EXECUTE format($f$CREATE POLICY settlement_write ON trade.%I FOR ALL USING(current_setting('agromax.deal_write',true)='yes')
 WITH CHECK(current_setting('agromax.deal_write',true)='yes')$f$,name);
 END LOOP;
 FOREACH name IN ARRAY ARRAY['deal_messages','settlement_events','escrow_postings','trade_documents','settlement_reviews','settlement_samples'] LOOP
 EXECUTE format('CREATE TRIGGER deal_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON trade.%I FOR EACH STATEMENT EXECUTE FUNCTION trade.audit_append_only()',name);
 END LOOP;
 END $$;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA trade FROM PUBLIC;
