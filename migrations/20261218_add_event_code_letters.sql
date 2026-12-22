-- ==============================================================================
-- AL MURAFAQA • RANDOM CODE LETTER PROVIDER MIGRATION
-- Stores per-programme blind judging code letters (A, B, C... Z, AA, AB...)
-- mapped to canonical competitor subject_key (reg:<id>, grp:<id>, stu:<id>).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.event_code_letters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    subject_key TEXT NOT NULL,
    code_letter TEXT NOT NULL,
    participant_name TEXT DEFAULT '',
    chest_number TEXT DEFAULT '',
    institution TEXT DEFAULT '',
    assigned_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT uq_event_code_letters_subject UNIQUE (event_id, subject_key),
    CONSTRAINT uq_event_code_letters_code UNIQUE (event_id, code_letter)
);

CREATE INDEX IF NOT EXISTS idx_event_code_letters_event
    ON public.event_code_letters(event_id);

CREATE INDEX IF NOT EXISTS idx_event_code_letters_event_subject
    ON public.event_code_letters(event_id, subject_key);

ALTER TABLE public.event_code_letters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all for event_code_letters" ON public.event_code_letters;
CREATE POLICY "Allow all for event_code_letters"
    ON public.event_code_letters FOR ALL
    TO anon, authenticated, service_role
    USING (true)
    WITH CHECK (true);

GRANT ALL ON public.event_code_letters TO anon, authenticated, service_role;
