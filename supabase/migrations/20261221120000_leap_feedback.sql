-- Mening over LEAP (2026-12-21): studenten en docenten geven één keer per
-- kalendermaand een smiley, en desgewenst een korte vragenlijst en een opmerking.
-- Alleen de beheerder van LEAP ziet een overzicht, zonder namen. Docenten zien
-- hier niets van. user_id staat er alleen om één stem per maand te bewaken, de
-- eigen stem aan te vullen, de export (Mijn gegevens) en verwijderen met het account.
-- Terugdraaien: supabase/rollback/20261221120000_leap_feedback_down.sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.leap_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  role text NOT NULL CHECK (role IN ('student', 'teacher')),
  mood smallint NOT NULL CHECK (mood BETWEEN 1 AND 3),
  answers jsonb,
  features text[],
  comment text CHECK (comment IS NULL OR char_length(comment) <= 2000),
  quote_ok boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  CONSTRAINT leap_feedback_once_per_month UNIQUE (user_id, period)
);
CREATE INDEX IF NOT EXISTS leap_feedback_created_idx ON public.leap_feedback (created_at);
ALTER TABLE public.leap_feedback ENABLE ROW LEVEL SECURITY;
-- Geen policies: alleen de server (service role) leest en schrijft.
REVOKE ALL ON public.leap_feedback FROM anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
