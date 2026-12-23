ALTER TABLE auth_users ADD COLUMN business_name text, ADD COLUMN business_province text, ADD COLUMN business_role text;
--> statement-breakpoint
CREATE TABLE trade.market_photos (
  lot text NOT NULL REFERENCES trade.market_lots(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 2),
  media text NOT NULL CHECK (media IN ('image/jpeg','image/png')),
  encoded text NOT NULL CHECK (length(encoded) BETWEEN 1 AND 280000),
  PRIMARY KEY (lot,position)
);
--> statement-breakpoint
ALTER TABLE trade.market_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE trade.market_photos FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY market_photo_read ON trade.market_photos FOR SELECT USING (current_setting('agromax.market_read',true)='yes');
--> statement-breakpoint
CREATE POLICY market_photo_insert ON trade.market_photos FOR INSERT WITH CHECK (
  current_setting('agromax.market_write',true)='yes' AND EXISTS (
    SELECT 1 FROM trade.market_lots l WHERE l.id=lot AND l.org_id=current_setting('agromax.terra_org',true)
  )
);
