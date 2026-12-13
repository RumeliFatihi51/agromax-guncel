ALTER TABLE field_learning.reassessment_signals
  DROP CONSTRAINT reassessment_signals_source_kind_check;
--> statement-breakpoint
ALTER TABLE field_learning.reassessment_signals
  ADD CONSTRAINT reassessment_signals_source_kind_check CHECK (
    source_kind IN ('measurement','spatial_analysis','research_import','water_balance','filiz_review')
  );
