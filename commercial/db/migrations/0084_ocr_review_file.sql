ALTER TABLE trade.ocr_reviews ADD COLUMN encoded text CHECK(encoded IS NULL OR (admission_id IS NOT NULL AND length(encoded)<=280000));
