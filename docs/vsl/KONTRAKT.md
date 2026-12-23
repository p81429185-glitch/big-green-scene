# Tryb VSL: kontrakt dla agentów

Typy: `src/lib/vsl/types.ts` (nie zmieniać bez zgłoszenia w raporcie).

## Zasady bezwzględne
1. Nic nie psuć. VSL wyłączony (domyślnie) = snippet identyczny co do bajtu jak przed zmianą i UI działa jak dotąd.
2. Bez git commit/push/checkout/stash/reset/clean. W drzewie są cudze niezacommitowane zmiany. Kopia: `~/Backups/big-green-scene-przed-vsl-20261223`.
3. Nie uruchamiać niczego na produkcyjnej bazie ani funkcjach (bez zapisów i testowych POST-ów). SQL tylko jako plik w `docs/vsl/sql/`, NIE w `supabase/migrations/`.
4. SQL tylko dodaje: bez DROP/ALTER/DELETE na istniejących tabelach i politykach.
5. Każdy edytuje wyłącznie swoje pliki. Zmiana w cudzym pliku → opis w raporcie.
6. Bez nowych zależności npm. Teksty po polsku z diakrytykami.
7. Nie usuwać ani nie osłabiać istniejących testów.

## Własność plików
- **A (player):** `src/lib/embed/*`, w tym nowy `vslRuntime.ts` + testy. Generator dostaje opcjonalne pole `vsl?: VslSettings`.
- **B (dane):** `docs/vsl/sql/*`, `supabase/functions/vsl-track/*`, `supabase/config.toml` (tylko dopisek), `src/lib/vsl/analytics.ts` + test, `src/components/video/VslAnalytics.tsx`, `src/components/video/VideoAnalyticsTab.tsx`.
- **C (panel):** `src/hooks/useVslSettings.ts`, `src/components/video/VslSettingsPanel.tsx` + testy, `src/components/dashboard/EmbedDialog.tsx`, `src/pages/VideoPlayer.tsx`.

## Baza (tworzy B, używa C)
- `public.video_vsl_settings(video_id uuid pk → videos, settings jsonb, updated_at)`; dostęp jak do edycji filmów, tylko `authenticated`.
- `public.vsl_sessions` (jedna sesja = wiersz); zapis wyłącznie przez funkcję `vsl-track` (service role), odczyt `authenticated`.
- Tabel może jeszcze nie być: UI nie może się wtedy wywalić. Ustawienia zapisują się w localStorage (`bgs-vsl-<videoId>`) z widoczną informacją, a analityka pokazuje „wymaga uruchomienia SQL”.
- `src/integrations/supabase/types.ts` generuje Lovable, nie edytować: lokalne rzutowanie typu w jednym miejscu.

## Zdarzenia na stronie hosta (A)
`bgs:vsl` (CustomEvent na kontenerze, bubbles) z `detail {event, videoId, title, seconds}`; to samo do `window.dataLayer` i `fbq("trackCustom", ...)`, tylko gdy już istnieją.
Nazwy: `vsl_play`, `vsl_unmute`, `vsl_25`, `vsl_50`, `vsl_75`, `vsl_complete`, `vsl_cta_show`, `vsl_cta_click`.
