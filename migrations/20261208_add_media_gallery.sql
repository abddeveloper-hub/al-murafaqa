-- Optional dedicated table for Festival Media Gallery (photos, posters, videos).
-- Note: The app also automatically falls back to fest_settings.site_restrictions._media_items
-- if this migration has not been run yet.

CREATE TABLE IF NOT EXISTS public.fest_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  caption TEXT DEFAULT '',
  media_type TEXT NOT NULL DEFAULT 'photo' CHECK (media_type IN ('photo', 'video', 'poster')),
  media_url TEXT NOT NULL,
  thumbnail_url TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Highlights',
  is_featured BOOLEAN NOT NULL DEFAULT false,
  published BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.fest_media ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'fest_media' AND policyname = 'Public read published media'
  ) THEN
    CREATE POLICY "Public read published media"
      ON public.fest_media FOR SELECT
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'fest_media' AND policyname = 'Authenticated manage media'
  ) THEN
    CREATE POLICY "Authenticated manage media"
      ON public.fest_media FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
