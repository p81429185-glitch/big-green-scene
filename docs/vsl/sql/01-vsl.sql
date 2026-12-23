-- ============================================================================
-- Tryb VSL: ustawienia filmu + anonimowa analityka sesji.
-- Gdzie: Supabase → SQL Editor → wklej CAŁY plik → Run.
--
-- Bezpieczne: skrypt tylko DODAJE nowe obiekty (2 tabele, 1 indeks, 2 funkcje,
-- 1 trigger na nowej tabeli). Nie zmienia ani nie usuwa żadnej istniejącej
-- tabeli, polityki ani danych. Można go uruchomić ponownie. Całość jest jedną
-- transakcją: gdy coś się nie uda, nie zostaje nic.
-- Sprawdzenie po uruchomieniu: 02-sprawdzenie.sql
-- ============================================================================
BEGIN;

-- 1. Ustawienia VSL (jeden wiersz na film) ------------------------------------
CREATE TABLE IF NOT EXISTS public.video_vsl_settings (
  video_id   uuid PRIMARY KEY REFERENCES public.videos(id) ON DELETE CASCADE,
  settings   jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT video_vsl_settings_shape
    CHECK (jsonb_typeof(settings) = 'object' AND octet_length(settings::text) <= 16384)
);

-- 2. Sesje (jedno załadowanie playera = jeden wiersz). Bez IP i user-agenta. ---
CREATE TABLE IF NOT EXISTS public.vsl_sessions (
  session_id   uuid PRIMARY KEY,
  video_id     uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  visitor_id   text NOT NULL DEFAULT '' CHECK (char_length(visitor_id) <= 64),
  played       boolean NOT NULL DEFAULT false,
  unmuted      boolean NOT NULL DEFAULT false,
  cta_shown    boolean NOT NULL DEFAULT false,
  cta_clicked  boolean NOT NULL DEFAULT false,
  finished     boolean NOT NULL DEFAULT false,
  -- bit i (od lewej, od 0) = obejrzany i-ty procent filmu
  watched      bit(100) NOT NULL DEFAULT repeat('0', 100)::bit(100),
  duration     integer NOT NULL DEFAULT 0 CHECK (duration BETWEEN 0 AND 86400),
  host         text NOT NULL DEFAULT '' CHECK (char_length(host) <= 100),
  utm_source   text NOT NULL DEFAULT '' CHECK (char_length(utm_source) <= 100),
  utm_campaign text NOT NULL DEFAULT '' CHECK (char_length(utm_campaign) <= 100),
  device       text NOT NULL DEFAULT 'd' CHECK (device IN ('m', 'd')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vsl_sessions_video_created_idx
  ON public.vsl_sessions (video_id, created_at DESC);

-- 3. Uprawnienia ---------------------------------------------------------------
-- Supabase domyślnie nadaje anon/authenticated pełne prawa do nowych tabel,
-- dlatego najpierw odbieramy wszystko, a potem dajemy minimum.
ALTER TABLE public.video_vsl_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vsl_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.video_vsl_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.vsl_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.video_vsl_settings TO authenticated, service_role;
GRANT SELECT ON public.vsl_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vsl_sessions TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'video_vsl_settings' AND policyname = 'Authenticated access to video_vsl_settings') THEN
    CREATE POLICY "Authenticated access to video_vsl_settings" ON public.video_vsl_settings
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'vsl_sessions' AND policyname = 'Authenticated can read vsl_sessions') THEN
    CREATE POLICY "Authenticated can read vsl_sessions" ON public.vsl_sessions
      FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

-- Istniejąca w projekcie funkcja update_updated_at_column() ustawia updated_at.
CREATE OR REPLACE TRIGGER update_video_vsl_settings_updated_at
  BEFORE UPDATE ON public.video_vsl_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 4. Zapis sesji: wyłącznie dla funkcji brzegowej vsl-track (service_role) ------
-- Scala przez OR/max, więc kolejność i powtórzenia wysyłek nie mają znaczenia.
-- Zwraca: ok | unknown_video | video_mismatch | rate_limited (tylko do logów).
CREATE OR REPLACE FUNCTION public.vsl_track_merge(
  p_session_id uuid,
  p_video_id uuid,
  p_visitor_id text,
  p_played boolean,
  p_unmuted boolean,
  p_cta_shown boolean,
  p_cta_clicked boolean,
  p_finished boolean,
  p_watched text,
  p_duration integer,
  p_host text,
  p_utm_source text,
  p_utm_campaign text,
  p_device text
) RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- Limity NOWYCH sesji na film. Przy bardzo dużym ruchu można je podnieść tutaj.
  c_per_minute constant integer := 600;
  c_per_day    constant integer := 50000;
  v_watched bit(100);
  v_owner uuid;
  v_count integer;
BEGIN
  IF p_watched IS NULL OR p_watched !~ '^[01]{100}$' THEN
    RAISE EXCEPTION 'invalid watched' USING ERRCODE = '22023';
  END IF;
  v_watched := p_watched::bit(100);

  SELECT s.video_id INTO v_owner FROM public.vsl_sessions s WHERE s.session_id = p_session_id;
  IF FOUND THEN
    IF v_owner <> p_video_id THEN
      RETURN 'video_mismatch';
    END IF;
  ELSE
    PERFORM 1 FROM public.videos v WHERE v.id = p_video_id;
    IF NOT FOUND THEN
      RETURN 'unknown_video';
    END IF;

    SELECT count(*) INTO v_count FROM (
      SELECT 1 FROM public.vsl_sessions s
      WHERE s.video_id = p_video_id AND s.created_at > now() - interval '1 minute'
      LIMIT c_per_minute) q;
    IF v_count >= c_per_minute THEN
      RETURN 'rate_limited';
    END IF;

    SELECT count(*) INTO v_count FROM (
      SELECT 1 FROM public.vsl_sessions s
      WHERE s.video_id = p_video_id AND s.created_at > now() - interval '1 day'
      LIMIT c_per_day) q;
    IF v_count >= c_per_day THEN
      RETURN 'rate_limited';
    END IF;
  END IF;

  INSERT INTO public.vsl_sessions AS t (
    session_id, video_id, visitor_id, played, unmuted, cta_shown, cta_clicked, finished,
    watched, duration, host, utm_source, utm_campaign, device
  ) VALUES (
    p_session_id, p_video_id, left(coalesce(p_visitor_id, ''), 64),
    coalesce(p_played, false), coalesce(p_unmuted, false), coalesce(p_cta_shown, false),
    coalesce(p_cta_clicked, false), coalesce(p_finished, false),
    v_watched, least(greatest(coalesce(p_duration, 0), 0), 86400),
    left(coalesce(p_host, ''), 100), left(coalesce(p_utm_source, ''), 100),
    left(coalesce(p_utm_campaign, ''), 100), CASE WHEN p_device = 'm' THEN 'm' ELSE 'd' END
  )
  ON CONFLICT (session_id) DO UPDATE SET
    played      = t.played OR excluded.played,
    unmuted     = t.unmuted OR excluded.unmuted,
    cta_shown   = t.cta_shown OR excluded.cta_shown,
    cta_clicked = t.cta_clicked OR excluded.cta_clicked,
    finished    = t.finished OR excluded.finished,
    watched     = t.watched | excluded.watched,
    duration    = greatest(t.duration, excluded.duration),
    updated_at  = now()
  -- Sesja nie zmienia filmu; powtórka bez nowych danych nie tworzy nowej wersji wiersza.
  WHERE t.video_id = excluded.video_id
    AND ((excluded.played AND NOT t.played)
      OR (excluded.unmuted AND NOT t.unmuted)
      OR (excluded.cta_shown AND NOT t.cta_shown)
      OR (excluded.cta_clicked AND NOT t.cta_clicked)
      OR (excluded.finished AND NOT t.finished)
      OR (t.watched | excluded.watched) <> t.watched
      OR excluded.duration > t.duration);

  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION public.vsl_track_merge(uuid, uuid, text, boolean, boolean, boolean, boolean, boolean, text, integer, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vsl_track_merge(uuid, uuid, text, boolean, boolean, boolean, boolean, boolean, text, integer, text, text, text, text)
  TO service_role;

-- 5. Odczyt: gotowe agregaty dla panelu (jeden obiekt JSON zamiast tysięcy wierszy)
-- watched*/completed/retention liczone tylko z sesji z włączonym dźwiękiem.
-- Progi (> 25/50/75 obejrzanych procentów filmu) są takie same jak zdarzenia vsl_25/50/75 playera.
CREATE OR REPLACE FUNCTION public.vsl_stats(p_video_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH s AS MATERIALIZED (
    SELECT * FROM public.vsl_sessions
    WHERE video_id = p_video_id AND created_at >= p_from AND created_at < p_to
  ),
  totals AS (
    SELECT
      count(*) AS loads,
      count(DISTINCT nullif(visitor_id, '')) AS visitors,
      count(*) FILTER (WHERE played) AS plays,
      count(*) FILTER (WHERE unmuted) AS unmuted,
      count(*) FILTER (WHERE unmuted AND bit_count(watched) > 25) AS watched25,
      count(*) FILTER (WHERE unmuted AND bit_count(watched) > 50) AS watched50,
      count(*) FILTER (WHERE unmuted AND bit_count(watched) > 75) AS watched75,
      count(*) FILTER (WHERE unmuted AND finished) AS completed,
      count(*) FILTER (WHERE cta_shown) AS cta_shown,
      count(*) FILTER (WHERE cta_clicked) AS cta_clicked,
      coalesce(mode() WITHIN GROUP (ORDER BY nullif(duration, 0)), 0) AS duration
    FROM s
  ),
  masks AS (
    SELECT watched, count(*) AS n FROM s WHERE unmuted GROUP BY watched
  ),
  retention AS (
    SELECT jsonb_agg(c ORDER BY i) AS arr FROM (
      SELECT b.i, coalesce(sum(m.n) FILTER (WHERE get_bit(m.watched, b.i) = 1), 0) AS c
      FROM generate_series(0, 99) AS b(i) LEFT JOIN masks m ON true
      GROUP BY b.i
    ) q
  ),
  dims AS (
    SELECT d.dim, d.key,
      count(*) AS loads,
      count(*) FILTER (WHERE s.unmuted) AS unmuted,
      count(*) FILTER (WHERE s.cta_clicked) AS cta_clicked,
      row_number() OVER (PARTITION BY d.dim ORDER BY count(*) DESC, d.key) AS rn
    FROM s CROSS JOIN LATERAL (VALUES
      ('sources', lower(s.utm_source)),
      ('campaigns', s.utm_campaign),
      ('hosts', lower(s.host)),
      ('devices', s.device)
    ) AS d(dim, key)
    GROUP BY d.dim, d.key
  ),
  top AS (
    SELECT dim, jsonb_agg(jsonb_build_object(
      'key', key, 'loads', loads, 'unmuted', unmuted, 'cta_clicked', cta_clicked) ORDER BY rn) AS arr
    FROM dims WHERE rn <= 10 GROUP BY dim
  )
  SELECT to_jsonb(totals)
    || jsonb_build_object(
      'retention', (SELECT arr FROM retention),
      'sources', coalesce((SELECT arr FROM top WHERE dim = 'sources'), '[]'::jsonb),
      'campaigns', coalesce((SELECT arr FROM top WHERE dim = 'campaigns'), '[]'::jsonb),
      'hosts', coalesce((SELECT arr FROM top WHERE dim = 'hosts'), '[]'::jsonb),
      'devices', coalesce((SELECT arr FROM top WHERE dim = 'devices'), '[]'::jsonb))
  FROM totals
$$;

REVOKE ALL ON FUNCTION public.vsl_stats(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vsl_stats(uuid, timestamptz, timestamptz) TO authenticated, service_role;

-- Odświeża listę tabel i funkcji w API.
NOTIFY pgrst, 'reload schema';

COMMIT;
