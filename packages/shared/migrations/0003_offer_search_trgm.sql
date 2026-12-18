DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm is unavailable; skipping the optional offer search index';
    RETURN;
  END;

  BEGIN
  CREATE INDEX IF NOT EXISTS offer_candidates_search_trgm
    ON offer_candidates USING gin (
      translate(
        lower(
          coalesce(name, '') || ' ' ||
          coalesce(payload->>'sourceName', '') || ' ' ||
          coalesce(payload->>'brand', '') || ' ' ||
          coalesce(category, '') || ' ' ||
          coalesce(payload->>'conditions', '') || ' ' ||
          coalesce(payload->'assortment'->>'name', '') || ' ' ||
          coalesce(payload->'productDetails'->'description'->>'value', payload->'productDetails'->>'description', '') || ' ' ||
          coalesce(payload->'productDetails'->'details'->>'value', payload->'productDetails'->>'details', '') || ' ' ||
          coalesce(payload->'productDetails'->'notes'->>'value', payload->'productDetails'->>'notes', '') || ' ' ||
          coalesce(payload->'productDetails'->'variant'->>'value', payload->'productDetails'->>'variant', '') || ' ' ||
          coalesce(payload->'productDetails'->'flavor'->>'value', payload->'productDetails'->>'flavor', '') || ' ' ||
          coalesce(payload->'productDetails'->'ingredients'->>'value', payload->'productDetails'->>'ingredients', '')
        ),
        'ąćęłńóśźż',
        'acelnoszz'
      ) gin_trgm_ops
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Unable to create optional offer search index';
  END;
END $$;
