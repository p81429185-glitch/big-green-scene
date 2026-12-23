-- Sprawdzenie po 01-vsl.sql. TYLKO ODCZYT, niczego nie zmienia.
-- W każdym wierszu kolumna "ok" powinna mieć wartość true.
WITH o AS (
  SELECT
    to_regclass('public.video_vsl_settings')::oid AS st,
    to_regclass('public.vsl_sessions')::oid AS se,
    to_regprocedure('public.vsl_track_merge(uuid,uuid,text,boolean,boolean,boolean,boolean,boolean,text,integer,text,text,text,text)')::oid AS mg,
    to_regprocedure('public.vsl_stats(uuid,timestamptz,timestamptz)')::oid AS rs
)
SELECT x.sprawdzenie, coalesce(x.ok, false) AS ok
FROM o CROSS JOIN LATERAL (VALUES
  (1, 'tabela video_vsl_settings istnieje', st IS NOT NULL),
  (2, 'tabela vsl_sessions istnieje', se IS NOT NULL),
  (3, 'funkcja vsl_track_merge istnieje', mg IS NOT NULL),
  (4, 'funkcja vsl_stats istnieje', rs IS NOT NULL),
  (5, 'RLS włączone na obu tabelach',
     (SELECT count(*) = 2 AND bool_and(relrowsecurity) FROM pg_class WHERE oid IN (st, se))),
  (6, 'anon nie ma dostępu do ustawień', NOT has_table_privilege('anon', st, 'SELECT,INSERT,UPDATE,DELETE')),
  (7, 'anon nie ma dostępu do sesji', NOT has_table_privilege('anon', se, 'SELECT,INSERT,UPDATE,DELETE')),
  (8, 'zalogowany zapisuje ustawienia',
     has_table_privilege('authenticated', st, 'SELECT') AND has_table_privilege('authenticated', st, 'INSERT')
     AND has_table_privilege('authenticated', st, 'UPDATE')),
  (9, 'zalogowany tylko czyta sesje',
     has_table_privilege('authenticated', se, 'SELECT') AND NOT has_table_privilege('authenticated', se, 'INSERT,UPDATE,DELETE')),
  (10, 'zapis sesji tylko dla service_role',
     has_function_privilege('service_role', mg, 'EXECUTE') AND NOT has_function_privilege('anon', mg, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', mg, 'EXECUTE')),
  (11, 'statystyki tylko dla zalogowanych',
     has_function_privilege('authenticated', rs, 'EXECUTE') AND NOT has_function_privilege('anon', rs, 'EXECUTE'))
) AS x(nr, sprawdzenie, ok)
ORDER BY x.nr;
