CREATE TABLE IF NOT EXISTS trade.badge_states (org_id text NOT NULL, passport text NOT NULL,
  version integer NOT NULL, snapshot jsonb NOT NULL, PRIMARY KEY(org_id,passport),
  FOREIGN KEY(org_id,passport) REFERENCES trade.passports(org_id,id));
--> statement-breakpoint
CREATE TABLE trade.user_blocks (
  org_id text NOT NULL REFERENCES organizations(id), actor text NOT NULL REFERENCES auth_users(id),
  peer_org text NOT NULL REFERENCES organizations(id) CHECK(peer_org<>org_id),
  peer_actor text NOT NULL REFERENCES auth_users(id) CHECK(peer_actor<>actor),
  admission text NOT NULL REFERENCES trade.admissions(id), PRIMARY KEY(org_id,actor,peer_org,peer_actor)
);
--> statement-breakpoint
ALTER TABLE trade.badge_states ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.badge_states FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS trade_read ON trade.badge_states;
--> statement-breakpoint
DROP POLICY IF EXISTS trade_write ON trade.badge_states;
--> statement-breakpoint
CREATE POLICY trade_badge_scope ON trade.badge_states USING(org_id=current_setting('agromax.terra_org',true))
  WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
ALTER TABLE trade.user_blocks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.user_blocks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trade_user_block_read ON trade.user_blocks FOR SELECT
  USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.trade_reader',true)='yes');
--> statement-breakpoint
CREATE POLICY trade_user_block_write ON trade.user_blocks FOR ALL
  USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON trade.badge_states,trade.user_blocks FROM PUBLIC;
