-- ==============================================================================
-- AL MURAFAQA • ENTERPRISE COMPETITION SCORING, EVALUATION & RESULT WORKFLOW
-- Migration: 20261202_premium_scoring_system.sql
--
-- IMPORTANT SETUP INSTRUCTIONS:
-- 1. Execute this file once in Supabase Dashboard -> SQL Editor -> New Query.
-- 2. Ensure Admin / Super Admin users in Supabase Auth have app_metadata set:
--      {"role": "superadmin"}  or  {"role": "admin"}
--    (e.g. via Supabase Auth Users -> Edit User app_metadata, or SQL on auth.users).
-- 3. Strict RLS blocks unauthenticated/anon tampering on unpublished evaluations.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- 0. HARDENED ADMIN ROLE HELPERS (JWT app_metadata ONLY — NEVER user_metadata)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_jwt JSONB;
    v_role TEXT;
BEGIN
    v_jwt := auth.jwt();
    IF v_jwt IS NULL THEN
        RETURN NULL;
    END IF;

    IF COALESCE(v_jwt ->> 'role', '') = 'service_role' THEN
        RETURN 'superadmin';
    END IF;

    v_role := lower(trim(COALESCE(v_jwt -> 'app_metadata' ->> 'role', '')));
    IF v_role IN ('superadmin', 'super_admin', 'master', 'superuser', 'director') THEN
        RETURN 'superadmin';
    END IF;

    IF v_role IN ('admin', 'organizer') THEN
        RETURN 'admin';
    END IF;

    IF COALESCE(v_jwt -> 'app_metadata' -> 'permissions', '[]'::jsonb) ? '*' THEN
        RETURN 'superadmin';
    END IF;

    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT public.admin_role() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT public.admin_role() = 'superadmin';
$$;

-- ------------------------------------------------------------------------------
-- 1. FESTS & CATEGORIES (Top of Hierarchy: Fest -> Category -> Programme)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    edition TEXT NOT NULL DEFAULT '5th Edition',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('upcoming', 'active', 'completed', 'archived')),
    branding JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

INSERT INTO public.fests (slug, name, edition, status)
VALUES ('al-murafaqa-5', 'Al Murafaqa', 'Quinta Edicion • 5th Edition', 'active')
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.scoring_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fest_id UUID NOT NULL REFERENCES public.fests(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'crimson',
    is_general BOOLEAN NOT NULL DEFAULT false,
    display_order INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_fest_category_slug UNIQUE (fest_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_scoring_categories_fest ON public.scoring_categories(fest_id, display_order);

DO $$
DECLARE
    v_fest_id UUID;
BEGIN
    SELECT id INTO v_fest_id FROM public.fests WHERE slug = 'al-murafaqa-5' LIMIT 1;
    IF v_fest_id IS NOT NULL THEN
        INSERT INTO public.scoring_categories (fest_id, name, slug, color, is_general, display_order)
        VALUES
            (v_fest_id, 'Senior', 'senior', 'purple', false, 1),
            (v_fest_id, 'Junior', 'junior', 'indigo', false, 2),
            (v_fest_id, 'Sub-Junior', 'sub-junior', 'emerald', false, 3),
            (v_fest_id, 'General', 'general', 'amber', true, 4)
        ON CONFLICT (fest_id, slug) DO NOTHING;
    END IF;
END $$;

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS fest_id UUID REFERENCES public.fests(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_events_fest_id ON public.events(fest_id);

UPDATE public.events
SET fest_id = (SELECT id FROM public.fests WHERE slug = 'al-murafaqa-5' LIMIT 1)
WHERE fest_id IS NULL;

-- ------------------------------------------------------------------------------
-- 2. PROGRAMME SCORING CONFIGURATIONS & DYNAMIC CRITERIA
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.programme_scoring_config (
    event_id UUID PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
    competition_mode TEXT NOT NULL DEFAULT 'individual' CHECK (competition_mode IN ('individual', 'team')),
    category_type TEXT NOT NULL DEFAULT 'General',
    allow_decimals BOOLEAN NOT NULL DEFAULT true,
    decimal_precision SMALLINT NOT NULL DEFAULT 2 CHECK (decimal_precision BETWEEN 0 AND 2),
    aggregation_method TEXT NOT NULL DEFAULT 'average'
        CHECK (aggregation_method IN ('average', 'weighted_average', 'sum', 'median', 'drop_high_low')),
    tie_breaker_rules JSONB NOT NULL DEFAULT '["highest_total","primary_criterion","secondary_criterion","lowest_penalty","shared_rank"]'::jsonb,
    max_total_marks NUMERIC(8,2) NOT NULL DEFAULT 100.00 CHECK (max_total_marks > 0),
    show_marks_publicly BOOLEAN NOT NULL DEFAULT true,
    approval_required BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.scoring_criteria (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    max_marks NUMERIC(8,2) NOT NULL CHECK (max_marks > 0 AND max_marks <= 1000),
    display_order INT NOT NULL DEFAULT 1,
    is_tie_breaker BOOLEAN NOT NULL DEFAULT false,
    tie_breaker_priority INT NOT NULL DEFAULT 99,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_scoring_criteria_event ON public.scoring_criteria(event_id, display_order);

-- ------------------------------------------------------------------------------
-- 3. JUDGE ASSIGNMENTS (Multiple Judges per Programme + Weightage)
-- ------------------------------------------------------------------------------
ALTER TABLE public.judge_tokens ADD COLUMN IF NOT EXISTS weight NUMERIC(6,2) NOT NULL DEFAULT 1.00;
ALTER TABLE public.judge_tokens ADD COLUMN IF NOT EXISTS role_label TEXT NOT NULL DEFAULT 'Judge';
ALTER TABLE public.judge_tokens ADD COLUMN IF NOT EXISTS instructions TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.judge_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    judge_token_id UUID REFERENCES public.judge_tokens(id) ON DELETE CASCADE,
    judge_name TEXT NOT NULL,
    judge_email TEXT NOT NULL DEFAULT '',
    weight NUMERIC(6,2) NOT NULL DEFAULT 1.00 CHECK (weight > 0 AND weight <= 100),
    display_order INT NOT NULL DEFAULT 1,
    instructions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_event_judge_token UNIQUE (event_id, judge_token_id)
);

CREATE INDEX IF NOT EXISTS idx_judge_assignments_event ON public.judge_assignments(event_id);
CREATE INDEX IF NOT EXISTS idx_judge_assignments_token ON public.judge_assignments(judge_token_id);

-- Backfill existing judge_tokens into judge_assignments
INSERT INTO public.judge_assignments (event_id, judge_token_id, judge_name, judge_email, weight, status)
SELECT
    jt.fest_id,
    jt.id,
    jt.judge_name,
    COALESCE(jt.judge_email, ''),
    COALESCE(jt.weight, 1.00),
    CASE WHEN jt.is_active THEN 'active' ELSE 'suspended' END
FROM public.judge_tokens jt
ON CONFLICT (event_id, judge_token_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 4. NORMALIZED EVALUATIONS, CRITERION MARKS & IMMUTABLE REVISION HISTORY
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fest_id UUID REFERENCES public.fests(id) ON DELETE SET NULL,
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    judge_assignment_id UUID REFERENCES public.judge_assignments(id) ON DELETE SET NULL,
    judge_token_id UUID REFERENCES public.judge_tokens(id) ON DELETE SET NULL,
    judge_name TEXT NOT NULL DEFAULT '',
    subject_type TEXT NOT NULL DEFAULT 'individual' CHECK (subject_type IN ('individual', 'team')),
    registration_id UUID REFERENCES public.registrations(id) ON DELETE CASCADE,
    team_student_id UUID REFERENCES public.team_students(id) ON DELETE SET NULL,
    team_group_id UUID REFERENCES public.team_groups(id) ON DELETE SET NULL,
    subject_key TEXT NOT NULL,
    participant_name TEXT NOT NULL,
    team_or_institution TEXT NOT NULL DEFAULT '',
    chest_number TEXT NOT NULL DEFAULT '',
    entry_status TEXT NOT NULL DEFAULT 'scored' CHECK (entry_status IN ('scored', 'absent', 'dq')),
    workflow_status TEXT NOT NULL DEFAULT 'DRAFT'
        CHECK (workflow_status IN ('DRAFT', 'SUBMITTED', 'REOPENED', 'APPROVED', 'PUBLISHED')),
    raw_total_marks NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    penalty_marks NUMERIC(8,2) NOT NULL DEFAULT 0.00 CHECK (penalty_marks >= 0),
    final_total_marks NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    max_possible_marks NUMERIC(10,2) NOT NULL DEFAULT 100.00 CHECK (max_possible_marks > 0),
    remarks TEXT NOT NULL DEFAULT '',
    penalty_reason TEXT NOT NULL DEFAULT '',
    version INT NOT NULL DEFAULT 1,
    client_submission_id TEXT DEFAULT '',
    draft_saved_at TIMESTAMPTZ,
    submitted_at TIMESTAMPTZ,
    approved_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    reopen_reason TEXT NOT NULL DEFAULT '',
    reopened_by TEXT NOT NULL DEFAULT '',
    reopened_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_evaluation_judge_subject UNIQUE (event_id, judge_name, subject_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_eval_unique_token_subject
    ON public.evaluations(event_id, judge_token_id, subject_key)
    WHERE judge_token_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_evaluations_fest ON public.evaluations(fest_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_event ON public.evaluations(event_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_assignment ON public.evaluations(judge_assignment_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_token ON public.evaluations(judge_token_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_registration ON public.evaluations(registration_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_student ON public.evaluations(team_student_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_team_group ON public.evaluations(team_group_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_status ON public.evaluations(event_id, workflow_status);

CREATE TABLE IF NOT EXISTS public.evaluation_marks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evaluation_id UUID NOT NULL REFERENCES public.evaluations(id) ON DELETE CASCADE,
    criterion_id UUID REFERENCES public.scoring_criteria(id) ON DELETE SET NULL,
    criterion_title TEXT NOT NULL,
    criterion_order INT NOT NULL DEFAULT 1,
    max_marks NUMERIC(8,2) NOT NULL CHECK (max_marks > 0),
    marks_awarded NUMERIC(8,2) NOT NULL CHECK (marks_awarded >= 0 AND marks_awarded <= max_marks),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_eval_criterion_key UNIQUE (evaluation_id, criterion_title)
);

CREATE INDEX IF NOT EXISTS idx_evaluation_marks_eval ON public.evaluation_marks(evaluation_id);
CREATE INDEX IF NOT EXISTS idx_evaluation_marks_criterion ON public.evaluation_marks(criterion_id);

CREATE TABLE IF NOT EXISTS public.evaluation_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evaluation_id UUID NOT NULL REFERENCES public.evaluations(id) ON DELETE CASCADE,
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    actor_role TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_id TEXT NOT NULL DEFAULT '',
    previous_status TEXT,
    new_status TEXT NOT NULL,
    previous_total NUMERIC(10,2),
    new_total NUMERIC(10,2),
    previous_marks JSONB NOT NULL DEFAULT '[]'::jsonb,
    new_marks JSONB NOT NULL DEFAULT '[]'::jsonb,
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_eval_history_eval ON public.evaluation_history(evaluation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_eval_history_event ON public.evaluation_history(event_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 5. RESULT APPROVALS, CALCULATIONS, PUBLISHED RESULTS & STRUCTURED AUDIT LOGS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.result_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL UNIQUE REFERENCES public.events(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED')),
    submitted_by TEXT NOT NULL DEFAULT '',
    submitted_at TIMESTAMPTZ,
    approved_by TEXT NOT NULL DEFAULT '',
    approved_at TIMESTAMPTZ,
    approval_notes TEXT NOT NULL DEFAULT '',
    published_by TEXT NOT NULL DEFAULT '',
    published_at TIMESTAMPTZ,
    reopened_by TEXT NOT NULL DEFAULT '',
    reopened_at TIMESTAMPTZ,
    reopen_reason TEXT NOT NULL DEFAULT '',
    is_locked BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.result_calculations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    subject_key TEXT NOT NULL,
    subject_type TEXT NOT NULL DEFAULT 'individual' CHECK (subject_type IN ('individual', 'team')),
    participant_name TEXT NOT NULL,
    team_or_institution TEXT NOT NULL DEFAULT '',
    chest_number TEXT NOT NULL DEFAULT '',
    entry_status TEXT NOT NULL DEFAULT 'scored' CHECK (entry_status IN ('scored', 'absent', 'dq')),
    judge_count INT NOT NULL DEFAULT 0,
    total_weighted_marks NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    average_marks NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    max_possible_marks NUMERIC(10,2) NOT NULL DEFAULT 100.00,
    percentage NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    rank INT,
    position INT,
    is_tied BOOLEAN NOT NULL DEFAULT false,
    tie_breaker_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
    winning_margin NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    total_participants INT NOT NULL DEFAULT 0,
    judge_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
    calculated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_calc_event_subject UNIQUE (event_id, subject_key)
);

CREATE INDEX IF NOT EXISTS idx_result_calc_event ON public.result_calculations(event_id, rank);

CREATE TABLE IF NOT EXISTS public.published_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fest_id UUID REFERENCES public.fests(id) ON DELETE SET NULL,
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'General',
    subject_key TEXT NOT NULL,
    subject_type TEXT NOT NULL DEFAULT 'individual',
    participant_name TEXT NOT NULL,
    team_or_institution TEXT NOT NULL DEFAULT '',
    chest_number TEXT NOT NULL DEFAULT '',
    position INT,
    rank INT,
    final_marks NUMERIC(10,2),
    max_marks NUMERIC(10,2) NOT NULL DEFAULT 100.00,
    percentage NUMERIC(6,2),
    winning_margin NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    show_marks_publicly BOOLEAN NOT NULL DEFAULT true,
    is_published BOOLEAN NOT NULL DEFAULT true,
    approval_id UUID REFERENCES public.result_approvals(id) ON DELETE SET NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT unique_published_event_subject UNIQUE (event_id, subject_key)
);

CREATE INDEX IF NOT EXISTS idx_published_results_fest ON public.published_results(fest_id);
CREATE INDEX IF NOT EXISTS idx_published_results_event ON public.published_results(event_id, rank);
CREATE INDEX IF NOT EXISTS idx_published_results_pub ON public.published_results(is_published, category) WHERE is_published = true;

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_type TEXT NOT NULL DEFAULT '';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_id TEXT NOT NULL DEFAULT '';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- ------------------------------------------------------------------------------
-- 6. IMMUTABILITY & STATE MACHINE TRIGGERS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_mutation_on_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'Audit/history records are immutable and cannot be updated or deleted.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_eval_history_immutable ON public.evaluation_history;
CREATE TRIGGER trg_eval_history_immutable
    BEFORE UPDATE OR DELETE ON public.evaluation_history
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_mutation_on_append_only();

CREATE OR REPLACE FUNCTION public.enforce_evaluation_workflow_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_locked BOOLEAN := false;
    v_is_workflow_transition BOOLEAN := false;
BEGIN
    SELECT COALESCE(is_locked, false) INTO v_locked
    FROM public.result_approvals
    WHERE event_id = OLD.event_id;

    v_is_workflow_transition := (
        (OLD.workflow_status = 'SUBMITTED' AND NEW.workflow_status = 'APPROVED') OR
        (OLD.workflow_status = 'APPROVED' AND NEW.workflow_status = 'PUBLISHED') OR
        (OLD.workflow_status = 'PUBLISHED' AND NEW.workflow_status = 'APPROVED') OR
        (NEW.workflow_status = 'REOPENED' AND trim(COALESCE(NEW.reopen_reason, '')) <> '' AND public.is_admin())
    );

    IF v_locked AND NOT v_is_workflow_transition THEN
        RAISE EXCEPTION 'Programme results are locked. Admin must reopen programme approval first.' USING ERRCODE = '42501';
    END IF;

    IF OLD.workflow_status IN ('APPROVED', 'PUBLISHED') AND NOT v_is_workflow_transition THEN
        RAISE EXCEPTION 'Approved or published evaluations cannot be modified without reopening with a recorded reason.' USING ERRCODE = '42501';
    END IF;

    IF OLD.workflow_status = 'SUBMITTED' AND NEW.workflow_status IN ('DRAFT', 'SUBMITTED') THEN
        RAISE EXCEPTION 'Submitted evaluations cannot be overwritten directly. Admin must reopen the evaluation with a reason.' USING ERRCODE = '42501';
    END IF;

    NEW.version := COALESCE(OLD.version, 1) + 1;
    NEW.updated_at := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_evaluations_workflow_guard ON public.evaluations;
CREATE TRIGGER trg_evaluations_workflow_guard
    BEFORE UPDATE ON public.evaluations
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_evaluation_workflow_guard();

-- ------------------------------------------------------------------------------
-- 7. DETERMINISTIC RANKING, WEIGHTED AGGREGATION & TIE-BREAKING ENGINE
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_recalculate_event_results(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cfg public.programme_scoring_config%ROWTYPE;
    v_tie_rules JSONB;
    v_agg_method TEXT;
    v_max_total NUMERIC(10,2);
    v_rec RECORD;
    v_total_scored INT := 0;
    v_prev_sig TEXT := NULL;
    v_rank INT := 0;
    v_idx INT := 0;
    v_next_avg NUMERIC(10,2);
BEGIN
    SELECT * INTO v_cfg FROM public.programme_scoring_config WHERE event_id = p_event_id;
    v_agg_method := COALESCE(v_cfg.aggregation_method, 'average');
    v_max_total := COALESCE(v_cfg.max_total_marks, 100.00);
    v_tie_rules := COALESCE(
        v_cfg.tie_breaker_rules,
        '["highest_total","primary_criterion","secondary_criterion","lowest_penalty","shared_rank"]'::jsonb
    );

    -- Remove previous calculation snapshot for this event cleanly inside transaction
    DELETE FROM public.result_calculations WHERE event_id = p_event_id;

    WITH active_evals AS (
        SELECT
            e.*,
            COALESCE(ja.weight, jt.weight, 1.00) AS judge_weight,
            COALESCE(
                (
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'title', em.criterion_title,
                            'order', em.criterion_order,
                            'max_marks', em.max_marks,
                            'marks_awarded', em.marks_awarded
                        ) ORDER BY em.criterion_order, em.criterion_title
                    )
                    FROM public.evaluation_marks em
                    WHERE em.evaluation_id = e.id
                ),
                '[]'::jsonb
            ) AS crit_marks,
            (
                SELECT COALESCE(em.marks_awarded, 0)
                FROM public.evaluation_marks em
                LEFT JOIN public.scoring_criteria sc ON sc.id = em.criterion_id
                WHERE em.evaluation_id = e.id
                ORDER BY COALESCE(sc.is_tie_breaker, false) DESC, COALESCE(sc.tie_breaker_priority, em.criterion_order), em.criterion_order
                LIMIT 1
            ) AS crit1_marks,
            (
                SELECT COALESCE(em.marks_awarded, 0)
                FROM public.evaluation_marks em
                LEFT JOIN public.scoring_criteria sc ON sc.id = em.criterion_id
                WHERE em.evaluation_id = e.id
                ORDER BY COALESCE(sc.is_tie_breaker, false) DESC, COALESCE(sc.tie_breaker_priority, em.criterion_order), em.criterion_order
                OFFSET 1 LIMIT 1
            ) AS crit2_marks
        FROM public.evaluations e
        LEFT JOIN public.judge_assignments ja ON ja.id = e.judge_assignment_id
        LEFT JOIN public.judge_tokens jt ON jt.id = e.judge_token_id
        WHERE e.event_id = p_event_id
          AND e.workflow_status IN ('SUBMITTED', 'APPROVED', 'PUBLISHED')
    ),
    grouped AS (
        SELECT
            ae.subject_key,
            MAX(ae.subject_type) AS subject_type,
            MAX(ae.participant_name) AS participant_name,
            MAX(ae.team_or_institution) AS team_or_institution,
            MAX(ae.chest_number) AS chest_number,
            CASE
                WHEN BOOL_OR(ae.entry_status = 'dq') THEN 'dq'
                WHEN BOOL_AND(ae.entry_status = 'absent') THEN 'absent'
                ELSE 'scored'
            END AS agg_status,
            COUNT(*) FILTER (WHERE ae.entry_status = 'scored') AS scored_judge_count,
            COALESCE(MAX(ae.max_possible_marks), v_max_total) AS max_possible,
            COALESCE(SUM(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored'), 0) AS sum_marks,
            COALESCE(AVG(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored'), 0) AS avg_marks,
            COALESCE(
                SUM(ae.final_total_marks * ae.judge_weight) FILTER (WHERE ae.entry_status = 'scored')
                / NULLIF(SUM(ae.judge_weight) FILTER (WHERE ae.entry_status = 'scored'), 0),
                0
            ) AS weighted_avg_marks,
            COALESCE(
                percentile_cont(0.5) WITHIN GROUP (ORDER BY ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored'),
                0
            ) AS median_marks,
            CASE
                WHEN COUNT(*) FILTER (WHERE ae.entry_status = 'scored') >= 3 THEN
                    (SUM(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored')
                     - MIN(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored')
                     - MAX(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored'))
                    / (COUNT(*) FILTER (WHERE ae.entry_status = 'scored') - 2)
                ELSE COALESCE(AVG(ae.final_total_marks) FILTER (WHERE ae.entry_status = 'scored'), 0)
            END AS trimmed_marks,
            COALESCE(AVG(ae.crit1_marks) FILTER (WHERE ae.entry_status = 'scored'), 0) AS avg_crit1,
            COALESCE(AVG(ae.crit2_marks) FILTER (WHERE ae.entry_status = 'scored'), 0) AS avg_crit2,
            COALESCE(SUM(ae.penalty_marks) FILTER (WHERE ae.entry_status = 'scored'), 0) AS sum_penalties,
            jsonb_agg(
                jsonb_build_object(
                    'evaluation_id', ae.id,
                    'judge_name', ae.judge_name,
                    'weight', ae.judge_weight,
                    'entry_status', ae.entry_status,
                    'workflow_status', ae.workflow_status,
                    'raw_total_marks', ae.raw_total_marks,
                    'penalty_marks', ae.penalty_marks,
                    'final_total_marks', ae.final_total_marks,
                    'remarks', ae.remarks,
                    'criteria_marks', ae.crit_marks
                ) ORDER BY ae.judge_name
            ) AS breakdown
        FROM active_evals ae
        GROUP BY ae.subject_key
    ),
    scored_with_metric AS (
        SELECT
            g.*,
            ROUND(
                CASE v_agg_method
                    WHEN 'sum' THEN g.sum_marks
                    WHEN 'weighted_average' THEN g.weighted_avg_marks
                    WHEN 'median' THEN g.median_marks::numeric
                    WHEN 'drop_high_low' THEN g.trimmed_marks
                    ELSE g.avg_marks
                END,
                2
            ) AS computed_score
        FROM grouped g
    )
    INSERT INTO public.result_calculations (
        event_id,
        subject_key,
        subject_type,
        participant_name,
        team_or_institution,
        chest_number,
        entry_status,
        judge_count,
        total_weighted_marks,
        average_marks,
        max_possible_marks,
        percentage,
        rank,
        position,
        is_tied,
        tie_breaker_trace,
        winning_margin,
        total_participants,
        judge_breakdown,
        calculated_at
    )
    SELECT
        p_event_id,
        swm.subject_key,
        swm.subject_type,
        swm.participant_name,
        swm.team_or_institution,
        swm.chest_number,
        swm.agg_status,
        swm.scored_judge_count,
        ROUND(swm.sum_marks, 2),
        CASE WHEN swm.agg_status = 'scored' THEN swm.computed_score ELSE 0.00 END,
        CASE WHEN v_agg_method = 'sum' AND swm.scored_judge_count > 0 THEN swm.max_possible * swm.scored_judge_count ELSE swm.max_possible END,
        CASE
            WHEN swm.agg_status = 'scored' AND swm.max_possible > 0 THEN
                ROUND(
                    LEAST(
                        100.00,
                        (swm.computed_score / NULLIF(CASE WHEN v_agg_method = 'sum' AND swm.scored_judge_count > 0 THEN swm.max_possible * swm.scored_judge_count ELSE swm.max_possible END, 0)) * 100.00
                    ),
                    2
                )
            ELSE 0.00
        END,
        NULL,
        NULL,
        false,
        jsonb_build_object(
            'aggregation_method', v_agg_method,
            'tie_breaker_rules', v_tie_rules,
            'avg_primary_criterion', ROUND(swm.avg_crit1, 2),
            'avg_secondary_criterion', ROUND(swm.avg_crit2, 2),
            'total_penalties', ROUND(swm.sum_penalties, 2)
        ),
        0.00,
        (SELECT COUNT(*) FROM scored_with_metric WHERE agg_status = 'scored' AND scored_judge_count > 0),
        swm.breakdown,
        timezone('utc'::text, now())
    FROM scored_with_metric swm;

    SELECT COUNT(*) INTO v_total_scored
    FROM public.result_calculations
    WHERE event_id = p_event_id AND entry_status = 'scored' AND judge_count > 0;

    -- Ordered ranking & configurable tie-breaker pass (honor configured rule priority order)
    FOR v_rec IN
        WITH base AS (
            SELECT
                rc.id,
                rc.average_marks,
                COALESCE((rc.tie_breaker_trace ->> 'avg_primary_criterion')::numeric, 0) AS c1,
                COALESCE((rc.tie_breaker_trace ->> 'avg_secondary_criterion')::numeric, 0) AS c2,
                COALESCE((rc.tie_breaker_trace ->> 'total_penalties')::numeric, 0) AS pen,
                rc.participant_name
            FROM public.result_calculations rc
            WHERE rc.event_id = p_event_id
              AND rc.entry_status = 'scored'
              AND rc.judge_count > 0
        )
        SELECT
            b.*,
            CASE COALESCE(v_tie_rules ->> 0, 'highest_total')
                WHEN 'highest_total' THEN b.average_marks
                WHEN 'primary_criterion' THEN b.c1
                WHEN 'secondary_criterion' THEN b.c2
                WHEN 'lowest_penalty' THEN -b.pen
                ELSE b.average_marks
            END AS k0,
            CASE COALESCE(v_tie_rules ->> 1, 'primary_criterion')
                WHEN 'highest_total' THEN b.average_marks
                WHEN 'primary_criterion' THEN b.c1
                WHEN 'secondary_criterion' THEN b.c2
                WHEN 'lowest_penalty' THEN -b.pen
                ELSE 0
            END AS k1,
            CASE COALESCE(v_tie_rules ->> 2, 'secondary_criterion')
                WHEN 'highest_total' THEN b.average_marks
                WHEN 'primary_criterion' THEN b.c1
                WHEN 'secondary_criterion' THEN b.c2
                WHEN 'lowest_penalty' THEN -b.pen
                ELSE 0
            END AS k2,
            CASE COALESCE(v_tie_rules ->> 3, 'lowest_penalty')
                WHEN 'highest_total' THEN b.average_marks
                WHEN 'primary_criterion' THEN b.c1
                WHEN 'secondary_criterion' THEN b.c2
                WHEN 'lowest_penalty' THEN -b.pen
                ELSE 0
            END AS k3
        FROM base b
        ORDER BY k0 DESC, k1 DESC, k2 DESC, k3 DESC, b.participant_name ASC
    LOOP
        v_idx := v_idx + 1;
        DECLARE
            v_sig TEXT := format('%s|%s|%s|%s', v_rec.k0, v_rec.k1, v_rec.k2, v_rec.k3);
        BEGIN
            IF v_prev_sig IS NULL OR v_sig <> v_prev_sig THEN
                v_rank := v_idx;
                v_prev_sig := v_sig;
            END IF;

            SELECT rc2.average_marks INTO v_next_avg
            FROM public.result_calculations rc2
            WHERE rc2.event_id = p_event_id
              AND rc2.entry_status = 'scored'
              AND rc2.judge_count > 0
              AND rc2.average_marks < v_rec.average_marks
            ORDER BY rc2.average_marks DESC
            LIMIT 1;

            UPDATE public.result_calculations
            SET rank = v_rank,
                position = v_rank,
                winning_margin = CASE WHEN v_next_avg IS NOT NULL THEN ROUND(v_rec.average_marks - v_next_avg, 2) ELSE 0.00 END
            WHERE id = v_rec.id;
        END;
    END LOOP;

    -- Mark exact shared-rank ties cleanly
    UPDATE public.result_calculations rc
    SET is_tied = (
        SELECT COUNT(*) > 1
        FROM public.result_calculations rc2
        WHERE rc2.event_id = rc.event_id
          AND rc2.rank = rc.rank
          AND rc.rank IS NOT NULL
    )
    WHERE rc.event_id = p_event_id AND rc.rank IS NOT NULL;

    RETURN jsonb_build_object(
        'event_id', p_event_id,
        'total_scored', v_total_scored,
        'recalculated_at', timezone('utc'::text, now())
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 8. SECURE SERVER-SIDE JUDGE WORKSPACE & ATOMIC EVALUATION RPCS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_judge_load_workspace(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_clean_token TEXT;
    v_tok public.judge_tokens%ROWTYPE;
    v_assign public.judge_assignments%ROWTYPE;
    v_event public.events%ROWTYPE;
    v_cfg public.programme_scoring_config%ROWTYPE;
    v_approval public.result_approvals%ROWTYPE;
    v_criteria JSONB;
    v_competitors JSONB;
    v_evals JSONB;
BEGIN
    v_clean_token := upper(regexp_replace(trim(COALESCE(p_token, '')), '\s+', '-', 'g'));
    IF v_clean_token = '' THEN
        RAISE EXCEPTION 'Access token is required.' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_tok
    FROM public.judge_tokens
    WHERE upper(trim(token)) = v_clean_token
    LIMIT 1;

    IF NOT FOUND OR v_tok.is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'This token is invalid or has been revoked by the admin.' USING ERRCODE = '42501';
    END IF;

    IF v_tok.expires_at IS NOT NULL AND v_tok.expires_at <= timezone('utc'::text, now()) THEN
        RAISE EXCEPTION 'This access token has expired.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_event FROM public.events WHERE id = v_tok.fest_id LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Assigned programme no longer exists.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.judge_assignments (event_id, judge_token_id, judge_name, judge_email, weight, status)
    VALUES (v_tok.fest_id, v_tok.id, v_tok.judge_name, COALESCE(v_tok.judge_email, ''), COALESCE(v_tok.weight, 1.00), 'active')
    ON CONFLICT (event_id, judge_token_id) DO UPDATE SET
        judge_name = EXCLUDED.judge_name,
        status = 'active',
        updated_at = timezone('utc'::text, now())
    RETURNING * INTO v_assign;

    UPDATE public.judge_tokens
    SET last_activity_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_tok.id;

    SELECT * INTO v_cfg FROM public.programme_scoring_config WHERE event_id = v_tok.fest_id;
    SELECT * INTO v_approval FROM public.result_approvals WHERE event_id = v_tok.fest_id;

    SELECT COALESCE(
        jsonb_agg(to_jsonb(sc) ORDER BY sc.display_order ASC, sc.created_at ASC),
        '[]'::jsonb
    )
    INTO v_criteria
    FROM public.scoring_criteria sc
    WHERE sc.event_id = v_tok.fest_id AND sc.is_active = true;

    -- Build deduplicated authorized contender list for ONLY this event (Registrations + Squads + Assigned Students)
    WITH all_cands AS (
        SELECT
            ('reg:' || r.id::text) AS subject_key,
            CASE WHEN COALESCE(trim(r.team_name), '') <> '' OR v_cfg.competition_mode = 'team' THEN 'team' ELSE 'individual' END AS subject_type,
            r.id AS registration_id,
            NULL::uuid AS team_student_id,
            NULL::uuid AS team_group_id,
            COALESCE(NULLIF(trim(r.team_name), ''), trim(r.leader_name)) AS participant_name,
            COALESCE(trim(r.college_name), '') AS team_or_institution,
            COALESCE(trim(r.ticket_code), '') AS chest_number
        FROM public.registrations r
        WHERE r.event_id = v_tok.fest_id
          AND COALESCE(r.is_restricted, false) = false
        UNION ALL
        SELECT
            ('grp:' || tg.id::text) AS subject_key,
            'team' AS subject_type,
            NULL::uuid AS registration_id,
            NULL::uuid AS team_student_id,
            tg.id AS team_group_id,
            trim(tg.team_name) AS participant_name,
            COALESCE(trim(tl.institution_name), trim(tl.team_name), '') AS team_or_institution,
            'TEAM' AS chest_number
        FROM public.team_groups tg
        LEFT JOIN public.team_leaders tl ON tl.id = tg.team_leader_id
        WHERE tg.event_id = v_tok.fest_id
          AND trim(COALESCE(tg.team_name, '')) <> ''
        UNION ALL
        SELECT
            ('stu:' || ts.id::text) AS subject_key,
            CASE WHEN v_cfg.competition_mode = 'team' THEN 'team' ELSE 'individual' END AS subject_type,
            ta.registration_id AS registration_id,
            ts.id AS team_student_id,
            NULL::uuid AS team_group_id,
            trim(ts.student_name) AS participant_name,
            COALESCE(trim(tl.institution_name), trim(tl.team_name), '') AS team_or_institution,
            COALESCE(NULLIF(trim(ts.chest_number), ''), trim(ts.student_code), '') AS chest_number
        FROM public.team_assignments ta
        CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(ta.student_ids, '[]'::jsonb)) AS sid(val)
        JOIN public.team_students ts ON ts.id::text = sid.val
        LEFT JOIN public.team_leaders tl ON tl.id = ta.team_leader_id
        WHERE ta.event_id = v_tok.fest_id
          AND trim(COALESCE(ts.student_name, '')) <> ''
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(ac)), '[]'::jsonb)
    INTO v_competitors
    FROM all_cands ac;

    -- Load ONLY this judge's own evaluations and their individual criterion marks
    SELECT COALESCE(
        jsonb_agg(
            to_jsonb(ev) || jsonb_build_object(
                'marks',
                COALESCE(
                    (
                        SELECT jsonb_agg(to_jsonb(em) ORDER BY em.criterion_order ASC)
                        FROM public.evaluation_marks em
                        WHERE em.evaluation_id = ev.id
                    ),
                    '[]'::jsonb
                )
            )
            ORDER BY ev.updated_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_evals
    FROM public.evaluations ev
    WHERE ev.event_id = v_tok.fest_id
      AND ev.judge_token_id = v_tok.id;

    RETURN jsonb_build_object(
        'tokenRecord', to_jsonb(v_tok),
        'assignment', to_jsonb(v_assign),
        'programme', to_jsonb(v_event),
        'config', CASE WHEN v_cfg.event_id IS NOT NULL THEN to_jsonb(v_cfg) ELSE NULL END,
        'approval', CASE WHEN v_approval.id IS NOT NULL THEN to_jsonb(v_approval) ELSE NULL END,
        'criteria', v_criteria,
        'competitors', v_competitors,
        'evaluations', v_evals
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_judge_upsert_evaluation(
    p_token TEXT,
    p_event_id UUID,
    p_subject_key TEXT,
    p_subject_type TEXT DEFAULT 'individual',
    p_participant_name TEXT DEFAULT '',
    p_team_or_institution TEXT DEFAULT '',
    p_chest_number TEXT DEFAULT '',
    p_entry_status TEXT DEFAULT 'scored',
    p_marks JSONB DEFAULT '[]'::jsonb,
    p_penalty_marks NUMERIC DEFAULT 0,
    p_penalty_reason TEXT DEFAULT '',
    p_remarks TEXT DEFAULT '',
    p_action TEXT DEFAULT 'draft', -- 'draft' | 'submit'
    p_expected_version INT DEFAULT NULL,
    p_client_submission_id TEXT DEFAULT '',
    p_registration_id UUID DEFAULT NULL,
    p_team_student_id UUID DEFAULT NULL,
    p_team_group_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_clean_token TEXT;
    v_tok public.judge_tokens%ROWTYPE;
    v_assign public.judge_assignments%ROWTYPE;
    v_cfg public.programme_scoring_config%ROWTYPE;
    v_approval public.result_approvals%ROWTYPE;
    v_existing public.evaluations%ROWTYPE;
    v_has_existing BOOLEAN := false;
    v_prev_marks JSONB := '[]'::jsonb;
    v_new_marks JSONB := '[]'::jsonb;
    v_action TEXT := lower(trim(COALESCE(p_action, 'draft')));
    v_entry_status TEXT := lower(trim(COALESCE(p_entry_status, 'scored')));
    v_subject_key TEXT := trim(COALESCE(p_subject_key, ''));
    v_raw_total NUMERIC(10,2) := 0.00;
    v_penalty NUMERIC(8,2) := GREATEST(0, ROUND(COALESCE(p_penalty_marks, 0), 2));
    v_final_total NUMERIC(10,2) := 0.00;
    v_max_possible NUMERIC(10,2) := 0.00;
    v_allow_decimals BOOLEAN := true;
    v_next_status TEXT;
    v_crit public.scoring_criteria%ROWTYPE;
    v_mark_item JSONB;
    v_awarded NUMERIC(8,2);
    v_eval_id UUID;
    v_saved public.evaluations%ROWTYPE;
    v_fest_id UUID;
BEGIN
    IF v_action NOT IN ('draft', 'submit') THEN
        RAISE EXCEPTION 'Invalid evaluation action. Use draft or submit.' USING ERRCODE = '22023';
    END IF;
    IF v_entry_status NOT IN ('scored', 'absent', 'dq') THEN
        RAISE EXCEPTION 'Invalid entry status.' USING ERRCODE = '22023';
    END IF;
    IF v_subject_key = '' OR trim(COALESCE(p_participant_name, '')) = '' THEN
        RAISE EXCEPTION 'Competitor subject_key and participant_name are required.' USING ERRCODE = '22023';
    END IF;

    v_clean_token := upper(regexp_replace(trim(COALESCE(p_token, '')), '\s+', '-', 'g'));
    SELECT * INTO v_tok
    FROM public.judge_tokens
    WHERE upper(trim(token)) = v_clean_token
    LIMIT 1;

    IF NOT FOUND OR v_tok.is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'Unauthorized: invalid or revoked judge token.' USING ERRCODE = '42501';
    END IF;
    IF v_tok.expires_at IS NOT NULL AND v_tok.expires_at <= timezone('utc'::text, now()) THEN
        RAISE EXCEPTION 'Unauthorized: judge access token has expired.' USING ERRCODE = '42501';
    END IF;
    IF v_tok.fest_id IS DISTINCT FROM p_event_id THEN
        RAISE EXCEPTION 'Unauthorized scope: judge token is not assigned to this programme.' USING ERRCODE = '42501';
    END IF;

    SELECT fest_id INTO v_fest_id FROM public.events WHERE id = p_event_id;
    SELECT * INTO v_assign FROM public.judge_assignments WHERE event_id = p_event_id AND judge_token_id = v_tok.id LIMIT 1;
    SELECT * INTO v_cfg FROM public.programme_scoring_config WHERE event_id = p_event_id;
    SELECT * INTO v_approval FROM public.result_approvals WHERE event_id = p_event_id;

    IF v_approval.id IS NOT NULL AND (v_approval.is_locked OR v_approval.status IN ('APPROVED', 'PUBLISHED')) THEN
        RAISE EXCEPTION 'Results for this programme are approved/locked and cannot be edited.' USING ERRCODE = '42501';
    END IF;

    v_allow_decimals := COALESCE(v_cfg.allow_decimals, true);

    -- Lock any existing row for atomic concurrency safety
    SELECT * INTO v_existing
    FROM public.evaluations
    WHERE event_id = p_event_id
      AND judge_token_id = v_tok.id
      AND subject_key = v_subject_key
    FOR UPDATE;
    v_has_existing := FOUND;

    IF v_has_existing THEN
        -- Idempotent duplicate submit guard
        IF COALESCE(p_client_submission_id, '') <> '' AND v_existing.client_submission_id = p_client_submission_id AND v_existing.workflow_status = 'SUBMITTED' THEN
            SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.criterion_order), '[]'::jsonb)
            INTO v_prev_marks
            FROM public.evaluation_marks em
            WHERE em.evaluation_id = v_existing.id;
            RETURN to_jsonb(v_existing) || jsonb_build_object('marks', v_prev_marks, 'idempotentDuplicate', true);
        END IF;

        IF v_existing.workflow_status IN ('SUBMITTED', 'APPROVED', 'PUBLISHED') THEN
            RAISE EXCEPTION 'Evaluation already submitted and locked. Ask an administrator to reopen it for corrections.' USING ERRCODE = '42501';
        END IF;

        IF p_expected_version IS NOT NULL AND v_existing.version IS DISTINCT FROM p_expected_version THEN
            RAISE EXCEPTION 'Evaluation was modified elsewhere (version mismatch). Refresh before saving.' USING ERRCODE = '40001';
        END IF;

        SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.criterion_order), '[]'::jsonb)
        INTO v_prev_marks
        FROM public.evaluation_marks em
        WHERE em.evaluation_id = v_existing.id;
    END IF;

    -- Validate marks strictly against server criteria configuration
    IF jsonb_typeof(COALESCE(p_marks, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION 'Invalid criterion marks payload.' USING ERRCODE = '22023';
    END IF;

    IF v_entry_status = 'scored' THEN
        FOR v_mark_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_marks, '[]'::jsonb))
        LOOP
            v_awarded := COALESCE((v_mark_item ->> 'marks_awarded')::numeric, 0);
            IF v_mark_item ? 'criterion_id' AND NULLIF(v_mark_item ->> 'criterion_id', '') IS NOT NULL THEN
                SELECT * INTO v_crit
                FROM public.scoring_criteria
                WHERE id = (v_mark_item ->> 'criterion_id')::uuid
                  AND event_id = p_event_id
                  AND is_active = true;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Criterion % does not belong to this programme.', v_mark_item ->> 'criterion_id' USING ERRCODE = '22023';
                END IF;
            ELSE
                v_crit.id := NULL;
                v_crit.title := COALESCE(NULLIF(trim(v_mark_item ->> 'criterion_title'), ''), 'Direct Score');
                v_crit.max_marks := COALESCE(NULLIF((v_mark_item ->> 'max_marks')::numeric, 0), v_cfg.max_total_marks, 100.00);
                v_crit.display_order := COALESCE((v_mark_item ->> 'criterion_order')::int, 1);
            END IF;

            IF v_awarded < 0 OR v_awarded > v_crit.max_marks THEN
                RAISE EXCEPTION 'Invalid mark (%) for "%" (allowed: 0 to %).', v_awarded, v_crit.title, v_crit.max_marks USING ERRCODE = '22023';
            END IF;
            IF NOT v_allow_decimals AND floor(v_awarded) <> v_awarded THEN
                RAISE EXCEPTION 'Decimal marks are disabled for this programme (criterion "%").', v_crit.title USING ERRCODE = '22023';
            END IF;

            v_awarded := ROUND(v_awarded, 2);
            v_raw_total := v_raw_total + v_awarded;
            v_max_possible := v_max_possible + v_crit.max_marks;
        END LOOP;

        IF v_max_possible <= 0 THEN
            v_max_possible := COALESCE(v_cfg.max_total_marks, 100.00);
        END IF;
        v_final_total := GREATEST(0.00, ROUND(v_raw_total - v_penalty, 2));
    ELSE
        v_raw_total := 0.00;
        v_penalty := 0.00;
        v_final_total := 0.00;
        SELECT COALESCE(NULLIF(SUM(max_marks), 0), COALESCE(v_cfg.max_total_marks, 100.00))
        INTO v_max_possible
        FROM public.scoring_criteria
        WHERE event_id = p_event_id AND is_active = true;
    END IF;

    v_next_status := CASE WHEN v_action = 'submit' THEN 'SUBMITTED' ELSE 'DRAFT' END;

    IF v_has_existing THEN
        UPDATE public.evaluations SET
            workflow_status = v_next_status,
            entry_status = v_entry_status,
            raw_total_marks = v_raw_total,
            penalty_marks = v_penalty,
            final_total_marks = v_final_total,
            max_possible_marks = v_max_possible,
            remarks = trim(COALESCE(p_remarks, '')),
            penalty_reason = trim(COALESCE(p_penalty_reason, '')),
            client_submission_id = COALESCE(NULLIF(trim(p_client_submission_id), ''), client_submission_id),
            draft_saved_at = CASE WHEN v_next_status = 'DRAFT' THEN timezone('utc'::text, now()) ELSE draft_saved_at END,
            submitted_at = CASE WHEN v_next_status = 'SUBMITTED' THEN timezone('utc'::text, now()) ELSE submitted_at END
        WHERE id = v_existing.id
        RETURNING * INTO v_saved;
        v_eval_id := v_saved.id;
    ELSE
        INSERT INTO public.evaluations (
            fest_id, event_id, judge_assignment_id, judge_token_id, judge_name,
            subject_type, registration_id, team_student_id, team_group_id,
            subject_key, participant_name, team_or_institution, chest_number,
            entry_status, workflow_status,
            raw_total_marks, penalty_marks, final_total_marks, max_possible_marks,
            remarks, penalty_reason, client_submission_id,
            draft_saved_at, submitted_at
        ) VALUES (
            v_fest_id, p_event_id, v_assign.id, v_tok.id, v_tok.judge_name,
            CASE WHEN p_subject_type = 'team' THEN 'team' ELSE 'individual' END,
            p_registration_id, p_team_student_id, p_team_group_id,
            v_subject_key, trim(p_participant_name), trim(COALESCE(p_team_or_institution, '')), trim(COALESCE(p_chest_number, '')),
            v_entry_status, v_next_status,
            v_raw_total, v_penalty, v_final_total, v_max_possible,
            trim(COALESCE(p_remarks, '')), trim(COALESCE(p_penalty_reason, '')), trim(COALESCE(p_client_submission_id, '')),
            CASE WHEN v_next_status = 'DRAFT' THEN timezone('utc'::text, now()) ELSE NULL END,
            CASE WHEN v_next_status = 'SUBMITTED' THEN timezone('utc'::text, now()) ELSE NULL END
        )
        RETURNING * INTO v_saved;
        v_eval_id := v_saved.id;
    END IF;

    -- Replace criterion marks cleanly inside this single transaction
    DELETE FROM public.evaluation_marks WHERE evaluation_id = v_eval_id;
    IF v_entry_status = 'scored' THEN
        FOR v_mark_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_marks, '[]'::jsonb))
        LOOP
            v_awarded := ROUND(COALESCE((v_mark_item ->> 'marks_awarded')::numeric, 0), 2);
            IF v_mark_item ? 'criterion_id' AND NULLIF(v_mark_item ->> 'criterion_id', '') IS NOT NULL THEN
                SELECT * INTO v_crit FROM public.scoring_criteria WHERE id = (v_mark_item ->> 'criterion_id')::uuid;
            ELSE
                v_crit.id := NULL;
                v_crit.title := COALESCE(NULLIF(trim(v_mark_item ->> 'criterion_title'), ''), 'Direct Score');
                v_crit.max_marks := COALESCE(NULLIF((v_mark_item ->> 'max_marks')::numeric, 0), v_cfg.max_total_marks, 100.00);
                v_crit.display_order := COALESCE((v_mark_item ->> 'criterion_order')::int, 1);
            END IF;

            INSERT INTO public.evaluation_marks (
                evaluation_id, criterion_id, criterion_title, criterion_order, max_marks, marks_awarded
            ) VALUES (
                v_eval_id, v_crit.id, v_crit.title, v_crit.display_order, v_crit.max_marks, v_awarded
            )
            ON CONFLICT (evaluation_id, criterion_title) DO UPDATE SET
                marks_awarded = EXCLUDED.marks_awarded,
                max_marks = EXCLUDED.max_marks,
                criterion_order = EXCLUDED.criterion_order,
                updated_at = timezone('utc'::text, now());
        END LOOP;
    END IF;

    SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.criterion_order), '[]'::jsonb)
    INTO v_new_marks
    FROM public.evaluation_marks em
    WHERE em.evaluation_id = v_eval_id;

    -- Append immutable audit history row
    INSERT INTO public.evaluation_history (
        evaluation_id, event_id, actor_role, actor_name, actor_id,
        previous_status, new_status, previous_total, new_total,
        previous_marks, new_marks, reason
    ) VALUES (
        v_eval_id, p_event_id, 'judge', v_tok.judge_name, v_tok.id::text,
        CASE WHEN v_has_existing THEN v_existing.workflow_status ELSE NULL END,
        v_next_status,
        CASE WHEN v_has_existing THEN v_existing.final_total_marks ELSE NULL END,
        v_final_total,
        v_prev_marks,
        v_new_marks,
        CASE WHEN v_next_status = 'SUBMITTED' THEN 'Judge submitted final evaluation' ELSE 'Judge saved evaluation draft' END
    );

    INSERT INTO public.audit_logs (role, action, details, entity_type, entity_id, actor_name, metadata)
    VALUES (
        'Judge',
        CASE WHEN v_next_status = 'SUBMITTED' THEN 'EVALUATION_SUBMITTED' ELSE 'EVALUATION_DRAFT_SAVED' END,
        format('%s saved (%s) marks %.2f/%.2f for %s', v_tok.judge_name, v_next_status, v_final_total, v_max_possible, trim(p_participant_name)),
        'evaluation',
        v_eval_id::text,
        v_tok.judge_name,
        jsonb_build_object('event_id', p_event_id, 'subject_key', v_subject_key, 'status', v_next_status)
    );

    UPDATE public.judge_tokens
    SET last_activity_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_tok.id;

    IF v_next_status = 'SUBMITTED' THEN
        INSERT INTO public.result_approvals (event_id, status, submitted_by, submitted_at)
        VALUES (p_event_id, 'SUBMITTED', v_tok.judge_name, timezone('utc'::text, now()))
        ON CONFLICT (event_id) DO UPDATE SET
            status = CASE WHEN public.result_approvals.status = 'DRAFT' THEN 'SUBMITTED' ELSE public.result_approvals.status END,
            submitted_at = COALESCE(public.result_approvals.submitted_at, timezone('utc'::text, now())),
            updated_at = timezone('utc'::text, now());
        PERFORM public.rpc_recalculate_event_results(p_event_id);
    END IF;

    RETURN to_jsonb(v_saved) || jsonb_build_object('marks', v_new_marks);
END;
$$;

-- ------------------------------------------------------------------------------
-- 9. ADMIN WORKFLOW TRANSITION RPCs (REOPEN / APPROVE / PUBLISH)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_reopen_evaluation(
    p_evaluation_id UUID,
    p_reason TEXT
)
RETURNS public.evaluations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ev public.evaluations%ROWTYPE;
    v_updated public.evaluations%ROWTYPE;
    v_actor TEXT;
    v_marks JSONB;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Unauthorized: Admin privileges required.' USING ERRCODE = '42501';
    END IF;
    IF trim(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'A reopen reason must be recorded.' USING ERRCODE = '22023';
    END IF;

    v_actor := COALESCE((auth.jwt() ->> 'email'), 'Administrator');

    SELECT * INTO v_ev FROM public.evaluations WHERE id = p_evaluation_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Evaluation not found.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.result_approvals
    SET is_locked = false,
        status = 'SUBMITTED',
        reopened_by = v_actor,
        reopened_at = timezone('utc'::text, now()),
        reopen_reason = trim(p_reason),
        updated_at = timezone('utc'::text, now())
    WHERE event_id = v_ev.event_id;

    UPDATE public.evaluations
    SET workflow_status = 'REOPENED',
        reopen_reason = trim(p_reason),
        reopened_by = v_actor,
        reopened_at = timezone('utc'::text, now())
    WHERE id = v_ev.id
    RETURNING * INTO v_updated;

    SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.criterion_order), '[]'::jsonb)
    INTO v_marks FROM public.evaluation_marks em WHERE em.evaluation_id = v_ev.id;

    INSERT INTO public.evaluation_history (
        evaluation_id, event_id, actor_role, actor_name,
        previous_status, new_status, previous_total, new_total,
        previous_marks, new_marks, reason
    ) VALUES (
        v_ev.id, v_ev.event_id, COALESCE(public.admin_role(), 'admin'), v_actor,
        v_ev.workflow_status, 'REOPENED', v_ev.final_total_marks, v_updated.final_total_marks,
        v_marks, v_marks, trim(p_reason)
    );

    INSERT INTO public.audit_logs (role, action, details, entity_type, entity_id, actor_name)
    VALUES ('Admin', 'EVALUATION_REOPENED', format('Reopened %s evaluation for %s: %s', v_ev.judge_name, v_ev.participant_name, trim(p_reason)), 'evaluation', v_ev.id::text, v_actor);

    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_approve_and_publish(
    p_event_id UUID,
    p_action TEXT, -- 'approve' | 'publish' | 'unpublish'
    p_notes TEXT DEFAULT '',
    p_show_marks BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_action TEXT := lower(trim(COALESCE(p_action, 'approve')));
    v_actor TEXT := COALESCE((auth.jwt() ->> 'email'), 'Administrator');
    v_evt public.events%ROWTYPE;
    v_approval public.result_approvals%ROWTYPE;
    v_count INT := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Unauthorized: Admin privileges required to approve or publish results.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_evt FROM public.events WHERE id = p_event_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Programme not found.' USING ERRCODE = 'P0001';
    END IF;

    IF v_action = 'approve' THEN
        PERFORM public.rpc_recalculate_event_results(p_event_id);

        SELECT COUNT(*) INTO v_count
        FROM public.evaluations
        WHERE event_id = p_event_id AND workflow_status IN ('SUBMITTED', 'APPROVED', 'PUBLISHED');
        IF v_count = 0 THEN
            RAISE EXCEPTION 'Cannot approve: no submitted evaluations exist for this programme.' USING ERRCODE = '22023';
        END IF;

        UPDATE public.evaluations
        SET workflow_status = 'APPROVED',
            approved_at = timezone('utc'::text, now())
        WHERE event_id = p_event_id AND workflow_status = 'SUBMITTED';

        INSERT INTO public.evaluation_history (
            evaluation_id, event_id, actor_role, actor_name,
            previous_status, new_status, previous_total, new_total, reason
        )
        SELECT id, event_id, COALESCE(public.admin_role(), 'admin'), v_actor,
               'SUBMITTED', 'APPROVED', final_total_marks, final_total_marks,
               COALESCE(NULLIF(trim(p_notes), ''), 'Approved & locked by administrator')
        FROM public.evaluations
        WHERE event_id = p_event_id AND workflow_status = 'APPROVED';

        INSERT INTO public.result_approvals (
            event_id, status, approved_by, approved_at, approval_notes, is_locked, updated_at
        ) VALUES (
            p_event_id, 'APPROVED', v_actor, timezone('utc'::text, now()), trim(COALESCE(p_notes, '')), true, timezone('utc'::text, now())
        )
        ON CONFLICT (event_id) DO UPDATE SET
            status = 'APPROVED',
            approved_by = EXCLUDED.approved_by,
            approved_at = EXCLUDED.approved_at,
            approval_notes = EXCLUDED.approval_notes,
            is_locked = true,
            updated_at = timezone('utc'::text, now())
        RETURNING * INTO v_approval;

        INSERT INTO public.audit_logs (role, action, details, entity_type, entity_id, actor_name)
        VALUES ('Admin', 'RESULTS_APPROVED', format('Approved & locked results for %s (%s evaluations)', v_evt.title, v_count), 'event', p_event_id::text, v_actor);

    ELSIF v_action = 'publish' THEN
        SELECT * INTO v_approval FROM public.result_approvals WHERE event_id = p_event_id;
        IF NOT FOUND OR v_approval.status NOT IN ('APPROVED', 'PUBLISHED') THEN
            RAISE EXCEPTION 'Results must be APPROVED before publication.' USING ERRCODE = '42501';
        END IF;

        PERFORM public.rpc_recalculate_event_results(p_event_id);

        UPDATE public.evaluations
        SET workflow_status = 'PUBLISHED',
            published_at = timezone('utc'::text, now())
        WHERE event_id = p_event_id AND workflow_status = 'APPROVED';

        INSERT INTO public.evaluation_history (
            evaluation_id, event_id, actor_role, actor_name,
            previous_status, new_status, previous_total, new_total, reason
        )
        SELECT id, event_id, COALESCE(public.admin_role(), 'admin'), v_actor,
               'APPROVED', 'PUBLISHED', final_total_marks, final_total_marks,
               'Published official results to public'
        FROM public.evaluations
        WHERE event_id = p_event_id AND workflow_status = 'PUBLISHED';

        UPDATE public.result_approvals
        SET status = 'PUBLISHED',
            published_by = v_actor,
            published_at = timezone('utc'::text, now()),
            is_locked = true,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_approval.id
        RETURNING * INTO v_approval;

        DELETE FROM public.published_results WHERE event_id = p_event_id;
        INSERT INTO public.published_results (
            fest_id, event_id, category, subject_key, subject_type,
            participant_name, team_or_institution, chest_number,
            position, rank, final_marks, max_marks, percentage, winning_margin,
            show_marks_publicly, is_published, approval_id, published_at
        )
        SELECT
            v_evt.fest_id, p_event_id, v_evt.category, rc.subject_key, rc.subject_type,
            rc.participant_name, rc.team_or_institution, rc.chest_number,
            rc.position, rc.rank, rc.average_marks, rc.max_possible_marks, rc.percentage, rc.winning_margin,
            COALESCE(p_show_marks, true), true, v_approval.id, timezone('utc'::text, now())
        FROM public.result_calculations rc
        WHERE rc.event_id = p_event_id AND rc.entry_status = 'scored' AND rc.rank IS NOT NULL;

        -- Sync top 3 podium into public.winners cleanly
        DELETE FROM public.winners WHERE event_id = p_event_id;
        INSERT INTO public.winners (event_id, position, winner_name, college_name, published)
        SELECT
            p_event_id,
            rc.position,
            rc.participant_name,
            COALESCE(NULLIF(rc.team_or_institution, ''), 'Contender'),
            true
        FROM public.result_calculations rc
        WHERE rc.event_id = p_event_id
          AND rc.entry_status = 'scored'
          AND rc.position IN (1, 2, 3)
        ORDER BY rc.position ASC, rc.participant_name ASC
        ON CONFLICT (event_id, position) DO UPDATE SET
            winner_name = EXCLUDED.winner_name,
            college_name = EXCLUDED.college_name,
            published = true;

        INSERT INTO public.audit_logs (role, action, details, entity_type, entity_id, actor_name)
        VALUES ('Admin', 'RESULTS_PUBLISHED', format('Published approved results for %s to public portal', v_evt.title), 'event', p_event_id::text, v_actor);

    ELSIF v_action = 'unpublish' THEN
        UPDATE public.result_approvals
        SET status = 'APPROVED',
            published_at = NULL,
            updated_at = timezone('utc'::text, now())
        WHERE event_id = p_event_id
        RETURNING * INTO v_approval;

        UPDATE public.published_results SET is_published = false WHERE event_id = p_event_id;
        UPDATE public.winners SET published = false WHERE event_id = p_event_id;

        INSERT INTO public.audit_logs (role, action, details, entity_type, entity_id, actor_name)
        VALUES ('Admin', 'RESULTS_UNPUBLISHED', format('Unpublished public results for %s', v_evt.title), 'event', p_event_id::text, v_actor);
    ELSE
        RAISE EXCEPTION 'Unknown action %', p_action USING ERRCODE = '22023';
    END IF;

    RETURN to_jsonb(v_approval);
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. AUTHORIZED READ RPCs FOR PUBLIC, TEAM LEADERS & PARTICIPANTS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_public_get_published_results(
    p_event_id UUID DEFAULT NULL,
    p_category TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', pr.id,
                'fest_id', pr.fest_id,
                'event_id', pr.event_id,
                'category', pr.category,
                'subject_key', pr.subject_key,
                'subject_type', pr.subject_type,
                'participant_name', pr.participant_name,
                'team_or_institution', pr.team_or_institution,
                'chest_number', pr.chest_number,
                'position', pr.position,
                'rank', pr.rank,
                'final_marks', CASE WHEN pr.show_marks_publicly THEN pr.final_marks ELSE NULL END,
                'max_marks', pr.max_marks,
                'percentage', CASE WHEN pr.show_marks_publicly THEN pr.percentage ELSE NULL END,
                'winning_margin', CASE WHEN pr.show_marks_publicly THEN pr.winning_margin ELSE NULL END,
                'published_at', pr.published_at,
                'event_title', e.title,
                'event_code', e.code
            ) ORDER BY e.day_number ASC, pr.rank ASC NULLS LAST, pr.participant_name ASC
        ),
        '[]'::jsonb
    )
    FROM public.published_results pr
    JOIN public.events e ON e.id = pr.event_id
    WHERE pr.is_published = true
      AND (p_event_id IS NULL OR pr.event_id = p_event_id)
      AND (NULLIF(trim(COALESCE(p_category, '')), '') IS NULL OR lower(pr.category) = lower(trim(p_category)));
$$;

CREATE OR REPLACE FUNCTION public.rpc_leader_get_authorized_results(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_leader public.team_leaders%ROWTYPE;
    v_results JSONB;
BEGIN
    SELECT * INTO v_leader
    FROM public.team_leaders
    WHERE upper(trim(token)) = upper(trim(COALESCE(p_token, '')))
      AND status = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unauthorized or invalid Team Leader token.' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'event_id', pr.event_id,
                'event_title', e.title,
                'category', pr.category,
                'participant_name', pr.participant_name,
                'team_or_institution', pr.team_or_institution,
                'chest_number', pr.chest_number,
                'rank', pr.rank,
                'position', pr.position,
                'final_marks', CASE WHEN pr.show_marks_publicly THEN pr.final_marks ELSE NULL END,
                'max_marks', pr.max_marks,
                'percentage', CASE WHEN pr.show_marks_publicly THEN pr.percentage ELSE NULL END,
                'published_at', pr.published_at
            ) ORDER BY pr.published_at DESC, pr.rank ASC
        ),
        '[]'::jsonb
    )
    INTO v_results
    FROM public.published_results pr
    JOIN public.events e ON e.id = pr.event_id
    WHERE pr.is_published = true
      AND (
          lower(pr.team_or_institution) = lower(v_leader.institution_name)
          OR EXISTS (
              SELECT 1 FROM public.team_students ts
              WHERE ts.team_leader_id = v_leader.id
                AND (
                    lower(ts.student_name) = lower(pr.participant_name)
                    OR (NULLIF(ts.chest_number, '') IS NOT NULL AND lower(ts.chest_number) = lower(pr.chest_number))
                    OR lower(ts.student_code) = lower(pr.chest_number)
                )
          )
      );

    RETURN v_results;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_participant_get_results(p_ticket_or_code TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'event_id', pr.event_id,
                'event_title', e.title,
                'category', pr.category,
                'participant_name', pr.participant_name,
                'team_or_institution', pr.team_or_institution,
                'chest_number', pr.chest_number,
                'rank', pr.rank,
                'position', pr.position,
                'final_marks', CASE WHEN pr.show_marks_publicly THEN pr.final_marks ELSE NULL END,
                'max_marks', pr.max_marks,
                'percentage', CASE WHEN pr.show_marks_publicly THEN pr.percentage ELSE NULL END,
                'published_at', pr.published_at
            ) ORDER BY pr.published_at DESC
        ),
        '[]'::jsonb
    )
    FROM public.published_results pr
    JOIN public.events e ON e.id = pr.event_id
    WHERE pr.is_published = true
      AND trim(COALESCE(p_ticket_or_code, '')) <> ''
      AND (
          lower(pr.chest_number) = lower(trim(p_ticket_or_code))
          OR lower(pr.participant_name) = lower(trim(p_ticket_or_code))
          OR pr.subject_key = ('reg:' || trim(p_ticket_or_code))
      );
$$;

-- ------------------------------------------------------------------------------
-- 11. STRICT ROW-LEVEL SECURITY (RLS) POLICIES & LEAST-PRIVILEGE GRANTS
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    tbl text;
    pol record;
    strict_tables text[] := ARRAY[
        'fests', 'scoring_categories', 'programme_scoring_config',
        'scoring_criteria', 'judge_assignments', 'evaluations',
        'evaluation_marks', 'evaluation_history', 'result_approvals',
        'result_calculations', 'published_results',
        'scores', 'judge_tokens', 'judgment_entries'
    ];
BEGIN
    FOREACH tbl IN ARRAY strict_tables LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
        FOR pol IN
            SELECT policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = tbl
        LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
        END LOOP;
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated;', tbl);
    END LOOP;
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Publicly readable configuration & published results only
GRANT SELECT ON public.fests, public.scoring_categories, public.scoring_criteria, public.programme_scoring_config, public.published_results TO anon, authenticated;

CREATE POLICY "Public read fests" ON public.fests FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Public read categories" ON public.scoring_categories FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Public read active criteria" ON public.scoring_criteria FOR SELECT TO anon, authenticated USING (is_active = true);
CREATE POLICY "Public read scoring config" ON public.programme_scoring_config FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Public read published results only" ON public.published_results FOR SELECT TO anon, authenticated USING (is_published = true);
CREATE POLICY "Public read published judgments only" ON public.judgment_entries FOR SELECT TO anon, authenticated USING (is_published = true);

-- Admins (`app_metadata.role` = admin/superadmin) get controlled table access
GRANT ALL ON public.fests, public.scoring_categories, public.programme_scoring_config,
    public.scoring_criteria, public.judge_assignments, public.evaluations,
    public.evaluation_marks, public.result_approvals, public.result_calculations,
    public.published_results, public.scores, public.judge_tokens, public.judgment_entries
    TO authenticated, service_role;
GRANT SELECT, INSERT ON public.evaluation_history TO authenticated, service_role;

CREATE POLICY "Admin full access fests" ON public.fests FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access categories" ON public.scoring_categories FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access scoring_config" ON public.programme_scoring_config FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access scoring_criteria" ON public.scoring_criteria FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access judge_assignments" ON public.judge_assignments FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access evaluations" ON public.evaluations FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access evaluation_marks" ON public.evaluation_marks FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin read insert evaluation_history" ON public.evaluation_history FOR SELECT TO authenticated, service_role
    USING ((select public.is_admin()));
CREATE POLICY "Admin append evaluation_history" ON public.evaluation_history FOR INSERT TO authenticated, service_role
    WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access result_approvals" ON public.result_approvals FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access result_calculations" ON public.result_calculations FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access published_results" ON public.published_results FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access scores" ON public.scores FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access judge_tokens" ON public.judge_tokens FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));
CREATE POLICY "Admin full access judgment_entries" ON public.judgment_entries FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));

-- Harden winners table back to strict published-only public reads + Admin writes
DO $$
DECLARE pol record;
BEGIN
    ALTER TABLE public.winners ENABLE ROW LEVEL SECURITY;
    FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'winners' LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.winners;', pol.policyname);
    END LOOP;
    REVOKE ALL ON public.winners FROM anon, authenticated;
    GRANT SELECT ON public.winners TO anon, authenticated;
    GRANT ALL ON public.winners TO authenticated, service_role;
END $$;

CREATE POLICY "Public read published winners" ON public.winners FOR SELECT TO anon, authenticated USING (published = true);
CREATE POLICY "Admin full access winners" ON public.winners FOR ALL TO authenticated, service_role
    USING ((select public.is_admin())) WITH CHECK ((select public.is_admin()));

-- RPC execute permissions
GRANT EXECUTE ON FUNCTION public.admin_role() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_judge_load_workspace(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_judge_upsert_evaluation(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, TEXT, TEXT, TEXT, INT, TEXT, UUID, UUID, UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_recalculate_event_results(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_reopen_evaluation(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_approve_and_publish(UUID, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_public_get_published_results(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_leader_get_authorized_results(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_participant_get_results(TEXT) TO anon, authenticated, service_role;

-- Enable Supabase Realtime on scoring & approval tables
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.evaluations;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.result_approvals;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.published_results;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
