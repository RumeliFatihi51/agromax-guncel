ALTER TABLE trade.market_purchase_costs
  ADD COLUMN settlement_event text REFERENCES trade.settlement_events(id),
  ADD CONSTRAINT purchase_cost_source_key CHECK (settlement_event IS NULL OR settlement_event = id);
--> statement-breakpoint
ALTER TABLE trade.market_purchase_costs DROP CONSTRAINT market_purchase_costs_id_fkey;
--> statement-breakpoint
CREATE FUNCTION trade.purchase_cost_source_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM trade.market_contracts c
    WHERE c.id = NEW.contract AND c.buyer = NEW.org_id
      AND c.data #>> '{source,field}' = NEW.field_id AND c.data #>> '{source,geometry}' = NEW.geometry
      AND c.data #>> '{source,plan}' = NEW.plan) THEN
    RAISE EXCEPTION 'purchase cost scope differs from the contract' USING ERRCODE = '23503';
  END IF;
  IF NEW.settlement_event IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM trade.market_deliveries d
      WHERE d.id = NEW.id AND d.contract = NEW.contract AND d.state = 'accepted') THEN
      RAISE EXCEPTION 'purchase cost requires an accepted delivery' USING ERRCODE = '23503';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM trade.settlement_events e
      JOIN trade.settlements s ON s.id = e.deal
      WHERE e.id = NEW.settlement_event AND e.deal = NEW.contract AND e.org_id = NEW.org_id
        AND e.data #>> '{command,action}' = 'close' AND NEW.amount = (s.data->>'released')::bigint) THEN
      RAISE EXCEPTION 'purchase cost requires a closed escrow event' USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER purchase_cost_source_guard BEFORE INSERT OR UPDATE ON trade.market_purchase_costs
FOR EACH ROW EXECUTE FUNCTION trade.purchase_cost_source_guard();
--> statement-breakpoint
ALTER TABLE trade.market_lots
  ADD CONSTRAINT lot_mode_allowed CHECK (mode IN ('spot','auction','forward','rfq','pool','capacity')) NOT VALID,
  ADD CONSTRAINT lot_positive_terms CHECK (
    CASE WHEN jsonb_typeof(data->'price') = 'number' AND jsonb_typeof(data->'quantity') = 'number'
      THEN (data->>'price')::numeric BETWEEN 1 AND 1000000000000
        AND (data->>'quantity')::numeric BETWEEN greatest(stock,1) AND 1000000000
      ELSE false END
    AND coalesce(data->>'from' <= data->>'to', false)) NOT VALID,
  ADD CONSTRAINT lot_admission_tenant_fk FOREIGN KEY (org_id,admission) REFERENCES trade.admissions(org_id,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.market_offers
  ADD CONSTRAINT offer_lot_identity UNIQUE (lot,id),
  ADD CONSTRAINT offer_valid_state CHECK (state IN ('queued','active','counter','contracted','lapsed')) NOT VALID,
  ADD CONSTRAINT offer_positive_price CHECK(price BETWEEN 1 AND 1000000000000) NOT VALID,
  ADD CONSTRAINT offer_admission_tenant_fk FOREIGN KEY (org_id,admission) REFERENCES trade.admissions(org_id,id) NOT VALID,
  ADD CONSTRAINT offer_decision_tenant_fk FOREIGN KEY (org_id,decision) REFERENCES trade.decisions(org_id,id) NOT VALID,
  ADD CONSTRAINT offer_parent_lot_fk FOREIGN KEY (lot,parent) REFERENCES trade.market_offers(lot,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.market_actions
  ADD CONSTRAINT market_action_state CHECK(state IN ('queued','contracted')) NOT VALID,
  ADD CONSTRAINT market_action_offer_lot_fk FOREIGN KEY (lot,offer) REFERENCES trade.market_offers(lot,id) NOT VALID,
  ADD CONSTRAINT market_action_decision_tenant_fk FOREIGN KEY (org_id,decision) REFERENCES trade.decisions(org_id,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.market_contracts
  ADD CONSTRAINT contract_party_identity UNIQUE (id,org_id,buyer),
  ADD CONSTRAINT contract_seller_identity UNIQUE (id,org_id),
  ADD CONSTRAINT contract_distinct_parties CHECK(org_id<>buyer) NOT VALID,
  ADD CONSTRAINT market_contract_offer_lot_fk FOREIGN KEY (lot,offer) REFERENCES trade.market_offers(lot,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.market_deliveries
  ADD CONSTRAINT delivery_valid_state CHECK(state IN ('waiting','accepted','declined')) NOT VALID,
  ADD CONSTRAINT delivery_contract_seller_fk FOREIGN KEY (contract,org_id) REFERENCES trade.market_contracts(id,org_id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.settlements
  ADD CONSTRAINT settlement_contract_parties_fk FOREIGN KEY (id,seller,buyer) REFERENCES trade.market_contracts(id,org_id,buyer) NOT VALID,
  ADD CONSTRAINT settlement_nonnegative_balance CHECK (
    CASE WHEN jsonb_typeof(data->'funding')='number' AND jsonb_typeof(data->'held')='number'
          AND jsonb_typeof(data->'frozen')='number' AND jsonb_typeof(data->'released')='number'
          AND jsonb_typeof(data->'refunded')='number'
      THEN least((data->>'funding')::numeric,(data->>'held')::numeric,(data->>'frozen')::numeric,
                 (data->>'released')::numeric,(data->>'refunded')::numeric) >= 0
        AND (data->>'funding')::numeric = (data->>'held')::numeric + (data->>'frozen')::numeric
                              + (data->>'released')::numeric + (data->>'refunded')::numeric
        AND trunc((data->>'funding')::numeric)=(data->>'funding')::numeric
        AND trunc((data->>'held')::numeric)=(data->>'held')::numeric
        AND trunc((data->>'frozen')::numeric)=(data->>'frozen')::numeric
        AND trunc((data->>'released')::numeric)=(data->>'released')::numeric
        AND trunc((data->>'refunded')::numeric)=(data->>'refunded')::numeric
      ELSE false END) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.settlement_approvals
  ADD CONSTRAINT escrow_approver_tenant_fk FOREIGN KEY (org_id,decision) REFERENCES trade.decisions(org_id,id) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.settlement_samples
  ADD CONSTRAINT escrow_sample_parties_fk FOREIGN KEY (deal,seller,buyer) REFERENCES trade.market_contracts(id,org_id,buyer) NOT VALID,
  ADD CONSTRAINT escrow_quality_deviation CHECK(deviation BETWEEN 0 AND 100) NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.audit ADD CONSTRAINT trade_audit_hash_shape CHECK (
  seq>0 AND prior ~ '^[a-f0-9]{64}$' AND digest ~ '^[a-f0-9]{64}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.deal_messages ADD CONSTRAINT message_hash_shape CHECK (
  serial>0 AND prior ~ '^[a-f0-9]{64}$' AND digest ~ '^[a-f0-9]{64}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE trade.settlement_events ADD CONSTRAINT escrow_event_hash_shape CHECK (
  serial>0 AND prior ~ '^[a-f0-9]{64}$' AND digest ~ '^[a-f0-9]{64}$') NOT VALID;
--> statement-breakpoint
CREATE INDEX market_lot_org_timeline ON trade.market_lots(org_id,state,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX market_offer_org_timeline ON trade.market_offers(org_id,state,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX market_contract_seller_timeline ON trade.market_contracts(org_id,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX market_contract_buyer_timeline ON trade.market_contracts(buyer,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX market_delivery_timeline ON trade.market_deliveries(contract,state,created_at DESC,id);
--> statement-breakpoint
CREATE INDEX deal_room_owner_idx ON trade.deal_rooms(owner,id);
--> statement-breakpoint
CREATE INDEX deal_room_guest_idx ON trade.deal_rooms(guest,id);
--> statement-breakpoint
CREATE INDEX deal_doc_room_idx ON trade.trade_documents(room,id) WHERE room IS NOT NULL;
--> statement-breakpoint
CREATE INDEX deal_doc_settlement_idx ON trade.trade_documents(deal,id) WHERE deal IS NOT NULL;
--> statement-breakpoint
CREATE INDEX settlement_sample_seller_timeline ON trade.settlement_samples(seller,closed_at DESC,deal);
--> statement-breakpoint
CREATE INDEX settlement_sample_buyer_timeline ON trade.settlement_samples(buyer,closed_at DESC,deal);
--> statement-breakpoint
CREATE INDEX clearing_booked_provider_timeline ON field_learning.clearing_bookings(provider,state,starts,id);
--> statement-breakpoint
CREATE INDEX clearing_booked_demander_timeline ON field_learning.clearing_bookings(demander,state,starts,id);
--> statement-breakpoint
CREATE VIEW trade.escrow_reconciliation WITH (security_invoker=true,security_barrier=true) AS
SELECT s.id AS deal,s.seller,s.buyer,
  (s.data->>'funding')::numeric AS recorded_funding,
  t.funded,t.held,t.frozen,t.released,t.refunded,
  t.held+t.frozen+t.released+t.refunded-t.funded AS difference,
  (t.funded,t.held,t.frozen,t.released,t.refunded) IS NOT DISTINCT FROM
    ((s.data->>'funding')::numeric,(s.data->>'held')::numeric,(s.data->>'frozen')::numeric,
     (s.data->>'released')::numeric,(s.data->>'refunded')::numeric) AS balances_match
FROM trade.settlements s
CROSS JOIN LATERAL (
  SELECT coalesce(sum(CASE WHEN p.credit='local_funding' THEN p.amount WHEN p.debit='local_funding' THEN -p.amount END),0) AS funded,
    coalesce(sum(CASE WHEN p.debit='held' THEN p.amount WHEN p.credit='held' THEN -p.amount END),0) AS held,
    coalesce(sum(CASE WHEN p.debit='disputed' THEN p.amount WHEN p.credit='disputed' THEN -p.amount END),0) AS frozen,
    coalesce(sum(CASE WHEN p.debit='seller_release' THEN p.amount WHEN p.credit='seller_release' THEN -p.amount END),0) AS released,
    coalesce(sum(CASE WHEN p.debit='buyer_refund' THEN p.amount WHEN p.credit='buyer_refund' THEN -p.amount END),0) AS refunded
  FROM trade.settlement_events e JOIN trade.escrow_postings p ON p.event=e.id WHERE e.deal=s.id
) t;
--> statement-breakpoint
REVOKE ALL ON trade.escrow_reconciliation FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION trade.assert_escrow_postings() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE target text; valid boolean;
BEGIN
  IF TG_TABLE_NAME = 'settlements' THEN target := NEW.id;
  ELSE SELECT deal INTO STRICT target FROM trade.settlement_events WHERE id=NEW.event;
  END IF;
  SELECT balances_match AND difference=0 INTO valid FROM trade.escrow_reconciliation WHERE deal=target;
  IF valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'escrow state does not match posted entries' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER escrow_state_matches_postings AFTER INSERT OR UPDATE OF data ON trade.settlements
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trade.assert_escrow_postings();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER escrow_postings_match_state AFTER INSERT ON trade.escrow_postings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trade.assert_escrow_postings();
