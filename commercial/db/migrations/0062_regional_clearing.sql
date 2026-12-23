CREATE TABLE field_learning.clearing_gate (id integer PRIMARY KEY CHECK (id=1));
--> statement-breakpoint
INSERT INTO field_learning.clearing_gate VALUES (1);
--> statement-breakpoint
CREATE TABLE field_learning.clearing_consent (
 org_id text PRIMARY KEY REFERENCES organizations(id), version integer NOT NULL CHECK(version>0),
 allowed boolean NOT NULL, actor text NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
CREATE TABLE field_learning.clearing_consents (
 org_id text NOT NULL REFERENCES organizations(id), version integer NOT NULL,
 allowed boolean NOT NULL, actor text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org_id,version)
);
--> statement-breakpoint
CREATE TABLE field_learning.clearing_entries (
 org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL UNIQUE, field_id text NOT NULL,
 consent_version integer NOT NULL, region text NOT NULL, resource_key text NOT NULL,
 opens timestamptz NOT NULL, closes timestamptz NOT NULL CHECK(closes>opens),
 state text NOT NULL CHECK(state IN ('open','closed')), data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,field_id) REFERENCES farm_records(user_id,id),
 FOREIGN KEY(org_id,consent_version) REFERENCES field_learning.clearing_consents(org_id,version)
);
--> statement-breakpoint
CREATE INDEX clearing_pool ON field_learning.clearing_entries(region,closes) WHERE state='open';
--> statement-breakpoint
CREATE INDEX clearing_resource ON field_learning.clearing_entries(org_id,resource_key,closes) WHERE state='open';
--> statement-breakpoint
CREATE TABLE field_learning.clearing_bookings (
 id text PRIMARY KEY, offer_id text NOT NULL REFERENCES field_learning.clearing_entries(id),
 request_id text NOT NULL REFERENCES field_learning.clearing_entries(id),
 provider text NOT NULL REFERENCES organizations(id), demander text NOT NULL REFERENCES organizations(id) CHECK (demander<>provider),
 request_token text NOT NULL, amount bigint NOT NULL CHECK(amount>0), starts timestamptz NOT NULL,
 ends timestamptz NOT NULL CHECK (ends>starts), expires timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','confirmed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(demander,request_token)
);
--> statement-breakpoint
CREATE INDEX clearing_bookings_offer ON field_learning.clearing_bookings(offer_id,state,expires);
--> statement-breakpoint
CREATE INDEX clearing_bookings_request ON field_learning.clearing_bookings(request_id,state,expires);
--> statement-breakpoint
ALTER TABLE field_learning.clearing_consent ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_consent FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_consents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_consents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_bookings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.clearing_bookings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY clearing_consent_scope ON field_learning.clearing_consent USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.clearing_service',true)='yes')
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY clearing_consents_scope ON field_learning.clearing_consents USING(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY clearing_entry_scope ON field_learning.clearing_entries USING(org_id=current_setting('agromax.terra_org',true) OR current_setting('agromax.clearing_service',true)='yes')
 WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY clearing_booking_scope ON field_learning.clearing_bookings USING(provider=current_setting('agromax.terra_org',true) OR demander=current_setting('agromax.terra_org',true) OR current_setting('agromax.clearing_service',true)='yes')
 WITH CHECK(provider=current_setting('agromax.terra_org',true) OR demander=current_setting('agromax.terra_org',true));
--> statement-breakpoint
REVOKE ALL ON field_learning.clearing_gate,field_learning.clearing_consent,field_learning.clearing_consents,field_learning.clearing_entries,field_learning.clearing_bookings FROM PUBLIC;
