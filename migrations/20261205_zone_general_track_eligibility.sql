-- ============================================================================
-- MIGRATION: Zone & General Track Eligibility Rules (High/Mid/Low + General A/B/All General)
-- File: migrations/20261205_zone_general_track_eligibility.sql
--
-- Execute in Supabase Dashboard -> SQL Editor -> New Query
--
-- Rules encoded cleanly:
--   - HIGH ZONE (Senior) participants -> eligible for High Zone, General A, and All General
--   - MID ZONE & LOW ZONE (Others)   -> eligible for their own Zone, General B, and All General
--   - General / General A / General B / All General are competition tracks,
--     NOT separate student enrollment divisions.
-- ============================================================================

-- 1. Normalize event category capitalization so "LOW ZONE" and "Low Zone" merge cleanly
UPDATE public.events
SET category = CASE
  WHEN lower(trim(category)) = 'low zone' THEN 'Low Zone'
  WHEN lower(trim(category)) = 'mid zone' THEN 'Mid Zone'
  WHEN lower(trim(category)) = 'high zone' THEN 'High Zone'
  WHEN lower(trim(category)) = 'general a' THEN 'General A'
  WHEN lower(trim(category)) = 'general b' THEN 'General B'
  WHEN lower(trim(category)) = 'all general' THEN 'All General'
  ELSE trim(category)
END
WHERE lower(trim(category)) IN ('low zone', 'mid zone', 'high zone', 'general a', 'general b', 'all general')
  AND category IS DISTINCT FROM CASE
    WHEN lower(trim(category)) = 'low zone' THEN 'Low Zone'
    WHEN lower(trim(category)) = 'mid zone' THEN 'Mid Zone'
    WHEN lower(trim(category)) = 'high zone' THEN 'High Zone'
    WHEN lower(trim(category)) = 'general a' THEN 'General A'
    WHEN lower(trim(category)) = 'general b' THEN 'General B'
    WHEN lower(trim(category)) = 'all general' THEN 'All General'
    ELSE trim(category)
  END;

-- 2. Mark General / General A / General B as Shared Programme Tracks (type = 'genre')
--    instead of standalone student enrollment categories in fest_settings.custom_categories
UPDATE public.fest_settings
SET custom_categories = (
  WITH base AS (
    SELECT elem
    FROM jsonb_array_elements(COALESCE(custom_categories, '[]'::jsonb)) elem
  ),
  normalized AS (
    SELECT
      CASE
        WHEN elem->>'id' = 'cat_general' OR lower(trim(elem->>'name')) IN ('general', 'all general') THEN
          elem || jsonb_build_object(
            'name', 'All General',
            'code', 'ALLG',
            'type', 'genre',
            'description', 'Open to all zones (High Zone, Mid Zone & Low Zone)',
            'eligible_zones', '["high","mid","low"]'::jsonb,
            'max_events', NULL
          )
        WHEN elem->>'id' = 'cat_general_a' OR lower(trim(elem->>'name')) = 'general a' THEN
          elem || jsonb_build_object(
            'name', 'General A',
            'code', 'GENA',
            'type', 'genre',
            'description', 'Senior (High Zone) only General Track',
            'eligible_zones', '["high"]'::jsonb,
            'max_events', NULL
          )
        WHEN elem->>'id' = 'cat_general_b' OR lower(trim(elem->>'name')) = 'general b' THEN
          elem || jsonb_build_object(
            'name', 'General B',
            'code', 'GENB',
            'type', 'genre',
            'description', 'Mid Zone & Low Zone General Track (non-Senior)',
            'eligible_zones', '["mid","low"]'::jsonb,
            'max_events', NULL
          )
        ELSE elem
      END AS obj
    FROM base
  )
  SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb)
  FROM normalized
),
updated_at = timezone('utc'::text, now())
WHERE id = 1
  AND jsonb_typeof(custom_categories) = 'array';

NOTIFY pgrst, 'reload schema';
