-- Restricted transaction scopes. The application sets the organization after
-- authentication; a generic read/write flag is insufficient to access a row.
CREATE FUNCTION trade.scope_org() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('agromax.terra_org',true),'')
$$;
--> statement-breakpoint
CREATE FUNCTION trade.worker_scope() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT trade.scope_org()='market-worker' AND current_setting('agromax.market_write',true)='yes'
$$;
--> statement-breakpoint
CREATE FUNCTION trade.lot_scope(key text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT key=ANY(string_to_array(coalesce(current_setting('agromax.market_lots',true),''),','))
 AND current_setting('agromax.market_write',true)='yes'
 AND EXISTS(SELECT 1 FROM memberships WHERE organization_id=trade.scope_org()
   AND user_id=current_setting('agromax.trade_actor',true) AND role<>'viewer')
$$;
--> statement-breakpoint
CREATE FUNCTION trade.referee_scope() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT current_setting('agromax.deal_referee',true)='yes'
 AND EXISTS (SELECT 1 FROM memberships m JOIN trade.roles r
 ON r.org_id=m.organization_id AND r.actor=m.user_id
 WHERE m.organization_id=trade.scope_org() AND m.user_id=current_setting('agromax.trade_actor',true)
 AND r.roles ? 'finance')
$$;
--> statement-breakpoint
-- Persist locks separately from the legacy shared moderation model.
CREATE TABLE trade.operation_locks(key text PRIMARY KEY);
--> statement-breakpoint
ALTER TABLE trade.operation_locks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.operation_locks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY operation_lock_scope ON trade.operation_locks FOR ALL
 USING(key=current_setting('agromax.operation_lock',true) AND trade.scope_org() IS NOT NULL)
 WITH CHECK(key=current_setting('agromax.operation_lock',true) AND trade.scope_org() IS NOT NULL);
--> statement-breakpoint
REVOKE ALL ON trade.operation_locks FROM PUBLIC;
--> statement-breakpoint
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['market_lots','market_offers','market_actions','market_contracts','market_deliveries','market_pool_parts','market_inbox','market_purchase_costs'] LOOP
  EXECUTE format('DROP POLICY market_read ON trade.%I',tab);
  EXECUTE format('DROP POLICY market_write ON trade.%I',tab);
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['deal_rooms','deal_messages','deal_reads','settlements','settlement_events','escrow_postings','settlement_approvals','trade_documents','settlement_reviews','settlement_samples','market_watch','market_peer_follow'] LOOP
  EXECUTE format('DROP POLICY settlement_read ON trade.%I',tab);
  EXECUTE format('DROP POLICY settlement_write ON trade.%I',tab);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY settlement_parties ON trade.settlements FOR ALL USING (
 trade.scope_org() IN (seller,buyer) OR (trade.referee_scope() AND coalesce((data->>'frozen')::numeric,0)>0)
) WITH CHECK (
 trade.scope_org() IN (seller,buyer) OR (trade.referee_scope() AND id=current_setting('agromax.deal_target',true))
);
--> statement-breakpoint
CREATE POLICY contract_parties ON trade.market_contracts FOR SELECT USING (
 trade.scope_org() IN(org_id,buyer) OR trade.worker_scope()
 OR (data->'allocation' @> jsonb_build_array(jsonb_build_object('org',trade.scope_org())))
 OR (trade.referee_scope() AND EXISTS (SELECT 1 FROM trade.settlements s WHERE s.id=market_contracts.id))
);
--> statement-breakpoint
CREATE POLICY contract_insert ON trade.market_contracts FOR INSERT WITH CHECK (
 trade.scope_org() IN(org_id,buyer) OR trade.worker_scope() OR trade.lot_scope(lot)
);
--> statement-breakpoint
CREATE POLICY room_parties ON trade.deal_rooms FOR SELECT USING (
 trade.scope_org() IN(owner,guest) OR (trade.referee_scope() AND EXISTS (
 SELECT 1 FROM trade.market_contracts c JOIN trade.settlements s ON s.id=c.id
 WHERE c.id=current_setting('agromax.deal_target',true) AND c.lot=deal_rooms.lot
 AND ((c.org_id=deal_rooms.owner AND c.buyer=deal_rooms.guest) OR (c.buyer=deal_rooms.owner AND c.org_id=deal_rooms.guest))))
);
--> statement-breakpoint
CREATE POLICY room_create ON trade.deal_rooms FOR INSERT WITH CHECK(trade.scope_org() IN(owner,guest));
--> statement-breakpoint
CREATE FUNCTION trade.can_room(key text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM trade.deal_rooms WHERE id=key)
$$;
--> statement-breakpoint
CREATE FUNCTION trade.can_deal(key text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM trade.settlements WHERE id=key)
$$;
--> statement-breakpoint
CREATE POLICY messages_read ON trade.deal_messages FOR SELECT USING(trade.can_room(room));
--> statement-breakpoint
CREATE POLICY messages_write ON trade.deal_messages FOR INSERT WITH CHECK(org_id=trade.scope_org() AND trade.can_room(room));
--> statement-breakpoint
CREATE POLICY reads_read ON trade.deal_reads FOR SELECT USING(trade.can_room(room));
--> statement-breakpoint
CREATE POLICY reads_write ON trade.deal_reads FOR ALL USING(org_id=trade.scope_org() AND trade.can_room(room)) WITH CHECK(org_id=trade.scope_org() AND trade.can_room(room));
--> statement-breakpoint
CREATE POLICY events_read ON trade.settlement_events FOR SELECT USING(trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY events_write ON trade.settlement_events FOR INSERT WITH CHECK(org_id=trade.scope_org() AND trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY escrow_read ON trade.escrow_postings FOR SELECT USING(EXISTS(SELECT 1 FROM trade.settlement_events e WHERE e.id=event));
--> statement-breakpoint
CREATE POLICY escrow_write ON trade.escrow_postings FOR INSERT WITH CHECK(EXISTS(SELECT 1 FROM trade.settlement_events e WHERE e.id=event AND e.org_id=trade.scope_org()));
--> statement-breakpoint
CREATE POLICY approvals_scope ON trade.settlement_approvals FOR ALL USING(org_id=trade.scope_org() AND trade.can_deal(deal)) WITH CHECK(org_id=trade.scope_org() AND trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY documents_read ON trade.trade_documents FOR SELECT USING(org_id=trade.scope_org() OR trade.can_room(room) OR trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY documents_insert ON trade.trade_documents FOR INSERT WITH CHECK(org_id=trade.scope_org() AND (trade.can_room(room) OR trade.can_deal(deal)));
--> statement-breakpoint
CREATE POLICY reviews_read ON trade.settlement_reviews FOR SELECT USING(trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY reviews_insert ON trade.settlement_reviews FOR INSERT WITH CHECK(org_id=trade.scope_org() AND trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY samples_read ON trade.settlement_samples FOR SELECT USING(
 trade.scope_org() IN(seller,buyer)
 OR current_setting('agromax.trade_score_org',true) IN(seller,buyer)
 OR (product=current_setting('agromax.benchmark_product',true) AND region=current_setting('agromax.benchmark_region',true)
 AND grade=current_setting('agromax.benchmark_grade',true) AND NOT disputed AND closed_at>=now()-interval '91 days')
);
--> statement-breakpoint
CREATE POLICY samples_insert ON trade.settlement_samples FOR INSERT WITH CHECK(trade.scope_org() IN(seller,buyer) AND trade.can_deal(deal));
--> statement-breakpoint
CREATE POLICY watch_scope ON trade.market_watch FOR ALL USING(org_id=trade.scope_org()) WITH CHECK(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY follow_scope ON trade.market_peer_follow FOR ALL USING(org_id=trade.scope_org()) WITH CHECK(org_id=trade.scope_org());
--> statement-breakpoint
-- Public listing discovery is intentionally shared. Private rows require ownership,
-- a contract/room relationship or the authorized, resource-specific matching operation.
CREATE POLICY lot_read ON trade.market_lots FOR SELECT USING(
 org_id=trade.scope_org() OR trade.worker_scope()
 OR (state='open' AND trade.scope_org() IS NOT NULL AND current_setting('agromax.market_read',true)='yes'
 AND EXISTS(SELECT 1 FROM trade.admissions a WHERE a.id=market_lots.admission AND a.state='ready'))
 OR EXISTS(SELECT 1 FROM trade.market_contracts c WHERE c.lot=market_lots.id)
 OR EXISTS(SELECT 1 FROM trade.deal_rooms r WHERE r.lot=market_lots.id)
);
--> statement-breakpoint
CREATE POLICY lot_insert ON trade.market_lots FOR INSERT WITH CHECK(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY lot_update ON trade.market_lots FOR UPDATE USING(org_id=trade.scope_org() OR trade.worker_scope() OR (state='open' AND trade.lot_scope(id) AND EXISTS(SELECT 1 FROM trade.admissions a WHERE a.id=market_lots.admission AND a.state='ready')))
 WITH CHECK(org_id=trade.scope_org() OR trade.worker_scope() OR (trade.lot_scope(id) AND EXISTS(SELECT 1 FROM trade.admissions a WHERE a.id=market_lots.admission AND a.state='ready')));
--> statement-breakpoint
CREATE POLICY offer_read ON trade.market_offers FOR SELECT USING(
 org_id=trade.scope_org() OR trade.worker_scope()
 OR EXISTS(SELECT 1 FROM trade.market_lots l WHERE l.id=market_offers.lot AND
 (l.org_id=trade.scope_org() OR trade.lot_scope(l.id) OR
  (l.state='open' AND (l.mode='auction' OR (l.mode='rfq' AND coalesce(l.data->>'sealed','false')='false')))))
);
--> statement-breakpoint
CREATE POLICY offer_insert ON trade.market_offers FOR INSERT WITH CHECK(org_id=trade.scope_org() AND EXISTS(SELECT 1 FROM trade.market_lots l WHERE l.id=market_offers.lot));
--> statement-breakpoint
CREATE POLICY offer_update ON trade.market_offers FOR UPDATE USING(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot))
 WITH CHECK(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot));
--> statement-breakpoint
CREATE POLICY action_read ON trade.market_actions FOR SELECT USING(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot));
--> statement-breakpoint
CREATE POLICY action_insert ON trade.market_actions FOR INSERT WITH CHECK(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY action_update ON trade.market_actions FOR UPDATE USING(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot)) WITH CHECK(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot));
--> statement-breakpoint
CREATE POLICY delivery_scope ON trade.market_deliveries FOR ALL USING(EXISTS(SELECT 1 FROM trade.market_contracts c WHERE c.id=contract AND trade.scope_org() IN(c.org_id,c.buyer)))
 WITH CHECK(EXISTS(SELECT 1 FROM trade.market_contracts c WHERE c.id=contract AND trade.scope_org() IN(c.org_id,c.buyer)));
--> statement-breakpoint
CREATE POLICY pool_read ON trade.market_pool_parts FOR SELECT USING(org_id=trade.scope_org() OR trade.worker_scope() OR EXISTS(SELECT 1 FROM trade.market_lots l WHERE l.id=market_pool_parts.lot));
--> statement-breakpoint
CREATE POLICY pool_insert ON trade.market_pool_parts FOR INSERT WITH CHECK(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY pool_delete ON trade.market_pool_parts FOR DELETE USING(org_id=trade.scope_org() OR EXISTS(SELECT 1 FROM trade.market_lots l WHERE l.id=market_pool_parts.lot AND l.org_id=trade.scope_org()));
--> statement-breakpoint
CREATE POLICY inbox_read ON trade.market_inbox FOR SELECT USING(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY inbox_insert ON trade.market_inbox FOR INSERT WITH CHECK(org_id=trade.scope_org() OR trade.worker_scope() OR trade.lot_scope(lot));
--> statement-breakpoint
CREATE POLICY purchase_read ON trade.market_purchase_costs FOR SELECT USING(org_id=trade.scope_org());
--> statement-breakpoint
CREATE POLICY purchase_insert ON trade.market_purchase_costs FOR INSERT WITH CHECK(org_id=trade.scope_org() OR EXISTS(SELECT 1 FROM trade.market_contracts c WHERE c.id=contract AND c.buyer=market_purchase_costs.org_id AND c.org_id=trade.scope_org()));
--> statement-breakpoint
DROP POLICY market_photo_read ON trade.market_photos;
--> statement-breakpoint
CREATE POLICY market_photo_read ON trade.market_photos FOR SELECT USING(EXISTS(SELECT 1 FROM trade.market_lots l WHERE l.id=market_photos.lot));
--> statement-breakpoint
ALTER TABLE trade.trade_documents ADD COLUMN object_key text, ADD COLUMN object_backend text;
--> statement-breakpoint
ALTER TABLE trade.trade_documents ADD CONSTRAINT trade_document_storage CHECK (
 (object_key IS NULL AND object_backend IS NULL AND length(encoded)>0) OR
 (object_key ~ '^trade-documents/[a-f0-9]{32}/[a-f0-9]{64}$' AND object_backend IN ('local','remote') AND encoded='')
) NOT VALID;
