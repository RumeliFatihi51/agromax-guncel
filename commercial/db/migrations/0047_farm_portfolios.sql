CREATE TABLE field_learning.farm_portfolios (
  org_id text NOT NULL REFERENCES organizations(id),
  id text NOT NULL CHECK(id ~ '^[a-f0-9]{32}$'),
  actor text NOT NULL,
  mutation text NOT NULL CHECK(mutation ~ '^[a-f0-9]{32}$'),
  title text NOT NULL CHECK(char_length(title) BETWEEN 3 AND 100),
  state text NOT NULL CHECK(state IN ('draft','approved','retired')),
  method text NOT NULL,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  input jsonb NOT NULL CHECK(jsonb_typeof(input)='object'),
  basis jsonb NOT NULL CHECK(jsonb_typeof(basis)='object'),
  result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
  approval jsonb,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,id),
  UNIQUE(org_id,mutation),
  CHECK((state='draft')=(approval IS NULL)),
  CHECK((state='retired')=(retired_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX farm_portfolio_one_active ON field_learning.farm_portfolios(org_id) WHERE state='approved';
--> statement-breakpoint
CREATE INDEX farm_portfolio_library ON field_learning.farm_portfolios(org_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX farm_operation_portfolio ON field_learning.farm_operations(org_id,(plan #>> '{portfolio,id}'))
 WHERE plan ? 'portfolio';
--> statement-breakpoint
ALTER TABLE field_learning.farm_portfolios ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE field_learning.farm_portfolios FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY farm_portfolio_org ON field_learning.farm_portfolios
 USING (org_id=current_setting('agromax.terra_org',true))
 WITH CHECK (org_id=current_setting('agromax.terra_org',true));
