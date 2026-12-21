-- Terugdraaien van 20261221120000_leap_feedback.sql: de meningen over LEAP verdwijnen.
BEGIN;
DROP TABLE IF EXISTS public.leap_feedback;
COMMIT;

NOTIFY pgrst, 'reload schema';
