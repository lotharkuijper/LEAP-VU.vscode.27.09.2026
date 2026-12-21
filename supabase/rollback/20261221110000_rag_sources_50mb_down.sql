-- Terug naar 20 MB voor leerstof. Bestaande grotere bestanden blijven staan.
BEGIN;
UPDATE storage.buckets SET file_size_limit = 20971520 WHERE id = 'rag_sources';
COMMIT;
