DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm is unavailable; skipping optional offer name indexes';
    RETURN;
  END;

  CREATE INDEX IF NOT EXISTS offer_candidates_name_trgm
    ON offer_candidates USING gin (lower(name) gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS offer_candidates_source_name_trgm
    ON offer_candidates USING gin (lower(payload->>'sourceName') gin_trgm_ops);
END $$;
