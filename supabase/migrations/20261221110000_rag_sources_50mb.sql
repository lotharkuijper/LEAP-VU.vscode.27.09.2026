-- Leerstof: bestanden tot 50 MB (was 20 MB), gelijk aan de bovengrens van de hele opslag.
-- Een hoofdstuk uit een boek neemt de ingebedde lettertypen van het hele boek mee;
-- bij een gewoon studieboek is één hoofdstuk zo al 25-35 MB (2026-12-21).
BEGIN;
UPDATE storage.buckets SET file_size_limit = 52428800 WHERE id = 'rag_sources';
COMMIT;
