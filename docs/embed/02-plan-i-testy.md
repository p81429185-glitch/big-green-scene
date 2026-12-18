# Embed playera — analiza stanu obecnego, plan poprawek i plan testów

> Stan na 2026-12-17, commit `865ec6e`. Dokument powstał wyłącznie z analizy kodu i kilku pomiarów tylko-do-odczytu (curl). Kod źródłowy nie był zmieniany.
> Wartości oznaczone **(pomiar)** zostały zmierzone. Wartości oznaczone **(szacunek)** wynikają z czytania kodu i trzeba je potwierdzić testami z sekcji 5.

---

## 1. TL;DR

1. Embed to **zamrożony, wklejany kawałek HTML + inline JS** (ok. 14 KB, szacunek) generowany w `EmbedDialog.tsx`. Każda poprawka playera dociera tylko do nowo skopiowanych kodów — strony, które już go wkleiły, zostają ze starą wersją na zawsze (także z `mux_status` z chwili kopiowania).
2. Największe hamulce startu: **hls.js ładowany synchronicznie z jsdelivr** (blokuje parser strony hosta; 412 KB / 124 KB gzip — pomiar), **przyciemniona miniatura ze spinnerem „Ładowanie..."** zamiast czystego postera z przyciskiem play oraz **miniatura 320×180 px** (rozmyta na desktopie, zniekształcona dla 9:16).
3. Na telefonie embed jest słabo używalny: kontrolki pokazują się tylko na `mouseenter`, przyciski mają ok. 24 px, pasek kontrolek nie mieści się poniżej ok. 360 px szerokości, pionowe wideo zajmuje pół ekranu, a **fullscreen na iPhonie nie działa**.
4. Tryb „Ogranicz do domeny" jest zepsuty i pozorny: przy filmie z Mux skrypt najpierw startuje publiczny strumień HLS, a potem nadpisuje go podpisanym MP4 ze Storage; do tego ograniczenie da się obejść na trzy sposoby (P4–P6).
5. Plan: Faza 0 (same zmiany w generatorze snippetu, 1–2 dni) daje większość odczuwalnego zysku; Faza 2 przenosi player do wersjonowanego loadera/iframe, żeby poprawki docierały do wszystkich osadzeń.

Dobra wiadomość z pomiaru: `get-embed-url` **działa z samym nagłówkiem `apikey`** (HTTP 400 „video_id is required", czyli funkcja się wykonała, a nie 401 z bramki). Obawa o JWT nie potwierdza się na produkcji, ale funkcji brakuje w `supabase/config.toml` — patrz P7.

---

## 2. Jak to działa teraz

### 2.1 Skąd bierze się kod

- `src/pages/VideoPlayer.tsx:728-740` otwiera `EmbedDialog` i przekazuje: `videoUrl` (publiczny URL MP4 ze Storage), `thumbnail_url`, `storage_path`, `mux_playback_id`, `mux_status`, `audio_track_path`, `aspect_ratio`.
- `EmbedDialog.tsx:53-290` (`generateCustomPlayerCode`) skleja jeden string HTML: kontener `<div>`, `<video>`, nakładki, pasek kontrolek z handlerami `onclick="..."` inline, opcjonalny `<script src=hls.js>` i jeden blok `<script>` inline.
- Wszystko jest **wpisane na sztywno w chwili kopiowania**: playback ID, status Mux, URL miniatury, kolory brandu, klucz anon, proporcje.
- Zapis do `video_embed_settings` następuje dopiero po kliknięciu „Kopiuj kod" (`EmbedDialog.tsx:386-420`).

### 2.2 Tabela trybów (zakładki dialogu)

| Zakładka | Co faktycznie generuje | Skrypty zewnętrzne | Poster | Rezerwacja miejsca (CLS) | Uwagi |
|---|---|---|---|---|---|
| **Inline**, film z Mux (`mux_status=ready`) | pełny player, HLS z `stream.mux.com/<id>.m3u8` | hls.js 1.5.7 z jsdelivr, **synchronicznie** | tak, ale przykryty ciemną nakładką ze spinnerem | tak (`aspect-ratio` na kontenerze, linia 213) | `preload="auto"` — pobiera segmenty od razu |
| **Inline**, film bez Mux | pełny player, `<video src>` = publiczny MP4 ze Storage | brak | jw. | tak | `preload="metadata"`; brak ABR, jakość = plik źródłowy |
| **Inline + „Ogranicz do domeny"** | jw. + `fetch` do `get-embed-url` i podmiana `v.src` na podpisany URL (4 h) | jw. | jw. | tak | przy Mux konflikt HLS vs MP4 (P4) |
| **Inline + dodatkowa ścieżka audio** | jw. + ukryty `<audio preload="auto">`, wideo wyciszone | jw. | jw. | tak | cały plik audio pobierany przy wejściu |
| **Popover** | zwykły link `<a href="<MP4 ze Storage>" target="_blank">` z miniaturą albo tekstem — **to nie jest popover** | brak | `<img>` | tylko w trybie stałym; responsywny `<img>` bez wymiarów | bez miniatury `src` obrazka = URL pliku MP4 (linia 367) |
| **LLM** | **identyczny kod jak Inline** (linia 349), tylko bez opcji brandingu w UI | jw. | jw. | jw. | nazwa nic nie znaczy |
| **Email** | placeholder „Wkrótce dostępne" (linia 629) | — | — | — | „Kopiuj kod" kopiuje pusty string |
| **Transkrypcja** | sam tekst transkrypcji do skopiowania | — | — | — | nie jest to embed |

Martwe opcje w „Zaawansowane" (stan trzymany, nigdzie nieużyty — `EmbedDialog.tsx:309-312`): „Fallback (iframe)", „Starszy kod embed", „oEmbed URL", „Metadane SEO".

### 2.3 Diagram sekwencji (Inline, film z Mux, z ograniczeniem domeny)

```mermaid
sequenceDiagram
    autonumber
    participant B as Przeglądarka (strona hosta)
    participant J as cdn.jsdelivr.net
    participant S as Supabase Storage
    participant E as Edge Function get-embed-url
    participant M as stream.mux.com + CDN segmentów

    B->>B: Parser HTML trafia na snippet, rysuje kontener (aspect-ratio)
    B->>S: GET miniatura 320x180 (poster + tło nakładki, 1 request)
    Note over B: Widać przyciemnioną miniaturę + spinner „Ładowanie..."
    B->>J: GET hls.min.js (BLOKUJE parser strony hosta)
    J-->>B: 412 KB (124 KB gzip), parse + wykonanie
    B->>B: Inline script: podpięcie zdarzeń, new Hls()
    B->>M: GET master .m3u8
    M-->>B: lista wariantów
    Note over B: MANIFEST_PARSED chowa nakładkę (albo timeout 5 s)
    B->>M: GET playlista wariantu, potem segmenty (preload=auto, bufor do 30 s)
    opt tylko przy „Ogranicz do domeny"
        B->>E: OPTIONS (preflight, bo nagłówek apikey + JSON)
        B->>E: POST {video_id}
        E->>E: SELECT videos, SELECT video_embed_settings, createSignedUrl
        E-->>B: {url: podpisany MP4}
        B->>B: v.src = podpisany MP4 (NADPISUJE źródło hls.js — bug P4)
        B->>S: GET MP4 (range requests)
    end
    opt tylko przy dodatkowej ścieżce audio
        B->>S: GET cały plik audio (preload=auto)
    end
    Note over B: Użytkownik klika play → v.play()
```

### 2.4 Waterfall krytycznej ścieżki (Inline + Mux, bez ograniczenia domeny)

```
czas →
[HTML hosta ............]
      [DNS+TLS Supabase][miniatura .jpg]            ← poster widoczny (przyciemniony)
      [DNS+TLS jsdelivr][hls.min.js 124 KB gz]      ← PARSER HOSTA STOI
                                   [parse+exec hls.js ~412 KB]
                                        [DNS+TLS stream.mux.com][master.m3u8]
                                                          [playlista wariantu]
                                                          [DNS+TLS CDN segmentów*][segment 1][segment 2]...
                                                     ↑ nakładka znika tutaj (MANIFEST_PARSED)
```

`*` Mux zwykle serwuje segmenty z innego hosta niż `stream.mux.com` — do potwierdzenia w DevTools (zakładka Network).

Wniosek: zanim cokolwiek da się odtworzyć, przeglądarka otwiera **3–4 nowe połączenia TLS po kolei** (Supabase, jsdelivr, Mux, CDN segmentów), a łańcuch skrypt → manifest → playlista → segment jest w całości szeregowy. Nie ma żadnego `preconnect`.

Liczba requestów przy samym wejściu na stronę (szacunek, bez interakcji):

| Wariant | Requesty | Dane przed kliknięciem play |
|---|---|---|
| Inline + Mux | 5 + N segmentów (hls.js, miniatura, master, playlista, segmenty; + logo) | 124 KB JS + do ok. 30 s wideo |
| Inline bez Mux | 2–4 (miniatura, 1–3 range requesty MP4) | kilkaset KB |
| + ograniczenie domeny | + 2 (preflight, POST) + range requesty MP4 | jw. + podwójne pobieranie przy Mux |
| + ścieżka audio | + 1 | cały plik audio |

### 2.5 Zachowanie na platformach

| Platforma | Co się dzieje dziś |
|---|---|
| **iPhone (iOS 17.1+)** | hls.js i tak jest pobierany. Gałąź `Hls.isSupported()` jest sprawdzana pierwsza (linia 162), a hls.js 1.5 obsługuje ManagedMediaSource, więc **natywny HLS Safari prawdopodobnie nie jest używany** (do potwierdzenia testem T-07). `playsinline` jest. Fullscreen nie działa (P10). Suwak głośności nie działa (iOS ignoruje `volume`). |
| **iPhone (starszy iOS)** | hls.js pobrany na darmo (124 KB), odtwarza natywny HLS. Menu jakości nic nie robi. |
| **Android Chrome** | hls.js + MSE. Kontrolki pojawiają się dopiero po tapnięciu (emulowany `mouseenter`) i już nie znikają. |
| **Desktop** | Działa. Kontrolki na hover. Brak skrótów klawiszowych, brak wyjścia z fullscreen przyciskiem. |
| **Autoplay** | Nie ma. Nie ma też opcji autoplay/muted/loop w dialogu. |

### 2.6 Czego embed nie ma, a wewnętrzny player ma

Porównanie z `src/components/video/BrandedVideoPlayer.tsx` i `src/pages/VideoPlayer.tsx`:

| Funkcja | Wewnętrzny player | Embed |
|---|---|---|
| Przeciąganie paska postępu (mysz + dotyk) | tak (linie 231-289) | nie, tylko klik (linia 284) |
| Napisy SRT | tak (linie 13-32, 620-634) | **nie** |
| Lista jakości z manifestu | tak (linie 99-114, 402-405) | nie, sztywne Auto/720p/480p, etykieta zawsze „HD" |
| Obsługa fullscreen (stan, style, wyjście) | tak (linie 291-299, 376-380, 529-531) | tylko wejście |
| Wykrywanie zawieszenia i retry | tak (linie 158-175, 301-326; VideoPlayer 236-240) | nie |
| Zliczanie wyświetleń / czasu oglądania | tak (`video_views`, linie 427-473; `plays` w VideoPlayer:415) | **nie** — osadzone odtworzenia nie są liczone |
| Synchronizacja audio na play/pause | zdarzenia (linie 487-493) | tylko w `toggle()` (linia 274) |
| Wersja hls.js | 1.6.15 z bundla | 1.5.7 z CDN |
| Web Worker hls.js | `enableWorker: true` | domyślnie |

---

## 3. Lista problemów

Waga: **K** = krytyczna (embed nie działa lub działa źle), **W** = wysoka, **Ś** = średnia, **N** = niska. Numery linii bez nazwy pliku dotyczą `src/components/dashboard/EmbedDialog.tsx`.

### 3.1 Szybkość ładowania

| ID | Problem | Miejsce | Mobile | Desktop | Waga |
|---|---|---|---|---|---|
| P1 | hls.js ładowany **synchronicznie** (`<script src>` bez `async`/`defer`) w środku treści hosta — wstrzymuje parsowanie reszty strony hosta. 412 KB / 124 KB gzip / 103 KB brotli (pomiar). Psuje LCP i TBT **strony klienta**. | 179, 268 | duży (wolne CPU, parse ok. 400 KB) | średni | **W** |
| P2 | hls.js pobierany zawsze, także tam, gdzie wystarczy natywny HLS (Safari/iOS) — brak warunku przed pobraniem. | 162-174, 179 | duży na iOS | mały (Safari macOS) | **W** |
| P3 | Nakładka „Ładowanie..." przyciemnia miniaturę (czerń 60%) i zasłania przycisk play do `MANIFEST_PARSED` albo do 5 s. Użytkownik widzi spinner zamiast gotowego postera. Dla filmu bez Mux i bez zdarzeń (iOS nie pobiera metadanych bez gestu) nakładka wisi pełne 5 s. | 101-108, 167, 171, 275-278 | duży | duży | **W** |
| P8 | Miniatura to JPEG **320×180, jakość 0.7**, rysowany zawsze w 16:9 — rozmyta na desktopie, **rozciągnięta dla 9:16/1:1/4:3**. Brak `srcset`, brak WebP/AVIF. | `src/hooks/useVideoStore.ts:175-194` | średni | duży | **W** |
| P9 | `preload="auto"` + `autoStartLoad:true` dla każdego embedu, także poniżej ekranu: pobiera do ok. 30 s wideo bez interakcji. Zużywa transfer użytkownika i minuty dostarczania Mux, konkuruje o łącze z zasobami strony hosta. | 163, 180 | duży (transfer komórkowy) | średni | **W** |
| P14 | Brak `capLevelToPlayerSize` — player 360 px szerokości może ciągnąć 1080p. | 163 | duży | mały | **Ś** |
| P15 | Brak `preconnect` do `stream.mux.com`, jsdelivr i Supabase; 3–4 handshaki TLS po kolei. | cały snippet | średni | mały | **Ś** |
| P16 | Dodatkowa ścieżka audio: `<audio preload="auto">` pobiera cały plik przy wejściu; nakładka czeka na `canplay` obu elementów (na iOS audio nie da `canplay` bez gestu → czekanie do timeoutu). | 185, 275 | duży | średni | **Ś** |
| P17 | Przy ograniczeniu domeny każda odsłona = wywołanie edge function (3 zapytania do bazy/Storage), bez cache; zimny start ok. 0,4 s vs 0,14 s na ciepło (pomiar). Dodatkowy preflight CORS. | 121-139; `get-embed-url/index.ts:28-77` | średni | średni | **Ś** |
| P18 | Snippet ok. 14 KB na każde osadzenie, z czego ok. 6 KB to 10 pozycji menu prędkości z powielonym inline JS. Nic nie jest współdzielone ani cache'owane między osadzeniami. | 252 | mały | mały | **N** |

### 3.2 Poprawność (bugi)

| ID | Problem | Miejsce | Waga |
|---|---|---|---|
| P4 | **Ograniczenie domeny + Mux = dwa źródła naraz.** `hlsInitScript` robi `hls.attachMedia(v)` i startuje publiczny strumień, po czym `secureFetchScript` ustawia `v.src = podpisany MP4`, wyrywając element spod hls.js. Efekt: podwójne pobieranie, odtwarzany jest surowy plik źródłowy (bez ABR), menu jakości martwe. Przy odmowie (403) nakładka błędu zasłania player, ale strumień Mux i tak się ładuje, a playback ID jest jawnie w HTML. | 157-175 vs 112-154, 287 | **K** |
| P5 | Ograniczenie domeny jest **pozorne**: (a) parametr `skip_domain_check` z body wyłącza sprawdzanie — może go wysłać każdy; (b) bucket `videos` jest publiczny, więc plik jest dostępny pod zwykłym publicznym URL; (c) playback Mux ma politykę `public`. | `get-embed-url/index.ts:15,42`; migracja `20260222134703…:31,37`; `submit-to-mux/index.ts:41` | **K** (jeśli funkcja ma chronić treści) |
| P6 | Polityki RLS `video_embed_settings` to `USING (true)` bez `TO authenticated` — mimo nazwy każdy z kluczem anon (jawnym w snippecie) może czytać i zmieniać `restrict_domain`. | migracja `20260223130705…:14-24` | **W** |
| P7 | `get-embed-url` nie ma wpisu w `supabase/config.toml` (są tylko 4 funkcje Mux). Na produkcji dziś działa z samym `apikey` (pomiar: HTTP 400 z ciała funkcji), ale wdrożenie przez CLI z domyślnym `verify_jwt=true` zwróci 401 i embed pokaże „Ten film nie jest dostępny na tej stronie". Snippet nie wysyła `Authorization`. | `supabase/config.toml`; 125 | **W** (ryzyko regresji) |
| P10 | **Fullscreen nie działa na iPhonie** — iOS nie wspiera Fullscreen API dla `<div>`; brak fallbacku `video.webkitEnterFullscreen()`. Brak wyjścia z fullscreen przyciskiem. W fullscreen zostają style inline (`aspect-ratio`, `border-radius`, dla 9:16 `max-width:50%`), wideo nie jest wyśrodkowane w pionie. | 265; 210-213 | **W** |
| P19 | Błąd krytyczny HLS: fallback robi `v.src = MP4` bez `hls.destroy()`; brak `startLoad()` / `recoverMediaError()` dla błędów sieci i mediów. W trybie z ograniczeniem `directFallback` jest pusty → cicha awaria bez komunikatu. | 161, 168 | **Ś** |
| P20 | `mux_status` zamrożony w snippecie: kod skopiowany przed zakończeniem przetwarzania na zawsze odtwarza surowy MP4 ze Storage. | 97-98 | **W** |
| P21 | Podpisany URL ważny 4 h, bez odświeżania — po dłuższej pauzie na otwartej karcie odtwarzanie/przewijanie pada. | `get-embed-url/index.ts:77` | **N** |
| P22 | Domena zapisywana „jak wpisano" i porównywana z `hostname` — wpisanie `https://mojastrona.pl/` nigdy nie pasuje. Zapisywana jest tylko jedna domena (nadpisuje listę). | 397, 402; `get-embed-url/index.ts:58-60` | **Ś** |
| P23 | Menu jakości działa tylko z hls.js; przy natywnym HLS i MP4 nic nie robi. Etykieta „HD" stała, niezależnie od faktycznej jakości. | 257-261 | **N** |
| P24 | Dual audio: brak reakcji na `waiting`/`playing` — gdy wideo buforuje, audio gra dalej; korekta dryfu co 5 s z progiem 0,3 s. | 188-194 | **Ś** |
| P25 | „Popover" bez miniatury wstawia `<img src="<URL pliku MP4>">` (zepsuty obrazek). Link prowadzi do surowego MP4, nie do playera. | 367-374 | **Ś** |
| P26 | Wartości (URL logo, kolory, tekst linku) wklejane do HTML/JS bez escapowania — cudzysłów w URL psuje snippet. | 90, 93, 102, 374 | **N** |
| P27 | Snippet wymaga wykonania `<script>` i handlerów inline: nie zadziała na stronach z restrykcyjnym CSP, w CMS-ach wycinających skrypty ani po wstawieniu przez `innerHTML` (React/Vue). Opcja „Fallback (iframe)" istnieje w UI, ale nic nie robi. | 309, 524-536 | **W** |

### 3.3 Responsywność i obsługa

| ID | Problem | Miejsce | Mobile | Desktop | Waga |
|---|---|---|---|---|---|
| P11 | Kontrolki widoczne tylko na `mouseenter`/`mouseleave`. Na dotyku: startują niewidoczne (`opacity:0`), ale **klikalne** — niewidzialne przyciski przechwytują tapnięcia na dole kadru i po bokach (skip); po pierwszym tapnięciu zostają na stałe. Brak auto-ukrywania po czasie. | 218, 223, 235, 285-286 | duży | mały | **W** |
| P12 | Cele dotykowe za małe: ikony 16–18 px + padding 4 px ≈ 24–26 px (zalecane min. 44 px). Pasek postępu ma 4 px wysokości, tylko `click`, bez przeciągania i bez dotyku. | 236-266, 240, 284 | duży | mały | **W** |
| P13 | Pasek kontrolek ma stałe elementy o sumie ok. 340 px (czas `min-width:80px`, suwak 60 px, 5 przycisków, odstępy) — poniżej ok. 360 px szerokości playera pasek postępu kurczy się do zera albo całość się wylewa. Suwak głośności jest bezużyteczny na iOS. | 235-267 | duży | brak | **W** |
| P28 | 9:16: `max-width:50%` — na telefonie pionowe wideo zajmuje połowę szerokości ekranu (ok. 187 px na iPhonie). Przy zadziałaniu `max-height:80vh` kontener traci proporcje (czarne pasy). | 210 | duży | mały | **W** |
| P29 | Tryb „Stały rozmiar": `width:640px` bez `max-width:100%` → poziomy scroll na telefonie. Atrybut `height` na `<video>` może kłócić się z `aspect-ratio` kontenera (np. 640×360 dla 9:16). | 85-87, 216 | duży | brak | **Ś** |
| P30 | Postęp aktualizowany tylko z `timeupdate` (ok. 4 razy/s) — skokowy; brak wskaźnika buforowania w trakcie odtwarzania (spinner tylko na starcie). | 283 | średni | średni | **Ś** |
| P31 | Dostępność: brak `aria-label` na przyciskach, brak obsługi klawiatury (spacja, strzałki, F), menu jako `<div onclick>`, brak `alt` na logo. | 219-266 | — | średni | **Ś** |
| P32 | Brak napisów i brak zliczania odtworzeń w embedzie (patrz 2.6). | — | — | — | **Ś** |
| P33 | Podgląd w dialogu przeładowuje cały `srcDoc` (hls.js + strumień) przy każdej zmianie koloru czy cyfry rozmiaru. | 654-656 | — | średni | **N** |

### 3.4 Poza zakresem, ale do odnotowania

- `src/pages/VideoPlayer.tsx` zawiera 9 wywołań debugowych `fetch("http://127.0.0.1:7939/ingest/…")` (linie 107, 148, 158, 389, 397 i dalsze) — trafiają na produkcję.
- Główny bundle aplikacji to 1,7 MB w jednym pliku (`dist/assets/index-D4H26X62.js`), bez podziału na trasy (`src/App.tsx:25-29`). Ważne dla Fazy 2: trasa `/embed/:id` w tej samej aplikacji byłaby bardzo ciężka.
- Polityki Storage pozwalają każdemu na upload i usuwanie w bucketach `videos` i `thumbnails` (migracja `20260222134703…:38-44`).
- `submit-to-mux` używa `mp4_support: "capped-1080p"` (linia 42) — Mux generuje MP4, którego nikt nie używa (fallback embedu idzie do Storage, nie do Mux).

---

## 4. Plan poprawek

Nakład: **S** = do pół dnia, **M** = 1–3 dni, **L** = powyżej 3 dni. Zyski są szacunkowe i wymagają potwierdzenia pomiarem (sekcja 5).

### Faza 0 — szybkie wygrane (tylko generator snippetu, bez zmian w backendzie)

Wszystkie zadania dotyczą `src/components/dashboard/EmbedDialog.tsx`, funkcji `generateCustomPlayerCode`. Uwaga: zadziałają tylko dla **nowo skopiowanych** kodów.

| ID | Co zmienić | Szkic | Zysk | Ryzyko | Nakład | Zależy od |
|---|---|---|---|---|---|---|
| F0.1 | **Poster od razu, bez spinnera** (P3). Na starcie pokazać czystą miniaturę + przycisk play. Spinner dopiero po kliknięciu, gdy odtwarzanie jeszcze nie ruszyło (`waiting`), i chować na `playing`. Usunąć `setTimeout(hideLoading,5000)`. | patrz szkic A | odczuwalny „natychmiastowy" start; LCP embedu = czas miniatury | niskie | S | — |
| F0.2 | **hls.js asynchronicznie** (P1). Zamiast `<script src>` wstrzyknąć skrypt z JS (`s.async=true`) i inicjować w `onload`. | patrz szkic B | parser hosta nie stoi; −124 KB z krytycznej ścieżki hosta | niskie | S | — |
| F0.3 | **Nie pobierać hls.js, gdy niepotrzebny** (P2). Najpierw sprawdzić natywny HLS na urządzeniach Apple, dopiero potem ładować bibliotekę. | patrz szkic B | −124 KB i −1 połączenie na iOS/Safari; mniejsze zużycie baterii, AirPlay | średnie — trzeba rozróżnić Safari od Chrome (nowsze Chrome mogą deklarować natywny HLS; zweryfikować T-07/T-09) | S | F0.2 |
| F0.4 | **Konfiguracja hls.js** (P9, P14): `capLevelToPlayerSize:true`, `maxBufferLength` ok. 10 s do pierwszego play (potem 30), `enableWorker:true`. Rozważyć `hls.light.min.js` (90 KB gzip zamiast 124 — pomiar) po sprawdzeniu, czy film nie używa funkcji spoza wersji light (alternatywne audio, napisy). | `new Hls({capLevelToPlayerSize:true,maxBufferLength:10})`; na `play` → `hls.config.maxBufferLength=30` | mniej danych na mobile, szybszy pierwszy segment | niskie; light — średnie | S | — |
| F0.5 | **Naprawić konflikt ograniczenia domeny z Mux** (P4). Gdy film ma Mux: nie nadpisywać `v.src`; wynik `get-embed-url` traktować jako bramkę (start HLS dopiero po `200`). Dodać nagłówek `Authorization: Bearer <anon>` (P7). | `fetch(...).then(d => d.url ? startHls() : showError())` | tryb znów działa poprawnie, koniec podwójnego pobierania | niskie; nadal nie jest to realne zabezpieczenie (→ F3.1) | S | — |
| F0.6 | **Responsywność kontenera** (P28, P29). Tryb stały: dodać `max-width:100%`, usunąć atrybut `height` z `<video>`. 9:16: zamiast `max-width:50%` użyć `width:min(100%, calc(80vh * 9 / 16))`. `<video>` dostaje `height:100%`. | style w liniach 85-87, 210-216 | pionowe wideo na pełną szerokość telefonu; brak poziomego scrolla | niskie | S | — |
| F0.7 | **Kontrolki dotykowe** (P11, P12, P13). Pokazywanie na `pointermove`/tap z auto-ukrywaniem po 3 s; ukryte = `pointer-events:none`. Cele min. 44×44 px. Suwak głośności i tekst czasu ukrywane w wąskim playerze (klasa ustawiana przez `ResizeObserver`, bo snippet nie ma media queries zależnych od kontenera) oraz na `(pointer:coarse)`. Pasek postępu: obszar chwytu 20–24 px, zdarzenia `pointerdown/move/up` z `setPointerCapture`. | przenieść style do jednego `<style>` z klasami zamiast stylów inline | embed używalny na telefonie; lepszy INP | średnie — największa zmiana w Fazie 0 | M | — |
| F0.8 | **Fullscreen** (P10). Kolejność: `w.requestFullscreen` → `w.webkitRequestFullscreen` → `v.webkitEnterFullscreen()` (iPhone). Przycisk przełącza wejście/wyjście. Reguła `#id:fullscreen{border-radius:0;aspect-ratio:auto;max-width:none}` i `#id:fullscreen video{width:100%;height:100%}`. | — | fullscreen działa na iPhonie | niskie; na iPhonie w natywnym fullscreen znikają własne kontrolki (akceptowalne) | S | F0.7 (wspólny `<style>`) |
| F0.9 | **Obsługa błędów HLS** (P19). `NETWORK_ERROR` → `hls.startLoad()`, `MEDIA_ERROR` → `hls.recoverMediaError()`, inne → `hls.destroy()` + fallback/komunikat z „Spróbuj ponownie". | standardowy wzorzec z dokumentacji hls.js | mniej „martwych" playerów | niskie | S | — |
| F0.10 | **Miniatura z Mux** (P8) dla filmów z Mux: `https://image.mux.com/<playbackId>/thumbnail.webp?width=…` z `srcset` (np. 480/960/1600), poprawne proporcje. Miniatura ze Storage zostaje jako fallback dla filmów bez Mux. Poster jako `<img fetchpriority="high" decoding="async">` pod przyciskiem play zamiast `background-image`. | parametry obrazków Mux zweryfikować w dokumentacji (raport 01) | ostry poster na desktopie, poprawne 9:16, mniejszy plik na mobile | niskie; kadr może różnić się od obecnej miniatury (parametr `time`) | S | F0.1 |
| F0.11 | **Preconnect** (P15): na początku snippetu `<link rel="preconnect">` do `stream.mux.com` i `image.mux.com` (w `<body>` działa w praktyce; alternatywnie wstrzyknięcie z JS). | — | −1 do 2 handshaków z krytycznej ścieżki (ok. 100–300 ms na 4G, szacunek) | niskie | S | — |
| F0.12 | **Porządki w generatorze**: escapowanie wartości (P26), menu prędkości generowane z JS zamiast 10 kopii inline (P18), etykieta jakości zgodna ze stanem (P23), naprawa „Popover" bez miniatury (P25), walidacja/normalizacja domeny do samego hosta (P22), `aria-label` (P31). | — | −5 do 6 KB na osadzenie, mniej zgłoszeń | niskie | S | — |
| F0.13 | Dopisać `[functions.get-embed-url] verify_jwt = false` w `supabase/config.toml` (P7). | 2 linie | usuwa ryzyko 401 po redeployu | niskie | S | — |

**Szkic A — poster jako fasada (F0.1):**

```html
<div id="UID" style="position:relative;width:100%;aspect-ratio:16/9;background:#000">
  <img src="POSTER" srcset="…" alt="" fetchpriority="high" decoding="async"
       style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">
  <video playsinline preload="none" style="position:absolute;inset:0;width:100%;height:100%"></video>
  <button aria-label="Odtwórz" class="big-play">▶</button>   <!-- widoczny od pierwszej klatki -->
  <div class="spinner" hidden></div>                         <!-- tylko po kliknięciu -->
</div>
```

**Szkic B — warunkowe, asynchroniczne ładowanie hls.js (F0.2 + F0.3):**

```js
var v = document.getElementById(VID), src = HLS_SRC;
var apple = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent)
            || /iP(hone|ad|od)/.test(navigator.userAgent);
function startNative(){ v.src = src; }
function startHlsJs(){
  var s = document.createElement("script");
  s.src = "https://cdn.jsdelivr.net/npm/hls.js@<przypięta wersja>/dist/hls.min.js";
  s.async = true;
  s.onload  = function(){ Hls.isSupported() ? attach() : fallback(); };
  s.onerror = fallback;                       // CDN zablokowany → MP4 / komunikat
  document.head.appendChild(s);
}
if (apple && v.canPlayType("application/vnd.apple.mpegurl")) startNative();
else startHlsJs();
```

Decyzja do podjęcia: czy `startNative/startHlsJs` wołać od razu (dziś), przy zbliżeniu do ekranu (F1.1), czy dopiero na kliknięcie.

### Faza 1 — płynność i kompletność (nadal w snippecie)

| ID | Co zmienić | Plik | Szkic | Zysk | Ryzyko | Nakład | Zależy od |
|---|---|---|---|---|---|---|---|
| F1.1 | **Strategia wstępnego ładowania** (P9): `IntersectionObserver` z marginesem ok. 200 px. Poza ekranem — tylko poster. W zasięgu — pobierz hls.js, manifest i pierwszy segment (krótki bufor), żeby play był natychmiastowy. Dodatkowo „rozgrzewka" na `pointerenter`/`touchstart`. | EmbedDialog.tsx | `io.observe(w)` → `warm()`; `hls.startLoad()` z `autoStartLoad:false` | szybki start bez marnowania transferu dla osadzeń poniżej ekranu | średnie — trzeba zmierzyć czas do pierwszej klatki w obu wariantach (T-03/T-04) | M | F0.2 |
| F1.2 | **Dual audio** (P16, P24): `preload="metadata"` (rozgrzewka razem z wideo w F1.1); pauza audio na `waiting`, wznowienie na `playing`; korekta dryfu co 1 s z progiem ok. 0,15 s. | EmbedDialog.tsx | nasłuch `waiting/playing/ratechange` | brak rozjazdu dźwięku przy buforowaniu; mniej danych na starcie | średnie (iOS: `play()` audio musi być w tym samym geście) | M | F1.1 |
| F1.3 | **Płynny pasek postępu** (P30): aktualizacja w `requestAnimationFrame` podczas odtwarzania, przez `transform:scaleX()` zamiast `width`; pasek buforu z `v.buffered`; spinner na `waiting`. | EmbedDialog.tsx | — | płynniejszy wygląd, brak reflow | niskie | S | F0.7 |
| F1.4 | **Klawiatura i dostępność** (P31): `tabindex=0` na kontenerze, spacja/K, strzałki ±5 s, F, M; `role`/`aria-*` na menu; podwójne tapnięcie po bokach = ±15 s (zamiast niewidzialnych przycisków skip). | EmbedDialog.tsx | — | lepszy desktop, zgodność a11y | niskie | M | F0.7 |
| F1.5 | **Napisy** (P32): przekazać `subtitles_srt` do dialogu, w snippecie nakładka jak w `BrandedVideoPlayer.tsx:13-32` albo konwersja SRT→VTT i `<track>` (wtedy działa też w natywnym fullscreen iOS). | EmbedDialog.tsx, VideoPlayer.tsx:728 | `<track kind="subtitles" src="data:text/vtt;…">` albo plik VTT w Storage | parytet z wewnętrznym playerem | średnie (rozmiar snippetu przy długich napisach → lepiej plik) | M | — |
| F1.6 | **Zliczanie odtworzeń z embedu** (P32): przy pierwszym `play` jeden `navigator.sendBeacon`/`fetch(keepalive)` do nowej, lekkiej edge function (nie bezpośredni zapis kluczem anon do tabeli). | nowa funkcja `supabase/functions/embed-view`, EmbedDialog.tsx | — | statystyki obejmują osadzenia | średnie (nadużycia → limit na sesję) | M | — |
| F1.7 | **Menu jakości z manifestu** (P23): budować listę z `hls.levels` po `MANIFEST_PARSED`; ukrywać przy natywnym HLS/MP4. | EmbedDialog.tsx | jak `BrandedVideoPlayer.tsx:99-114` | poprawne etykiety | niskie | S | — |
| F1.8 | Podgląd w dialogu: debounce `previewSrcDoc` (ok. 400 ms) (P33). | EmbedDialog.tsx:654 | — | płynniejszy dialog | niskie | S | — |

### Faza 2 — wersjonowany loader zamiast zamrożonego snippetu

Cel: poprawki docierają do **wszystkich** osadzeń, snippet staje się krótki, a status Mux jest zawsze aktualny (P20, P27, P18).

| ID | Co zmienić | Plik / miejsce | Szkic | Zysk | Ryzyko | Nakład | Zależy od |
|---|---|---|---|---|---|---|---|
| F2.1 | **Endpoint konfiguracji** `embed-config?id=<videoId>`: zwraca playback ID, status, proporcje, URL-e postera, kolory brandu, napisy, flagę ograniczenia. Odpowiedź GET z `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=…`, bez nagłówków wymuszających preflight. | nowa `supabase/functions/embed-config` | zastępuje `get-embed-url` w roli bramki | jeden lekki, cache'owalny request; aktualny `mux_status` | średnie (czas zimnego startu funkcji — zmierzyć; poster nie może na niego czekać) | M | — |
| F2.2 | **Loader `embed.js`** — osobny, mały plik (cel: poniżej 10 KB gzip) z całą logiką playera przeniesioną z generatora. Snippet = placeholder z posterem i proporcjami (rysuje się bez JS) + `<script async>`. | nowy wpis builda Vite (osobny entry, bez Reacta), np. `src/embed/` → `dist/embed.js` | patrz szkic C | poprawki globalnie; snippet ok. 0,5 KB; cache między osadzeniami | wysokie — zmiana architektury; stare snippety muszą działać dalej; wymaga stabilnego, publicznego URL hostingu | L | F2.1; decyzja O1 |
| F2.3 | **Wariant iframe** `…/embed/<id>` jako realizacja martwej dziś opcji „Fallback (iframe)": lekka, samodzielna strona (osobny `embed.html`, **nie** trasa w głównym bundlu 1,7 MB), `loading="lazy"`, `allow="autoplay; fullscreen; picture-in-picture"`. Dla CMS-ów wycinających skrypty i stron z CSP. | nowy entry Vite + wpis w EmbedDialog | `<div style="aspect-ratio:16/9"><iframe …></iframe></div>` | działa wszędzie; izolacja stylów i CSP | średnie — sprawdzić nagłówki hostingu (`X-Frame-Options`, COOP/COEP z `vite.config.ts:13-22` nie mogą trafić na tę stronę) | M | F2.2; O1 |
| F2.4 | **Współdzielony rdzeń playera** między `embed.js` a `BrandedVideoPlayer.tsx` (jedna logika HLS, audio, napisów). | `src/components/video/`, `src/embed/` | — | koniec rozjazdu funkcji (tabela 2.6) | średnie | L | F2.2 |
| F2.5 | **Self-hosting hls.js** obok `embed.js` (ten sam origin → brak dodatkowego DNS/TLS, brak zależności od jsdelivr) albo co najmniej `integrity` (SRI) + `crossorigin` dla wersji z CDN. Ujednolicić wersję z aplikacją (dziś 1.5.7 vs 1.6.15; 1.6.15 jest większy: 163 KB gzip — pomiar — więc rozważyć wersję light). | build embedu | — | −1 połączenie, odporność na blokady CDN | niskie | S | F2.2 |
| F2.6 | Uporządkować dialog: usunąć albo zaimplementować martwe opcje (oEmbed, SEO/JSON-LD `VideoObject`, „Starszy kod"), zakładki „LLM" i „Email" (email = statyczna miniatura z linkiem do strony odtwarzania). | EmbedDialog.tsx | — | czytelność dla użytkownika | niskie | M | F2.3 |

**Szkic C — docelowy snippet (F2.2):**

```html
<div data-bgs-video="VIDEO_ID" style="position:relative;width:100%;aspect-ratio:16/9;background:#000">
  <img src="POSTER_URL" alt="TYTUŁ" style="width:100%;height:100%;object-fit:cover" fetchpriority="high">
</div>
<script async src="https://<HOST>/embed.js"></script>
```

Poster i proporcje są w HTML, więc pierwsze malowanie nie zależy od żadnego JS ani od edge function.

### Faza 3 — większe zmiany (backend, Mux, bezpieczeństwo)

| ID | Co zmienić | Plik / miejsce | Zysk | Ryzyko | Nakład | Zależy od |
|---|---|---|---|---|---|---|
| F3.1 | **Prawdziwe ograniczenie domeny** (P5, P6): Mux `playback_policy: signed` + krótkotrwały token JWT wydawany przez edge function po sprawdzeniu `Origin` (albo ograniczenia odtwarzania Mux po referrerze); usunąć `skip_domain_check`; bucket `videos` prywatny; polityki RLS `video_embed_settings` z `TO authenticated` i sprawdzaniem właściciela. | `submit-to-mux/index.ts:41`, `get-embed-url/index.ts`, nowe migracje | funkcja faktycznie chroni treści | wysokie — migracja istniejących assetów (nowe playback ID), wpływ na wewnętrzny player i publiczne URL-e; istniejące snippety przestaną działać | L | F2.1, F2.2; decyzja O2 |
| F3.2 | **Ustawienia assetu Mux**: zweryfikować w aktualnej dokumentacji Mux i ustawić świadomie: jakość kodowania, maksymalną rozdzielczość, zastąpienie `mp4_support` nowszymi „static renditions" albo jego usunięcie (dziś MP4 z Mux nie jest używany), `passthrough` = `video_id`. | `submit-to-mux/index.ts:39-43` | niższy koszt, przewidywalna drabinka jakości | średnie — dotyczy tylko nowych uploadów; stare wymagają ponownego przetworzenia | M | raport 01 |
| F3.3 | **Dodatkowa ścieżka audio jako natywna ścieżka Mux** (alternate audio track w HLS) zamiast osobnego `<audio>` synchronizowanego w JS. | pipeline uploadu audio, `submit-to-mux` | idealna synchronizacja, koniec P16/P24, działa w natywnym HLS | wysokie — zmiana pipeline'u, reprocessing | L | F3.2 |
| F3.4 | **Miniatury**: generować w rozdzielczości zgodnej z proporcjami filmu (np. dłuższy bok 1280 px) dla filmów bez Mux; ustawić długi `cacheControl` przy uploadzie; backfill istniejących. | `src/hooks/useVideoStore.ts:141-200`, `AdminUsersView.tsx:221-239` | ostry poster także bez Mux | niskie | M | — |
| F3.5 | **Monitoring realnych użytkowników**: zdarzenia z loadera (czas do postera, czas od kliknięcia do pierwszej klatki, liczba rebufferów, błędy) do własnej tabeli albo Mux Data. | `embed.js`, nowa funkcja/tabela | cele z sekcji 5 mierzone na produkcji, nie tylko w laboratorium | średnie (prywatność, wolumen) | M | F2.2 |
| F3.6 | **Rozważyć gotowy Mux Player** (web component) zamiast własnego playera — ocenić rozmiar, możliwości brandingu, obsługę osobnego audio. | decyzja architektoniczna | mniej własnego kodu do utrzymania | średnie — utrata części brandingu, większy JS | M (ocena) | raport 01; O4 |

### Kolejność i zależności

```mermaid
flowchart LR
    F0[Faza 0: generator snippetu] --> F1[Faza 1: płynność i parytet]
    F0 --> F2[Faza 2: loader embed.js + iframe]
    F1 --> F2
    F2 --> F3[Faza 3: Mux signed, audio w HLS, RUM]
    O1{{O1: gdzie hostować embed.js}} --> F2
    O2{{O2: czy ograniczenie domeny ma chronić treści}} --> F3
```

Rekomendowana kolejność w Fazie 0: F0.13 → F0.5 (bugi) → F0.1, F0.2, F0.3, F0.10, F0.11 (start) → F0.6, F0.7, F0.8 (mobile) → F0.4, F0.9, F0.12.

---

## 5. Plan testów

### 5.1 Metryki i cele

Cele są propozycją do zatwierdzenia po zmierzeniu baseline'u. Baseline nie został jeszcze zmierzony — kolumna „dziś" to oczekiwanie z analizy kodu.

| Metryka | Definicja | Jak mierzyć | Dziś (oczekiwane) | Cel po Fazie 0 | Cel po Fazie 2 |
|---|---|---|---|---|---|
| **Czas do postera** | od startu nawigacji do namalowania miniatury (bez przyciemnienia) | znacznik `performance.mark` / LCP strony testowej | miniatura szybko, ale przyciemniona do `MANIFEST_PARSED` lub 5 s | ≤ 1,5 s na Slow 4G | ≤ 1,2 s |
| **LCP strony hosta** | Largest Contentful Paint strony testowej z embedem nad linią zgięcia | Lighthouse, WebPageTest | zawyżony przez blokujący skrypt | ≤ 2,5 s (mobile, Slow 4G) | ≤ 2,5 s |
| **CLS** | przesunięcia układu wywołane embedem | Lighthouse, Layout Shift w DevTools | ok. 0 w trybie responsywnym; ryzyko w „Popover responsywny" | ≤ 0,02 | ≤ 0,02 |
| **TBT / INP** | blokowanie wątku przy ładowaniu; opóźnienie reakcji na tap | Lighthouse (TBT), panel Performance, web-vitals (INP) | parse 412 KB na wątku głównym | TBT embedu ≤ 100 ms na 4× CPU; INP ≤ 200 ms | jw. |
| **TTFF po kliknięciu** | od `pointerup` na play do zdarzenia `playing` | skrypt pomiarowy na stronie testowej (5.6) | nieznany | ≤ 1,0 s WiFi; ≤ 2,5 s Slow 4G | ≤ 0,8 s / ≤ 2,0 s |
| **Requesty przed interakcją** | liczba żądań wywołanych przez embed do chwili bezczynności | DevTools Network (filtr po domenach) | 5 + segmenty | ≤ 3 dla embedu poza ekranem | ≤ 3 |
| **KB JS (gzip)** | JS pobrany przez embed przed interakcją | DevTools Network | 124 KB (+ ok. 14 KB inline) | 0 KB na Safari/iOS; 124 KB async gdzie indziej | ≤ 10 KB loader + hls.js leniwie |
| **Dane przed play** | bajty wideo/audio pobrane bez interakcji | DevTools Network, suma `media`/`xhr` | do ok. 30 s wideo + całe audio | ≤ 1 segment, a poza ekranem 0 | jw. |
| **Rebuffering** | liczba zdarzeń `waiting` po starcie / minuta | skrypt pomiarowy | nieznany | ≤ 1 na 5 min na Fast 3G | jw. |
| **Cele dotykowe** | minimalny rozmiar elementów sterujących | Lighthouse a11y, ręcznie | ok. 24 px | ≥ 44 px | ≥ 44 px |

### 5.2 Baseline — jak zmierzyć stan obecny (przed jakąkolwiek zmianą)

1. Wybrać 4 filmy testowe i zapisać ich ID: **(A)** 16:9 z Mux, **(B)** 9:16 z Mux, **(C)** film bez `mux_playback_id`, **(D)** film z dodatkową ścieżką audio. Jeśli jest film z napisami — **(E)**.
2. Dla każdego skopiować z dialogu obecny kod Inline (responsywny) i wkleić do strony testowej z 5.6. Kody **zarchiwizować** (`baseline-A.html` itd. poza repo) — to punkt odniesienia także dla testów regresji starych snippetów.
3. Stronę testową wystawić pod publicznym HTTPS (Origin musi być prawdziwą domeną, inaczej test ograniczenia domeny nie ma sensu).
4. Pomiary, każdy 5 razy, zapisywać medianę:
   - Lighthouse (mobile, domyślny throttling) — LCP, CLS, TBT, lista zasobów blokujących renderowanie.
   - WebPageTest: Moto G (lub odpowiednik) + „4G Slow", oraz Desktop Chrome + Cable — filmstrip i waterfall.
   - DevTools → Network z wyłączonym cache: liczba requestów, KB JS, KB mediów przed interakcją; zapisać HAR.
   - DevTools → Performance z CPU 4× slowdown: czas parse/compile `hls.min.js`.
   - Skrypt pomiarowy (5.6): czas do postera, TTFF po kliknięciu, liczba `waiting`.
5. To samo na prawdziwym iPhonie (Safari, zdalny Web Inspector) i prawdziwym Androidzie (Chrome, `chrome://inspect`).
6. Wyniki wpisać do tabeli w `docs/embed/` (np. w kolejnym pliku z wynikami) — po każdej fazie powtórzyć te same kroki.

### 5.3 Scenariusze testowe — wydajność i UX

Sieci: profile throttlingu z Chrome DevTools („Slow 4G", „Fast 4G", „3G") lub odpowiedniki WebPageTest. „WiFi" = bez throttlingu.

| ID | Urządzenie / przeglądarka | Sieć | Tryb embedu | Kroki | Oczekiwany wynik (po poprawkach) |
|---|---|---|---|---|---|
| T-01 | Desktop Chrome | WiFi | Inline, film A, nad linią zgięcia | Wejść na stronę, nie klikać | Poster ostry i nieprzyciemniony, przycisk play widoczny od pierwszego malowania; brak skryptów blokujących parser |
| T-02 | Desktop Chrome, CPU 4× | Slow 4G | Inline, film A | Lighthouse mobile | LCP ≤ 2,5 s; CLS ≤ 0,02; `hls.js` nie figuruje jako render-blocking |
| T-03 | Android Chrome (prawdziwy) | Slow 4G | Inline, film A | Wejść, odczekać 5 s, tapnąć play | TTFF ≤ 2,5 s; spinner tylko między tapnięciem a pierwszą klatką |
| T-04 | Android Chrome | Fast 4G | Inline, film A, **poniżej** linii zgięcia | Wejść, nie przewijać, sprawdzić Network; potem przewinąć | Przed przewinięciem 0 requestów do `stream.mux.com`; po zbliżeniu do ekranu manifest + maks. 1 segment |
| T-05 | iPhone Safari (aktualny iOS) | WiFi | Inline, film A | Wejść, tapnąć play, obrócić telefon, fullscreen, wyjść | Odtwarzanie inline (bez wymuszonego fullscreen); fullscreen działa; po wyjściu player w poprzednim stanie |
| T-06 | iPhone Safari | Slow 4G (Network Link Conditioner) | Inline, film A | Tapnąć play, oglądać 2 min | Start od niższej jakości, płynne podnoszenie; ≤ 1 rebuffer |
| T-07 | iPhone Safari + Web Inspector | WiFi | Inline, film A | Sprawdzić Network i `video.currentSrc` | Brak pobrania hls.js; `currentSrc` kończy się na `.m3u8` (natywny HLS) |
| T-08 | iPad Safari / macOS Safari | WiFi | Inline, film A | Play, przewijanie, AirPlay | Natywny HLS, AirPlay dostępny |
| T-09 | Desktop Chrome i Edge (najnowsze) | WiFi | Inline, film A | Sprawdzić, która ścieżka się uruchamia | hls.js (nie natywny HLS); menu jakości pokazuje poziomy z manifestu |
| T-10 | Desktop Firefox | WiFi | Inline, film A | Play, zmiana jakości i prędkości, fullscreen | Wszystko działa; etykieta jakości zgodna z wyborem |
| T-11 | Android Chrome, szerokość 320–360 px | WiFi | Inline, film A | Sprawdzić pasek kontrolek | Nic się nie wylewa; pasek postępu ma ≥ 100 px; cele ≥ 44 px |
| T-12 | Android + iPhone | WiFi | Inline, film A | Tapnąć kadr, odczekać 4 s, tapnąć dół kadru przy ukrytych kontrolkach | Kontrolki znikają po ok. 3 s; tapnięcie przy ukrytych tylko je pokazuje (nie uruchamia niewidocznego przycisku) |
| T-13 | Android + iPhone | WiFi | Inline, film A | Przeciągnąć palcem po pasku postępu | Płynne przewijanie z podglądem pozycji; strona się nie przewija w trakcie |
| T-14 | iPhone + Android (pion) | WiFi | Inline, film B (9:16) | Wejść na stronę | Wideo na pełną szerokość kolumny (nie 50%), wysokość ≤ 80% ekranu, bez czarnych pasów i bez zniekształconej miniatury |
| T-15 | Desktop Chrome | WiFi | Inline, film B (9:16) | Wejść, fullscreen | Player wyśrodkowany, proporcje zachowane; w fullscreen wideo wyśrodkowane w pionie i poziomie |
| T-16 | Android Chrome 360 px | WiFi | Inline, **stały rozmiar 640×360** | Wejść na stronę | Brak poziomego scrolla; player zmniejsza się do szerokości ekranu |
| T-17 | Desktop Chrome | WiFi | 3 embedy na jednej stronie (A, B, C) | Odtworzyć każdy po kolei | Brak konfliktów ID i zmiennych globalnych; hls.js pobrany raz; start drugiego nie psuje pierwszego |
| T-18 | Desktop Chrome | Offline po starcie | Inline, film A | Odtwarzać, wyłączyć sieć na 10 s, włączyć | Spinner, potem samoczynne wznowienie; brak martwego playera |
| T-19 | Desktop Chrome | WiFi, zablokowany `cdn.jsdelivr.net` | Inline, film A | Wejść, play | Fallback do MP4 albo czytelny komunikat z „Spróbuj ponownie"; strona hosta ładuje się normalnie |
| T-20 | Desktop Chrome | WiFi | Inline, film A | Sterowanie klawiaturą: Tab, spacja, strzałki, F, M | Wszystko osiągalne z klawiatury, widoczny focus (od Fazy 1) |
| T-21 | Desktop Chrome | Slow 4G | Popover (miniatura, responsywny) | Lighthouse | CLS = 0 (obrazek ma wymiary/proporcje) |
| T-22 | Desktop Chrome | WiFi | Podgląd w dialogu „Osadź media" | Zmieniać kolory i rozmiar | Podgląd nie przeładowuje strumienia przy każdym znaku |

### 5.4 Testy regresji

Wykonywać po każdej fazie, na Desktop Chrome + iPhone Safari + Android Chrome.

| ID | Obszar | Kroki | Oczekiwany wynik |
|---|---|---|---|
| R-01 | **restrict_domain — domena dozwolona** | Włączyć „Ogranicz do domeny" z domeną strony testowej, skopiować kod, wkleić na tę domenę | Odtwarzanie działa; w Network jeden strumień (HLS **albo** MP4, nigdy oba); `video.currentSrc` zgodny z typem filmu |
| R-02 | **restrict_domain — domena niedozwolona** | Ten sam kod na innej domenie | Komunikat „Ten film nie jest dostępny na tej stronie"; **żadnych** requestów do `stream.mux.com` ani do pliku w Storage |
| R-03 | **restrict_domain — subdomena i www** | Domena `example.pl`, strona na `www.example.pl` i `sklep.example.pl` | Działa na obu |
| R-04 | **restrict_domain — format wpisu** | Wpisać `https://example.pl/` zamiast `example.pl` | Dialog normalizuje do hosta albo pokazuje błąd walidacji; embed działa |
| R-05 | **restrict_domain — obejście** | `curl -X POST …/get-embed-url -d '{"video_id":"…","skip_domain_check":true}'` bez nagłówka Origin | Do Fazy 3: udokumentowane jako znana luka (dziś zwraca URL). Po F3.1: 403 |
| R-06 | **Signed URL — ważność** | Otworzyć stronę z filmem C + ograniczenie, zapauzować; do testu tymczasowo skrócić ważność na środowisku testowym; po wygaśnięciu play i przewinięcie | Player sam pobiera nowy URL albo pokazuje „Spróbuj ponownie", który działa |
| R-07 | **Edge function — autoryzacja** | `curl` z samym `apikey` oraz z `apikey` + `Authorization` | Oba zwracają odpowiedź funkcji (nie 401 z bramki). Powtórzyć po każdym deployu funkcji |
| R-08 | **Film bez `mux_playback_id`** (C) | Skopiować kod, wkleić, play, przewijanie | Odtwarza MP4 ze Storage; hls.js **nie** jest pobierany; menu jakości ukryte lub nieaktywne; nakładka nie wisi 5 s |
| R-09 | **Film w trakcie przetwarzania Mux** | Skopiować kod przy `mux_status=processing`, odczekać do `ready`, odświeżyć stronę hosta | Do Fazy 2: nadal MP4 (znane ograniczenie, P20). Po Fazie 2: przełącza się na HLS bez ponownego kopiowania |
| R-10 | **9:16** (B) | Kod responsywny i stały; pion i poziom telefonu; fullscreen | Proporcje zachowane wszędzie; miniatura niezniekształcona |
| R-11 | **1:1 i 4:3** | Zmienić proporcje filmu w aplikacji, skopiować kod | Kontener i miniatura w poprawnych proporcjach |
| R-12 | **Dual audio — podstawy** (D) | Play, pauza, przewinięcie, prędkość 1,5×, wyciszenie, głośność | Dźwięk z dodatkowej ścieżki, oryginalny wyciszony; synchronizacja ≤ 0,2 s po każdej akcji |
| R-13 | **Dual audio — buforowanie** (D) | Slow 4G, wymusić rebuffer (przewinięcie w niezbuforowane miejsce) | Audio pauzuje razem z wideo i wznawia się zsynchronizowane |
| R-14 | **Dual audio — iPhone** (D) | Tapnąć play na iPhonie | Dźwięk startuje przy pierwszym tapnięciu (bez drugiego gestu) |
| R-15 | **Napisy** (E) | Dziś: potwierdzić brak napisów w embedzie (baseline). Po F1.5: play, sprawdzić synchronizację, fullscreen iPhone | Napisy widoczne i zsynchronizowane, także w fullscreen |
| R-16 | **Branding** | Zmienić kolory i logo, skopiować kod | Kolory i logo zgodne; URL logo ze znakiem `"` lub `'` nie psuje snippetu |
| R-17 | **Stare snippety** | Zarchiwizowane kody baseline (5.2) po wdrożeniu każdej fazy | Nadal działają tak jak przed zmianą (szczególnie po Fazie 3: zmiana polityki Mux/bucketu je zepsuje — wymaga decyzji i komunikacji) |
| R-18 | **Środowiska hosta** | Wkleić kod do: czystego HTML, WordPress (blok „Własny HTML"), strony z CSP `script-src 'self'`, komponentu React przez `dangerouslySetInnerHTML` | Udokumentować, gdzie snippet skryptowy działa, a gdzie potrzebny jest iframe (F2.3) |
| R-19 | **Wewnętrzny player** | `/video/:id` dla filmów A–E | Bez zmian w zachowaniu (szczególnie po F2.4 i F3.x) |
| R-20 | **Statystyki** | Po F1.6: odtworzyć embed, sprawdzić licznik | Jedno odtworzenie = jeden wpis; odświeżanie strony nie nabija licznika bez play |

### 5.5 Narzędzia

| Narzędzie | Do czego | Uwagi |
|---|---|---|
| **Lighthouse** (DevTools albo CLI) | LCP, CLS, TBT, zasoby blokujące, cele dotykowe | 5 przebiegów, mediana; tryb mobile i desktop osobno |
| **WebPageTest** | filmstrip, waterfall, prawdziwe profile sieci i urządzeń, porównanie przed/po | zapisywać linki do wyników przy każdej fazie |
| **Chrome DevTools — Network** | liczba requestów, KB JS/mediów, kolejność, HAR; blokowanie domen (T-19) | „Disable cache" + throttling „Slow 4G" / „Fast 4G" / „3G" |
| **Chrome DevTools — Performance** | koszt parse/compile hls.js, długie zadania, INP | CPU 4× lub 6× slowdown |
| **Safari Web Inspector** (iPhone przez kabel) | ścieżka natywnego HLS, fullscreen, autoplay policy | emulator iOS w Chrome **nie** odwzorowuje HLS ani fullscreen |
| **Network Link Conditioner** (iOS/macOS) | throttling na prawdziwym iPhonie | |
| **`chrome://inspect`** | zdalny DevTools dla Androida | |
| **Prawdziwe urządzenia** | minimum: 1 iPhone (aktualny iOS), 1 starszy iPhone jeśli dostępny, 1 Android średniej klasy, 1 tani Android | testy dotyku, obrotu, fullscreen tylko na prawdziwym sprzęcie |
| **`curl`** | R-05, R-07; rozmiary plików | np. `curl -s -H "Accept-Encoding: gzip" <url> \| wc -c` |
| **`chrome://media-internals`** | diagnoza dekodowania, wybór poziomu, błędy MSE | |

### 5.6 Przykładowa strona testowa hosta

Zapisać **poza repozytorium** jako `embed-test.html` i wystawić pod publicznym HTTPS. Symuluje prawdziwą stronę klienta: treść nad embedem, embed nad i pod linią zgięcia, pomiar czasu.

```html
<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Test embedu</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; line-height: 1.5; }
    main { max-width: 760px; margin: 0 auto; padding: 16px; }
    .spacer { height: 150vh; background: linear-gradient(#f4f4f4, #ddd); }
    #log { position: fixed; bottom: 0; left: 0; right: 0; max-height: 30vh; overflow: auto;
           background: #111; color: #0f0; font: 12px/1.4 monospace; padding: 8px; margin: 0; z-index: 9999; }
  </style>
  <script>
    // Pomiar: wszystko względem startu nawigacji (performance.now()).
    const lines = [];
    const log = (m) => {
      const line = performance.now().toFixed(0) + " ms  " + m;
      console.log(line);
      lines.push(line);
      const el = document.getElementById("log"); // przed końcem parsowania jeszcze nie istnieje
      if (el) el.textContent = lines.join("\n");
    };
    new PerformanceObserver((l) => l.getEntries().forEach((e) =>
      log("LCP " + e.startTime.toFixed(0) + " ms " + (e.element ? e.element.tagName : "")))
    ).observe({ type: "largest-contentful-paint", buffered: true });
    let cls = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => {
      if (!e.hadRecentInput) { cls += e.value; log("CLS łącznie " + cls.toFixed(4)); }
    })).observe({ type: "layout-shift", buffered: true });

    addEventListener("load", () => {
      log("window.load");
      document.querySelectorAll("video").forEach((v, i) => {
        let tap = 0, waits = 0;
        // Klik łapany na kontenerze playera, bo play może przyjść z nakładki.
        v.parentElement.addEventListener("pointerup", () => { if (!tap) tap = performance.now(); }, true);
        ["loadstart", "loadedmetadata", "canplay", "error"].forEach((ev) =>
          v.addEventListener(ev, () => log("video#" + i + " " + ev)));
        v.addEventListener("playing", () => {
          if (tap) { log("video#" + i + " TTFF po kliknięciu: " + (performance.now() - tap).toFixed(0) + " ms"); tap = 0; }
          log("video#" + i + " currentSrc: " + v.currentSrc.slice(0, 80));
        });
        v.addEventListener("waiting", () => log("video#" + i + " waiting (łącznie " + (++waits) + ")"));
      });
      const res = performance.getEntriesByType("resource");
      const js = res.filter((r) => r.initiatorType === "script");
      log("requesty: " + res.length + ", JS: " + js.length + ", JS transfer: " +
          (js.reduce((s, r) => s + r.transferSize, 0) / 1024).toFixed(0) + " KB");
    });
  </script>
</head>
<body>
  <main>
    <h1>Strona klienta — test embedu</h1>
    <p>Akapit treści nad playerem, żeby embed nie był jedynym elementem strony.</p>

    <h2>Embed nad linią zgięcia</h2>
    <!-- ↓↓↓ WKLEIĆ SNIPPET 1 (film A) ↓↓↓ -->

    <!-- ↑↑↑ KONIEC SNIPPETU 1 ↑↑↑ -->

    <p id="after-embed">Ten akapit ma się pojawić od razu — jeśli czeka na hls.js, parser jest blokowany (P1).</p>
    <script>log("parser minął embed nr 1");</script>

    <div class="spacer"></div>

    <h2>Embed poniżej linii zgięcia</h2>
    <!-- ↓↓↓ WKLEIĆ SNIPPET 2 (film B, 9:16) ↓↓↓ -->

    <!-- ↑↑↑ KONIEC SNIPPETU 2 ↑↑↑ -->

    <div class="spacer"></div>
  </main>
  <pre id="log"></pre>
</body>
</html>
```

Jak czytać wynik:

- Odstęp między startem a wpisem „parser minął embed nr 1" pokazuje wprost, ile strona hosta czeka na synchroniczny hls.js (P1) — po F0.2 powinien spaść prawie do zera.
- „TTFF po kliknięciu" to główna metryka odczuwalnej szybkości.
- `currentSrc` zaczynający się od `blob:` oznacza hls.js/MSE; kończący się na `.m3u8` — natywny HLS; URL Storage — MP4.
- Warianty strony: tylko snippet 1; snippet w trybie stałym; trzy snippety (T-17); snippet z ograniczeniem domeny (R-01, R-02).

---

## 6. Pytania otwarte i decyzje dla właściciela

| ID | Pytanie | Dlaczego ważne | Blokuje |
|---|---|---|---|
| O1 | **Gdzie będzie hostowany `embed.js` / strona iframe** i pod jaką stałą domeną? Czy hosting pozwala ustawić nagłówki (`Cache-Control`, brak `X-Frame-Options`, brak COOP/COEP na stronie embedu)? | URL trafia do snippetów klientów i nie może się już zmienić | Faza 2 |
| O2 | **Czy „Ogranicz do domeny" ma realnie chronić treści**, czy wystarczy „miękka" blokada? Realna ochrona = podpisane odtwarzanie Mux + prywatny bucket + zmiana playback ID istniejących filmów. | Dziś funkcja daje fałszywe poczucie bezpieczeństwa (P5); naprawa zepsuje istniejące osadzenia | F3.1 |
| O3 | **Co ma się ładować przed kliknięciem?** (a) tylko poster — najtaniej, najwolniejszy start; (b) manifest + pierwszy segment, gdy player jest blisko ekranu — rekomendowane; (c) jak dziś, do 30 s wideo zawsze. | Kompromis między „startuje natychmiast" a kosztem dostarczania Mux i transferem użytkowników mobilnych | F1.1 |
| O4 | **Własny player czy Mux Player?** Własny = pełny branding i osobne audio, ale utrzymanie po naszej stronie. | Wpływa na zakres Faz 1–2 | F2.2, F3.6 |
| O5 | **Ile jest już wklejonych snippetów w produkcji i u kogo?** Czy da się poprosić o podmianę kodu? | Faza 0 i 1 poprawiają tylko nowe kody; stare trzeba utrzymać albo wymienić | priorytet Fazy 2 |
| O6 | **Czy potrzebny jest autoplay (wyciszony), pętla, start od wskazanej sekundy?** Dziś nie ma żadnej z tych opcji. | Autoplay zmienia strategię ładowania (wtedy preload jest uzasadniony) | F1.1, dialog |
| O7 | **Co zrobić z zakładkami „Popover", „LLM", „Email" i martwymi opcjami „Zaawansowane"?** Usunąć, ukryć czy zaimplementować (prawdziwy lightbox, miniatura do maila, oEmbed, JSON-LD)? | Dziś wprowadzają w błąd | F2.6 |
| O8 | **Czy odtworzenia z embedów mają być liczone** w statystykach (`plays`, `video_views`)? | Dziś nie są; wymaga nowego endpointu | F1.6 |
| O9 | **Czy napisy mają być w embedzie** i czy domyślnie włączone? | Parytet z wewnętrznym playerem | F1.5 |
| O10 | **Ustawienia Mux**: jaka maksymalna rozdzielczość i jakość kodowania jest potrzebna, czy MP4 z Mux (`mp4_support`) jest komukolwiek potrzebny? | Koszt i szybkość startu | F3.2 |
| O11 | **Czy dodatkowa ścieżka audio to funkcja kluczowa?** Jeśli tak — warto przenieść ją do HLS (F3.3); jeśli marginalna — wystarczy F1.2. | Nakład L vs M | F3.3 |
| O12 | **Minimalne wspierane przeglądarki** (np. iOS ≥ 15? stare Androidy?). | `aspect-ratio`, Pointer Events, `IntersectionObserver` wymagają w miarę nowych wersji | zakres testów |
| O13 | **Czy snippet może używać iframe jako wariantu domyślnego?** Najbardziej odporny na CSP/CMS i izoluje style, ale trudniej o responsywne 9:16 i komunikację ze stroną. | Wybór domyślnej metody w dialogu | F2.3 |

---

### Załącznik: pomiary wykonane podczas analizy

| Co | Wynik |
|---|---|
| `POST get-embed-url` z samym `apikey`, body `{}` | HTTP 400 `{"error":"video_id is required"}`, 0,42 s (pierwsze wywołanie) |
| `POST get-embed-url` z `apikey` + `Authorization`, body `{}` | HTTP 400, 0,14 s |
| `OPTIONS get-embed-url` (preflight) | HTTP 200, 0,13 s |
| `hls.js@1.5.7/dist/hls.min.js` | 412 351 B; gzip 124 369 B; brotli 102 761 B |
| `hls.js@1.5.7/dist/hls.light.min.js` | 295 978 B; gzip 90 210 B; brotli 76 456 B |
| `hls.js@1.6.15/dist/hls.min.js` | 541 870 B; gzip 163 437 B; brotli 133 391 B |
| `hls.js@1.6.15/dist/hls.light.min.js` | 353 698 B; gzip 108 693 B; brotli 91 242 B |
| Główny bundle aplikacji (`dist/assets/index-*.js`, build z 2026-03-31) | 1 717 105 B (bez kompresji) |

Nie zostały wykonane (wymagają przeglądarki i prawdziwych filmów): pomiary LCP/CLS/TTFF, potwierdzenie ścieżki HLS na iOS 17.1+, potwierdzenie hosta segmentów Mux, faktyczny rozmiar wygenerowanego snippetu.
