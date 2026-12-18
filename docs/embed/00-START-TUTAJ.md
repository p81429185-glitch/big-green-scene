# Embed playera — jak przyspieszyć: podsumowanie

> Ten plik łączy oba raporty agentów Fable 5.2. Szczegóły są w:
> - [`01-research.md`](01-research.md) — wyniki researchu: jak to robią Wistia, Vimeo, YouTube i Mux, konfiguracja hls.js, metryki, źródła z linkami
> - [`02-plan-i-testy.md`](02-plan-i-testy.md) — analiza naszego kodu (problemy P1–P33), plan F0–F3 oraz testy T- i regresji
>
> Stan na 2026-12-17. Kod nie był zmieniany. Liczby oznaczone jako „pomiar” pochodzą z CDN. Wszystko inne to szacunki, które trzeba potwierdzić pomiarem bazowym (`02`, sekcja 5.2).

---

## 1. Diagnoza w 30 sekund

Embed to **zamrożony snippet HTML+JS** generowany przez `src/components/dashboard/EmbedDialog.tsx`. Przy każdym wejściu na stronę klienta dzieje się to:

1. **hls.js jest ładowany blokująco** z jsdelivr: 412 KB, czyli 124 KB po kompresji gzip (pomiar). Strona klienta czeka, aż skrypt się pobierze i wykona. Dzieje się tak również na iPhonie, który odtwarza HLS natywnie i tego skryptu nie potrzebuje.
2. **Spinner „Ładowanie...” zasłania miniaturę.** Przycisk play pojawia się dopiero po wczytaniu manifestu albo po 5 s, więc użytkownik odbiera to jako wolne ładowanie.
3. **`preload="auto"` pobiera do ok. 30 s wideo**, nawet jeśli nikt nie kliknie play i nawet gdy player jest poniżej ekranu. To spala transfer na telefonie.
4. **Miniatura to rozmyty JPEG 320×180**, zawsze w proporcjach 16:9, także dla filmów pionowych 9:16.
5. **Telefon:**
   - kontrolki pojawiają się tylko po najechaniu myszą, a ukryte nadal przechwytują dotyk;
   - przyciski mają ok. 24 px (zalecane 44 px);
   - pasek postępu ma 4 px i nie da się go przeciągać;
   - fullscreen nie działa na iPhonie;
   - film 9:16 zajmuje tylko połowę szerokości ekranu.
6. **Bug przy „Ogranicz do domeny” dla filmów z Mux:** player startuje HLS, a potem podmienia źródło na plik MP4. Wideo pobiera się dwa razy, a jakość przestaje się dopasowywać do łącza.
7. **Poprawki nie trafią do już wklejonych embedów**, bo każdy klient ma u siebie kopię kodu. Kod skopiowany, zanim Mux skończył przetwarzanie, na zawsze odtwarza surowy MP4.

Co jest już dobre: `aspect-ratio` na kontenerze (brak skoków układu, czyli CLS) i atrybut `playsinline`.

---

## 2. Docelowy model — „fasada” w 3 krokach

Według researchu tak działają lite-youtube, Wistia, Mux Player w trybie lazy i Cloudflare Stream.

| Moment | Co się ładuje | Koszt |
|---|---|---|
| **Wejście na stronę** | sam poster (`image.mux.com/<id>/thumbnail.webp` + `srcset`) i od razu widoczny przycisk ▶ | ok. 3–10 KB JS, 1 obrazek |
| **Player wchodzi w ekran albo palec lub kursor nad nim** | preconnect, dynamiczne ładowanie hls.js (pomijane na Safari/iOS), sam manifest | ok. 90–124 KB JS, kilka KB manifestu |
| **Kliknięcie ▶** | segmenty wideo, z jakością ograniczoną do rozmiaru playera | tyle, ile ktoś obejrzy |

Efekt: embed **wygląda na gotowy od razu**, bo poster to pierwszy element na ekranie, a start wideo po kliknięciu jest szybki, bo wszystko było wcześniej rozgrzane.

---

## 3. Plan działania (kolejność rekomendowana)

### Faza 0 — szybkie wygrane, 1–2 dni, tylko `EmbedDialog.tsx`
Działa dla **nowo skopiowanych** kodów.

| # | Zadanie | Efekt |
|---|---|---|
| F0.13 | `verify_jwt = false` dla `get-embed-url` w `supabase/config.toml` | redeploy nie zepsuje embedów |
| F0.5 | Naprawa konfliktu domena + Mux (brak podmiany `v.src`) | koniec podwójnego pobierania |
| F0.1 | Poster i ▶ od razu, spinner dopiero po kliknięciu | odczucie natychmiastowego ładowania |
| F0.2 + F0.3 | hls.js ładowany asynchronicznie i tylko gdy potrzebny (natywny HLS na Apple) | −124 KB ze ścieżki krytycznej, a na iOS 0 KB |
| F0.10 | Poster z `image.mux.com` w ostrej rozdzielczości i z właściwymi proporcjami | ostro na desktopie, poprawne 9:16 |
| F0.11 | `preconnect` do `stream.mux.com` / `image.mux.com` | szacunkowo −100–300 ms na 4G |
| F0.6 | Responsywny kontener, 9:16 na pełną szerokość telefonu | brak poziomego scrolla, większe wideo |
| F0.7 | Kontrolki dotykowe (tap pokazuje, chowanie po 3 s), przyciski 44 px, przeciągany pasek | embed używalny na telefonie |
| F0.8 | Fullscreen z fallbackiem `webkitEnterFullscreen` (iPhone) | fullscreen na iOS |
| F0.4 | hls.js: `capLevelToPlayerSize:true`, `maxDevicePixelRatio:2`, mniejszy bufor startowy | mniej danych, szybszy pierwszy segment |
| F0.9 | Odzyskiwanie po błędach HLS | brak „martwych” playerów |
| F0.12 | Porządki: escapowanie, menu prędkości, poprawne etykiety, `aria-label` | mniejszy i bezpieczniejszy snippet |

### Faza 1 — płynność
- **F1.1** — leniwe ładowanie przez IntersectionObserver z rozgrzewką. Najważniejszy punkt tej fazy.
- **F1.2** — dual audio bez rozjazdu.
- **F1.3** — płynny pasek postępu w `requestAnimationFrame`.
- **F1.4** — sterowanie klawiaturą i podwójne tapnięcie ±15 s.
- **F1.5** — napisy.
- **F1.6** — liczenie odtworzeń z embedów.
- **F1.7** — menu jakości budowane z manifestu.

### Faza 2 — wersjonowany loader (zmiana architektury)
Krótki snippet: poster + `<script async src=".../embed.js">`, do tego wariant iframe i endpoint `embed-config` z cache. Dopiero wtedy **każda poprawka trafia do wszystkich istniejących osadzeń**.

### Faza 3 — backend i bezpieczeństwo
- podpisane odtwarzanie w Mux, czyli prawdziwa blokada domeny (dziś jest pozorna);
- ustawienia assetów Mux;
- audio jako natywna ścieżka HLS;
- monitoring realnych użytkowników (RUM).

---

## 4. Jak zmierzymy, że jest lepiej

| Metryka | Cel |
|---|---|
| LCP strony z embedem | ≤ 2,5 s (mobile, Slow 4G) |
| CLS wnoszony przez embed | 0 |
| INP | ≤ 200 ms |
| JS embedu przed interakcją | ≤ 5–10 KB (dziś ok. 124 KB gzip) |
| Czas od kliknięcia do pierwszej klatki (TTFF) | p50 ≤ 1–2 s, p95 ≤ 4 s |
| Transfer bez kliknięcia play | tylko poster (dziś do ok. 30 s wideo) |

**Procedura:**
1. Pomiar bazowy przed zmianami: Lighthouse, WebPageTest, DevTools z throttlingiem, prawdziwy iPhone i Android.
2. Po każdej fazie przejście 22 scenariuszy UX oraz 20 testów regresji: blokada domeny, filmy bez Mux, 9:16, dual audio, napisy, stare snippety.

Gotowa strona testowa z pomiarem TTFF/LCP/CLS jest w `02-plan-i-testy.md`, sekcja 5.6.

---

## 5. Decyzje, których potrzebuję od Ciebie

1. **Co ładować przed kliknięciem?** Rekomendacja: wariant (b) — sam poster, a manifest dopiero, gdy player jest blisko ekranu.
2. **Czy robimy Fazę 2 (loader `embed.js`)** i na jakiej stałej domenie go hostujemy? Bez tego poprawki nie trafią do już wklejonych embedów.
3. **Czy „Ogranicz do domeny” ma naprawdę chronić treści?** Prawdziwa ochrona wymaga signed playback w Mux. Ta zmiana zepsuje obecne embedy z blokadą domeny.
4. **Własny player czy gotowy Mux Player?** Mux Player to mniej kodu do utrzymania, ale słabszy branding i trudniejsze osobne audio.
5. Pozostałe decyzje są w `02-plan-i-testy.md`, sekcja 6: autoplay, napisy, statystyki, martwe zakładki „Popover/LLM/Email”, minimalne wersje przeglądarek.

---

## 6. Do sprawdzenia przed wdrożeniem (niepotwierdzone)
- Czy manifesty Mux w tym projekcie mają osobne ścieżki audio. Od tego zależy, czy wystarczy lżejsza wersja hls.js (light build, 90 KB gzip).
- Wykrywanie natywnego HLS: nowsze Chrome też mogą zgłaszać `canPlayType` dla HLS, więc trzeba to sprawdzić testami T-07/T-09.
- Aktualizacja hls.js do 1.7.x **nie przyspieszy** ładowania, bo bundle jest o ok. 54% większy. Zostajemy przy przypiętej 1.5.x albo przy wersji light.

**Znalezione przy okazji (poza embedem):**
- w `VideoPlayer.tsx` i `useFFmpegConvert.ts` są debugowe `fetch` do `127.0.0.1:7939`, które trafiają na produkcję;
- buckety Storage `videos` i `thumbnails` pozwalają anonimowym użytkownikom na upload i usuwanie plików.
