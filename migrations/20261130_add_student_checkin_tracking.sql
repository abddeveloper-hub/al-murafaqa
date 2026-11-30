-- ==============================================================================
-- AL MURAFAQA • STUDENT-LEVEL GATE CHECK-IN TRACKING MIGRATION
-- Enables direct gate admission tracking for Delegation Students (team_students)
-- alongside Registrations, with indexed lookups by student_code & chest_number.
-- ==============================================================================

ALTER TABLE public.team_students
    ADD COLUMN IF NOT EXISTS checked_in BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS checked_in_gate TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_team_students_code
    ON public.team_students (lower(student_code));

CREATE INDEX IF NOT EXISTS idx_team_students_chest
    ON public.team_students (lower(chest_number));

CREATE INDEX IF NOT EXISTS idx_team_students_checked_in
    ON public.team_students (checked_in_at DESC)
    WHERE checked_in = true;
