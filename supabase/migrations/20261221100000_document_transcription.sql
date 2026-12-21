-- Pdf's met formules overtypen (2026-12-21).
-- Uit sommige pdf's haalt pdf.js de formules niet als tekst; ze staan er als
-- tekening in. Zo'n document lees je "overgetypt" in: het taalmodel typt elke
-- pagina vanaf het beeld over in Markdown met LaTeX (server/ingestion/pageTranscription.js).
--   documents.read_mode           NULL = gewoon inlezen; 'transcribe' = overtypen
--   document_page_transcripts     per pagina het resultaat, zodat opnieuw inlezen
--                                 of een herstart van de server niet opnieuw kost.
-- Alleen de server leest en schrijft de pagina's (geen regels voor gebruikers).
-- Terugdraaien: supabase/rollback/20261221100000_document_transcription_down.sql
BEGIN;

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS read_mode text
    CHECK (read_mode IS NULL OR read_mode = 'transcribe');

CREATE TABLE IF NOT EXISTS public.document_page_transcripts (
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  page integer NOT NULL CHECK (page >= 1),
  markdown text NOT NULL,
  -- De rondes waren het niet eens over de formules, of er ontbreekt tekst van de pagina.
  uncertain boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, page)
);

ALTER TABLE public.document_page_transcripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_page_transcripts FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
