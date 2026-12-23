-- ############################################################################
-- UWAGA! TEN PLIK USUWA DANE. NIE URUCHAMIAJ GO PRZY ZWYKŁEJ INSTALACJI.
--
-- Usuwa wyłącznie obiekty dodane przez 01-vsl.sql, RAZEM Z DANYMI:
--   * wszystkie zapisane ustawienia VSL,
--   * całą zebraną analitykę VSL (lejek, retencja, źródła).
-- Tych danych nie da się potem odzyskać bez kopii bazy.
-- Filmy, foldery, zwykła analityka i konta zostają nietknięte.
-- ############################################################################
BEGIN;
DROP FUNCTION IF EXISTS public.vsl_stats(uuid, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.vsl_track_merge(uuid, uuid, text, boolean, boolean, boolean, boolean, boolean, text, integer, text, text, text, text);
DROP TABLE IF EXISTS public.vsl_sessions;
DROP TABLE IF EXISTS public.video_vsl_settings;
NOTIFY pgrst, 'reload schema';
COMMIT;
