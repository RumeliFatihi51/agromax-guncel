CREATE TABLE field_learning.macro_entries(
 org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 field_id text NOT NULL, consent_version integer NOT NULL, actor text NOT NULL,
 province text NOT NULL, basin text NOT NULL, crop text NOT NULL,
 harvest date NOT NULL, as_of date NOT NULL CHECK(harvest-as_of BETWEEN 30 AND 60),
 source_digest text NOT NULL CHECK(source_digest ~ '^[a-f0-9]{64}$'),
 tonnes numeric NOT NULL CHECK(tonnes>0), demand numeric NOT NULL CHECK(demand>=0),
 spread numeric NOT NULL CHECK(spread BETWEEN 0 AND 1),
 stress numeric NOT NULL CHECK(stress BETWEEN 0 AND 1),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,field_id)
);
--> statement-breakpoint
CREATE INDEX macro_region ON field_learning.macro_entries(as_of,province,basin,crop);
--> statement-breakpoint
ALTER TABLE field_learning.macro_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.macro_entries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY macro_owner ON field_learning.macro_entries USING(org_id=current_setting('agromax.terra_org',true)) WITH CHECK(org_id=current_setting('agromax.terra_org',true));
--> statement-breakpoint
CREATE POLICY macro_pool ON field_learning.macro_entries FOR SELECT USING(current_setting('agromax.macro_service',true)='yes');
--> statement-breakpoint
REVOKE ALL ON field_learning.macro_entries FROM PUBLIC;
