
CREATE TABLE product_images (
  url text PRIMARY KEY,
  content_type text NOT NULL,
  data bytea NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  downloaded_at timestamptz NOT NULL DEFAULT now()
);
