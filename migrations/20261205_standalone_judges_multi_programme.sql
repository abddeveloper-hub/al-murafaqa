-- ============================================================================
-- MIGRATION: Standalone Judges + Multi-Programme Assignment System
-- File: migrations/20261205_standalone_judges_multi_programme.sql
--
-- Execute in Supabase Dashboard -> SQL Editor -> New Query
--
-- What this migration changes cleanly:
--   1. Makes public.judge_tokens.fest_id NULLABLE so Judges can be added
--      independently without picking a programme upfront.
--   2. Adds idempotent weight / programme_instructions columns on judge_tokens
--      (if not already added by 20261202_premium_scoring_system.sql).
--   3. Creates public.judge_fest_assignments join table so Admin can assign
--      one or many Programmes to a Judge (and one or many Judges to a Programme).
--   4. Backfills any existing judge_tokens.fest_id links into judge_fest_assignments.
--   5. Updates verify_judge_token(p_token, p_fest_id) and upsert_judge_judgment(...)
--      so one Judge Login Code (JDG-XXXX) works seamlessly across 0, 1, or many
--      assigned Programmes.
-- ============================================================================

-- 1. Make judge_tokens.fest_id optional + ensure default weight/notes columns exist
ALTER TABLE public.judge_tokens
  ALTER COLUMN fest_id DROP NOT NULL;

ALTER TABLE public.judge_tokens
  ADD COLUMN IF NOT EXISTS weight NUMERIC(5,2) NOT NULL DEFAULT 1.0,
  ADD COLUMN IF NOT EXISTS programme_instructions TEXT NOT NULL DEFAULT '';

-- 2. Join table linking Judges <-> Programmes
CREATE TABLE IF NOT EXISTS public.judge_fest_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  judge_token_id UUID NOT NULL REFERENCES public.judge_tokens(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  weight NUMERIC(5,2) NOT NULL DEFAULT 1.0,
  instructions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_judge_fest_assignment UNIQUE (judge_token_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_judge_fest_assignments_judge_id
  ON public.judge_fest_assignments(judge_token_id);

CREATE INDEX IF NOT EXISTS idx_judge_fest_assignments_event_id
  ON public.judge_fest_assignments(event_id);

-- Backfill any legacy single-programme tokens into judge_fest_assignments
INSERT INTO public.judge_fest_assignments (judge_token_id, event_id, weight, instructions)
SELECT
  jt.id,
  jt.fest_id,
  COALESCE(jt.weight, 1.0),
  COALESCE(jt.programme_instructions, '')
FROM public.judge_tokens jt
WHERE jt.fest_id IS NOT NULL
ON CONFLICT (judge_token_id, event_id) DO NOTHING;

-- RLS & permissions aligned with judge_tokens / judgment_entries
ALTER TABLE public.judge_fest_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all for judge_fest_assignments" ON public.judge_fest_assignments;
CREATE POLICY "Allow all for judge_fest_assignments"
  ON public.judge_fest_assignments FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.judge_fest_assignments
  TO anon, authenticated, service_role;

-- 3. Replace verify_judge_token to support 0, 1, or multiple assigned programmes
DROP FUNCTION IF EXISTS public.verify_judge_token(TEXT);
DROP FUNCTION IF EXISTS public.verify_judge_token(TEXT, UUID);

CREATE OR REPLACE FUNCTION public.verify_judge_token(
  p_token TEXT,
  p_fest_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_clean_token TEXT;
  v_tok public.judge_tokens%ROWTYPE;
  v_assigned_fests JSONB := '[]'::jsonb;
  v_selected_fest_id UUID;
  v_fest public.events%ROWTYPE;
  v_has_fest BOOLEAN := false;
  v_entry public.judgment_entries%ROWTYPE;
  v_has_entry BOOLEAN := false;
  v_entries JSONB := '[]'::jsonb;
BEGIN
  v_clean_token := upper(regexp_replace(trim(coalesce(p_token, '')), '\s+', '-', 'g'));
  IF v_clean_token = '' THEN
    RAISE EXCEPTION 'Access token is required.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_tok
  FROM public.judge_tokens
  WHERE upper(trim(token)) = v_clean_token
  LIMIT 1;

  IF NOT FOUND OR v_tok.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'This token is invalid or has been revoked by the admin' USING ERRCODE = 'P0001';
  END IF;

  IF v_tok.expires_at IS NOT NULL AND v_tok.expires_at <= timezone('utc'::text, now()) THEN
    RAISE EXCEPTION 'This access token has expired. Please contact the festival administration.' USING ERRCODE = 'P0001';
  END IF;

  -- Gather all assigned programmes from judge_fest_assignments + legacy judge_tokens.fest_id
  WITH assigned_rows AS (
    SELECT
      jfa.event_id,
      COALESCE(jfa.weight, v_tok.weight, 1.0) AS weight,
      COALESCE(NULLIF(jfa.instructions, ''), v_tok.programme_instructions, '') AS instructions
    FROM public.judge_fest_assignments jfa
    WHERE jfa.judge_token_id = v_tok.id
    UNION
    SELECT
      v_tok.fest_id AS event_id,
      COALESCE(v_tok.weight, 1.0) AS weight,
      COALESCE(v_tok.programme_instructions, '') AS instructions
    WHERE v_tok.fest_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.judge_fest_assignments j2
        WHERE j2.judge_token_id = v_tok.id AND j2.event_id = v_tok.fest_id
      )
  )
  SELECT COALESCE(
    jsonb_agg(
      to_jsonb(e) || jsonb_build_object(
        'assignment_weight', a.weight,
        'assignment_instructions', a.instructions
      )
      ORDER BY e.category, e.day_number, e.code, e.title
    ),
    '[]'::jsonb
  )
  INTO v_assigned_fests
  FROM assigned_rows a
  JOIN public.events e ON e.id = a.event_id;

  -- Pick requested programme (if assigned) or fall back to first assigned programme
  IF p_fest_id IS NOT NULL THEN
    SELECT (elem->>'id')::uuid INTO v_selected_fest_id
    FROM jsonb_array_elements(v_assigned_fests) elem
    WHERE (elem->>'id')::uuid = p_fest_id
    LIMIT 1;
  END IF;

  IF v_selected_fest_id IS NULL AND jsonb_array_length(v_assigned_fests) > 0 THEN
    v_selected_fest_id := (v_assigned_fests->0->>'id')::uuid;
  END IF;

  IF v_selected_fest_id IS NOT NULL THEN
    SELECT * INTO v_fest
    FROM public.events
    WHERE id = v_selected_fest_id
    LIMIT 1;
    v_has_fest := FOUND;
  END IF;

  UPDATE public.judge_tokens
  SET last_activity_at = timezone('utc'::text, now()),
      updated_at = timezone('utc'::text, now())
  WHERE id = v_tok.id;

  IF v_has_fest THEN
    SELECT * INTO v_entry
    FROM public.judgment_entries
    WHERE fest_id = v_fest.id
      AND judge_token_id = v_tok.id
    LIMIT 1;
    v_has_entry := FOUND;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(je) ORDER BY je.updated_at DESC), '[]'::jsonb)
  INTO v_entries
  FROM public.judgment_entries je
  WHERE je.judge_token_id = v_tok.id;

  RETURN jsonb_build_object(
    'tokenRecord', to_jsonb(v_tok),
    'fest', CASE WHEN v_has_fest THEN to_jsonb(v_fest) ELSE NULL END,
    'assignedFests', v_assigned_fests,
    'entry', CASE WHEN v_has_entry THEN to_jsonb(v_entry) ELSE NULL END,
    'entries', v_entries
  );
END;
$$;

-- 4. Update upsert_judge_judgment to authorize any assigned programme and save p_fest_id
CREATE OR REPLACE FUNCTION public.upsert_judge_judgment(
  p_token TEXT,
  p_fest_id UUID,
  p_rules JSONB,
  p_rules_summary TEXT DEFAULT '',
  p_scores_or_remarks JSONB DEFAULT '[]'::jsonb
)
RETURNS public.judgment_entries
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_clean_token TEXT;
  v_tok public.judge_tokens%ROWTYPE;
  v_is_assigned BOOLEAN := false;
  v_rules JSONB := COALESCE(p_rules, '[]'::jsonb);
  v_remarks JSONB := COALESCE(p_scores_or_remarks, '[]'::jsonb);
  v_summary TEXT := trim(coalesce(p_rules_summary, ''));
  v_saved public.judgment_entries%ROWTYPE;
BEGIN
  v_clean_token := upper(regexp_replace(trim(coalesce(p_token, '')), '\s+', '-', 'g'));
  IF v_clean_token = '' THEN
    RAISE EXCEPTION 'This token is invalid or has been revoked by the admin' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_tok
  FROM public.judge_tokens
  WHERE upper(trim(token)) = v_clean_token
  LIMIT 1;

  IF NOT FOUND OR v_tok.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'This token is invalid or has been revoked by the admin' USING ERRCODE = 'P0001';
  END IF;

  IF v_tok.expires_at IS NOT NULL AND v_tok.expires_at <= timezone('utc'::text, now()) THEN
    RAISE EXCEPTION 'This access token has expired. Please contact the festival administration.' USING ERRCODE = 'P0001';
  END IF;

  SELECT (
    (v_tok.fest_id IS NOT NULL AND v_tok.fest_id = p_fest_id)
    OR EXISTS (
      SELECT 1
      FROM public.judge_fest_assignments jfa
      WHERE jfa.judge_token_id = v_tok.id
        AND jfa.event_id = p_fest_id
    )
  ) INTO v_is_assigned;

  IF v_is_assigned IS NOT TRUE THEN
    RAISE EXCEPTION 'Unauthorized scope: this judge is not assigned to the selected programme.' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(v_rules) <> 'array' THEN
    RAISE EXCEPTION 'Invalid rules payload format.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(v_rules) = 0 AND v_summary = '' THEN
    RAISE EXCEPTION 'Please enter at least one judgment rule/criterion or summary before saving.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.judgment_entries (
    fest_id,
    judge_token_id,
    rules,
    rules_summary,
    scores_or_remarks,
    status,
    is_published,
    published_at,
    created_at,
    updated_at
  ) VALUES (
    p_fest_id,
    v_tok.id,
    v_rules,
    v_summary,
    CASE WHEN jsonb_typeof(v_remarks) = 'array' THEN v_remarks ELSE '[]'::jsonb END,
    'SUBMITTED',
    false,
    NULL,
    timezone('utc'::text, now()),
    timezone('utc'::text, now())
  )
  ON CONFLICT (fest_id, judge_token_id) DO UPDATE SET
    rules = EXCLUDED.rules,
    rules_summary = EXCLUDED.rules_summary,
    scores_or_remarks = EXCLUDED.scores_or_remarks,
    status = 'SUBMITTED',
    is_published = false,
    published_at = NULL,
    updated_at = timezone('utc'::text, now())
  RETURNING * INTO v_saved;

  UPDATE public.judge_tokens
  SET last_activity_at = timezone('utc'::text, now()),
      updated_at = timezone('utc'::text, now())
  WHERE id = v_tok.id;

  RETURN v_saved;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_judge_token(TEXT, UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_judge_judgment(TEXT, UUID, JSONB, TEXT, JSONB) TO anon, authenticated, service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.judge_fest_assignments;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
