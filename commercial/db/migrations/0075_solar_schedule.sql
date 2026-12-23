CREATE INDEX application_solar_schedule ON field_learning.application_plans
(org_id, field_id, geometry, created_at DESC)
WHERE plan->>'origin'='solar' AND state IN ('draft','approved');
