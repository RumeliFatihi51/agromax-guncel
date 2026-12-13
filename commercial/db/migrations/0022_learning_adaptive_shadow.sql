ALTER TABLE field_learning.shadow_decisions
  ADD COLUMN variant text NOT NULL DEFAULT 'et_multiplier' CHECK (variant IN ('et_multiplier','adaptive_residual'));
--> statement-breakpoint
CREATE INDEX learning_matches_variant_series ON field_learning.pilot_matches
  (org_id,(result #>> '{shadow,modelId}'),(result #>> '{shadow,variant}'),horizon)
  WHERE jsonb_typeof(result #> '{shadow,estimateMm}')='number';
