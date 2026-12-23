-- Diagnostic output for migration owners. It contains counts, no tenant identities.
SELECT 'domain_field_ownership' AS invariant,count(*) AS violations
FROM domain_records d LEFT JOIN farm_records f ON f.user_id=d.organization_id AND f.id=d.field_id
WHERE d.field_id IS NOT NULL AND f.id IS NULL
UNION ALL
SELECT 'analysis_field_ownership',count(*) FROM farm_analysis_jobs a
LEFT JOIN farm_records f ON f.user_id=a.user_id AND f.id=a.field_id
WHERE a.field_id IS NOT NULL AND f.id IS NULL
UNION ALL
SELECT 'escrow_reconciliation',count(*) FROM trade.escrow_reconciliation WHERE difference<>0 OR NOT balances_match
UNION ALL
SELECT 'escrow_contract_parties',count(*) FROM trade.settlements s
LEFT JOIN trade.market_contracts c ON (c.id,c.org_id,c.buyer)=(s.id,s.seller,s.buyer) WHERE c.id IS NULL;

WITH links AS (
  SELECT 'trade.audit' AS stream,seq AS ordinal,prior,
    lag(digest) OVER (PARTITION BY org_id ORDER BY seq) AS preceding,
    row_number() OVER (PARTITION BY org_id ORDER BY seq) AS expected FROM trade.audit
  UNION ALL
  SELECT 'trade.deal_messages',serial,prior,lag(digest) OVER (PARTITION BY room ORDER BY serial),
    row_number() OVER (PARTITION BY room ORDER BY serial) FROM trade.deal_messages
  UNION ALL
  SELECT 'trade.settlement_events',serial,prior,lag(digest) OVER (PARTITION BY deal ORDER BY serial),
    row_number() OVER (PARTITION BY deal ORDER BY serial) FROM trade.settlement_events
)
SELECT stream,count(*) FILTER (WHERE ordinal<>expected OR prior<>coalesce(preceding,repeat('0',64))) AS violations
FROM links GROUP BY stream ORDER BY stream;

WITH trades AS (
  SELECT product,region,grade,count(DISTINCT buyer) AS buyers,count(DISTINCT seller) AS sellers,
    count(DISTINCT buyer) FILTER(WHERE badge) AS proved_buyers,
    count(DISTINCT seller) FILTER(WHERE badge) AS proved_sellers,
    count(DISTINCT buyer) FILTER(WHERE NOT badge) AS standard_buyers,
    count(DISTINCT seller) FILTER(WHERE NOT badge) AS standard_sellers
  FROM trade.settlement_samples
  WHERE NOT disputed
    AND closed_at >= ((CURRENT_DATE-90)::timestamp AT TIME ZONE 'Europe/Istanbul')
    AND closed_at < (CURRENT_DATE::timestamp AT TIME ZONE 'Europe/Istanbul')
  GROUP BY product,region,grade
)
SELECT count(*) FILTER(WHERE least(buyers,sellers)<5) AS suppressed_price_groups,
       count(*) FILTER(WHERE least(buyers,sellers)>=5) AS eligible_price_groups,
       count(*) FILTER(WHERE least(proved_buyers,proved_sellers,standard_buyers,standard_sellers)>=5) AS eligible_premium_groups
FROM trades;
