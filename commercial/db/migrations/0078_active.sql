ALTER TABLE trade.admissions ADD COLUMN assessment jsonb, ADD COLUMN verdict boolean;
--> statement-breakpoint
CREATE INDEX active_review ON trade.admissions(at,id) WHERE verdict IS NOT NULL;
--> statement-breakpoint
ALTER TABLE trade.admission_gate ADD COLUMN learning jsonb NOT NULL DEFAULT '{}';
