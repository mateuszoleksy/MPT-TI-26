ALTER TABLE product_images
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'blix',
  ADD COLUMN IF NOT EXISTS ean text,
  ADD COLUMN IF NOT EXISTS product_name text,
  ADD COLUMN IF NOT EXISTS brand text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS product_images_ean_idx
  ON product_images(ean)
  WHERE ean IS NOT NULL;
--> statement-breakpoint
CREATE TABLE offer_image_matches (
  offer_id text PRIMARY KEY REFERENCES offer_candidates(id) ON DELETE CASCADE,
  image_url text REFERENCES product_images(url),
  status text NOT NULL CHECK (status IN ('matched', 'placeholder')),
  match_method text NOT NULL CHECK (match_method IN ('ean', 'direct', 'name_brand', 'none')),
  match_score double precision NOT NULL CHECK (match_score >= 0 AND match_score <= 1),
  matched_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status = 'matched' AND image_url IS NOT NULL AND match_method <> 'none')
    OR (status = 'placeholder' AND image_url IS NULL AND match_method = 'none')
  )
);
--> statement-breakpoint
CREATE INDEX offer_image_matches_status_idx ON offer_image_matches(status);
