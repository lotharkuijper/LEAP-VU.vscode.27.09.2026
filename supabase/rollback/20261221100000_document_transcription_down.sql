-- TERUGDRAAIEN van 20261221100000_document_transcription.sql.
-- De overgetypte pagina's gaan weg; de fragmenten van overgetypte documenten
-- blijven staan en werken gewoon. Lees zo'n document opnieuw in na het
-- terugzetten van de code, dan gebeurt dat weer met pdf.js (zonder formules).
BEGIN;

DROP TABLE IF EXISTS public.document_page_transcripts;
ALTER TABLE public.documents DROP COLUMN IF EXISTS read_mode;

NOTIFY pgrst, 'reload schema';

COMMIT;
