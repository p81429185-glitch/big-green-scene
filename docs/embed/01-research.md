# Embed wideo HLS: szybki start, płynność, responsywność — research

Stan: 2026-12-17. Zakres: snippet generowany przez `src/components/dashboard/EmbedDialog.tsx` (hls.js 1.5.7 z jsDelivr + Mux `stream.mux.com` + opcjonalnie edge function `get-embed-url`).

Oznaczenia wiarygodności: **[P]** = źródło pierwotne (dokumentacja, repo, własny pomiar), **[W]** = źródło wtórne (blog branżowy, liczby orientacyjne), **[R]** = moja rekomendacja wynikająca z połączenia źródeł, nie zmierzona na tym projekcie.

---

## TL;DR — top 10 rekomendacji (wpływ / nakład)

| # | Co zrobić | Wpływ | Nakład | Dlaczego |
|---|-----------|-------|--------|----------|
| 1 | **Fasada: poster + przycisk play od razu, hls.js dopiero przy interakcji / wejściu w viewport** | bardzo duży | mały | Dziś snippet ładuje ~124 KB gzip hls.js blokującym `<script>` i od razu pobiera segmenty (`preload="auto"`, `autoStartLoad:true`). Fasady YouTube: 3 KB zamiast 540 KB [P]. |
| 2 | **Usunąć spinner „Ładowanie..." z pierwszego widoku** — pokazywać ostry poster i play | duży | bardzo mały | Dziś poster jest przyciemniony (overlay 0.6) do `MANIFEST_PARSED` albo do 5 s. Użytkownik widzi „ładowanie" zamiast gotowego playera. |
| 3 | **Skrypt hls.js nieblokujący** (`async`/dynamiczny `import()`), a na Safari/iOS w ogóle go nie pobierać (natywny HLS) | duży | mały | Synchroniczny `<script src>` w środku `<body>` zatrzymuje parser strony klienta na czas pobrania i wykonania. |
| 4 | **Zdjąć edge function ze ścieżki krytycznej** — nie wołać `get-embed-url` przy ładowaniu strony, tylko leniwie / równolegle; dla Mux w ogóle niepotrzebne do startu | duży | średni | Zimny start Supabase: średnio 42 ms, ale P99 460 ms i do 1,6 s [P]; plus 2 zapytania do bazy i podpisanie URL. |
| 5 | **Poster z `image.mux.com` w WebP, w rozmiarze kontenera** + `preconnect` do `stream.mux.com` dopiero przy hover/touchstart | średni | mały | Poster jest kandydatem LCP; mniejszy obrazek = szybszy LCP. |
| 6 | **Konfiguracja hls.js pod start**: `capLevelToPlayerSize:true`, `startLevel:-1` + `testBandwidth:true`, `maxBufferLength:10–15` do pierwszego play, `backBufferLength:30` | średni | mały | Mniej bajtów na start, brak pobierania 1080p do okienka 360 px. |
| 7 | **Naprawić mobile**: kontrolki na dotyk (dziś tylko `mouseenter`), cele dotykowe ≥ 44 px, fullscreen na iPhone przez `video.webkitEnterFullscreen()`, pion 9:16 bez `max-width:50%` | duży (mobile) | średni | Na telefonie pasek kontrolek praktycznie się nie pojawia, a fullscreen na iPhone nie działa. |
| 8 | **Przejść z „wklejonego kodu" na loader**: `<script async src=".../embed.js">` + `<div data-video-id>` albo `<iframe>` | duży (długofalowo) | duży | Dziś każdy klient ma zamrożoną kopię logiki; poprawek nie da się wdrożyć bez ponownego wklejania. |
| 9 | **Mierzyć TTFF i wpływ na stronę hosta** (zdarzenia hls.js + `PerformanceObserver`, opcjonalnie Mux Data) | średni | mały | Bez pomiaru nie wiadomo, czy zmiany pomogły. Cel: TTFF p50 ≤ 1–2 s, p95 ≤ 4 s. |
| 10 | **Mux playback modifiers z rozwagą**: `max_resolution` dla małych embedów; **nie** ustawiać `rendition_order=desc`; `redundant_streams=true` dla odporności | mały–średni | bardzo mały | `desc` wydłuża start na słabych łączach [P]. |

---

## 1. Diagnoza obecnego snippetu (z kodu)

Przeczytane: `EmbedDialog.tsx` linie 66–290, `supabase/functions/get-embed-url/index.ts`.

| Miejsce | Co robi dziś | Skutek |
|---------|--------------|--------|
| `<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js">` (l. 179) | Klasyczny, blokujący skrypt, wstawiony w treść strony klienta | Parser HTML strony hosta czeka na pobranie i wykonanie. Pomiar: **412 KB raw / 124 KB gzip / 103 KB brotli** [P, własny pomiar] |
| `preload="auto"` + `new Hls({startLevel:-1,autoStartLoad:true})` (l. 163, 180) | Manifest i segmenty lecą natychmiast po wczytaniu strony | Każda odsłona strony = ruch wideo (koszt delivery Mux, transfer użytkownika mobilnego), nawet gdy nikt nie kliknie play |
| Overlay „Ładowanie..." z tłem postera + `rgba(0,0,0,0.6)` (l. 101–108) | Znika na `MANIFEST_PARSED` / `loadedmetadata`, awaryjnie po 5 s | Pierwsze wrażenie to spinner, nie gotowy player; poster ładowany jako `background-image` w stylu inline oraz jako `poster` |
| Kolejność `Hls.isSupported()` → `canPlayType` (l. 162–170) | iOS 17.1+ i Safari desktop idą przez hls.js (ManagedMediaSource/MSE) | Safari pobiera 124 KB JS, choć potrafi odtworzyć HLS natywnie |
| `secureFetchScript` (l. 112–154) | Przy ograniczeniu domen: `fetch` do `get-embed-url` zaraz po wczytaniu, potem `v.src = d.url` | Edge function na ścieżce krytycznej. **Do sprawdzenia:** dla filmu Mux-ready funkcja zwraca podpisany URL pliku ze Storage i nadpisuje `v.src`, podczas gdy hls.js jest już podpięty do tego samego `<video>` — możliwy konflikt / odtwarzanie MP4 zamiast HLS |
| `get-embed-url` | Import `supabase-js` z `esm.sh`, 2 zapytania do bazy, `createSignedUrl(…, 14400)`, brak nagłówków cache | Każda odsłona = wywołanie funkcji + baza |
| Kontrolki: `mouseenter`/`mouseleave` (l. 285–286) | Pasek ma `opacity:0`, pokazuje się po najechaniu myszą | Na dotyku brak pewnego sposobu pokazania paska |
| Przyciski paska: `padding:4px` + ikona 16–18 px; pasek postępu `height:4px` | Cel dotykowy ok. 24–26 px, pasek 4 px | Poniżej zaleceń 44–48 px |
| Fullscreen: `w.requestFullscreen` / `w.webkitRequestFullscreen` na kontenerze (l. 265) | — | iPhone nie ma Fullscreen API dla dowolnych elementów — nic się nie dzieje |
| Pion: `max-height:80vh;max-width:50%` (l. 210) | Film 9:16 zajmuje najwyżej połowę szerokości | Na telefonie player jest zbyt mały |
| `aspect-ratio` na kontenerze (l. 209) | Rezerwuje miejsce | Dobrze — brak CLS. Zostawić. |
| `playsinline` na `<video>` | — | Dobrze. Zostawić. |

Drugi player, `BrandedVideoPlayer.tsx`, importuje `hls.js` statycznie (`import Hls from "hls.js"`) — to dotyczy aplikacji, nie embedu, ale dynamiczny import też by tam odciążył główny bundle.

---

## 2. Jak robią to inni

| Platforma | Forma embedu | Co ładuje od razu | Co leniwie | Placeholder / CLS |
|-----------|--------------|-------------------|------------|-------------------|
| **YouTube (standard)** | `<iframe>` | Cały player: ok. 500–540 KB [P] | — | `width`/`height` na iframe |
| **lite-youtube-embed** | Custom element | Poster + CSS + mały JS (fasada ~3 KB wobec 540 KB playera [P]); „ok. 224× szybciej" wg autora [P] | `preconnect` na `pointerover`, iframe na klik | Poster jako tło |
| **Vimeo** | `<iframe>` | Ok. 280 KB skompresowanego JS [W] | `loading="lazy"` na iframe; fasada `lite-vimeo-embed` | padding-top / aspect-ratio |
| **Wistia (Aurora)** | Web component `<wistia-player>` + 2 skrypty `async` (`player.js`, `embed/<id>.js` jako moduł) [P] | Loader + mała, rozmyta miniatura „swatch" w CSS, zanim element się zdefiniuje [P] | Media: domyślnie `preload="metadata"`, opcja `preload="none"` [P]; silnik ok. 240 KB [W] | `padding-top:56.25%` + `filter:blur(5px)` na `:not(:defined)` [P] |
| **Mux Player** | Web component / React | 626 KB raw / **170 KB gzip** [P] — dlatego Mux sam zaleca lazy | `@mux/mux-player-react/lazy`: `loading="viewport"` (domyślnie, IntersectionObserver) lub `"page"` [P] | `aspect-ratio` w stylu + placeholder blur (`@mux/blurup`) jako data URL w HTML [P] |
| **Cloudflare Stream** | `<iframe>` | Dokument playera; `preload` domyślnie `none`, ale „zawsze ładuje trochę metadanych" [P] | Media po play | Kontener `padding-top:56.25%`, iframe `position:absolute` [P] |
| **Bunny Stream** | `<iframe>` (`iframe.mediadelivery.net/embed/{lib}/{id}`) | Dokument playera | `loading="lazy"` na iframe, parametr `preload=true/false` [P] | padding-top + absolute [P] |

Wspólny wzorzec u wszystkich, którzy dbają o wydajność:

1. **Miejsce zarezerwowane w HTML** (aspect-ratio), zanim cokolwiek się pobierze.
2. **Lekki obraz natychmiast** (poster lub rozmyty placeholder), ciężki silnik później.
3. **Silnik odtwarzania ładowany asynchronicznie**, nigdy blokująco.
4. **Media dopiero po intencji użytkownika** (play, hover) albo najwyżej metadane.

Obecny snippet spełnia punkt 1, częściowo 2, nie spełnia 3 i 4.

---

## 3. Fasada vs autoload

### Trzy etapy (wzorzec z web.dev / Lighthouse) [P]

| Etap | Wyzwalacz | Co się dzieje |
|------|-----------|---------------|
| A. Wczytanie strony | — | Kontener z `aspect-ratio`, poster, przycisk play. Zero JS playera, zero wideo. |
| B. Rozgrzewka | `pointerover`, `touchstart`, `focus` albo wejście w viewport (IntersectionObserver) | `preconnect` do `stream.mux.com`, dynamiczne pobranie hls.js, ewentualnie sam manifest |
| C. Odtwarzanie | Klik / tap | `attachMedia` + `startLoad()` + `play()` w tym samym handlerze gestu |

### Warianty i kiedy który

| Wariant | TTFF po kliknięciu | Koszt dla strony hosta | Koszt transferu | Kiedy |
|---------|-------------------|------------------------|-----------------|-------|
| Pełny autoload (dziś) | najkrótszy | najwyższy: blokujący JS + segmenty | najwyższy | Nigdy jako domyślny |
| Fasada + rozgrzewka w viewport (JS + manifest, bez segmentów) | krótki: zostaje 1 segment | niski | niski | **Rekomendowany domyślny** [R] |
| Fasada + rozgrzewka na hover/touchstart | średni na mobile (brak hovera) | najniższy | najniższy | Strony z wieloma filmami |
| Czysty click-to-load | najdłuższy | zerowy | zerowy | Filmy głęboko pod zgięciem, tryb popover |

Pułapki fasady:

- **Autoplay po leniwym załadowaniu bywa zawodny** [P]. `play()` musi wyjść z handlera gestu. Na iOS gest to `touchend`, `click`, `doubleclick`, `keydown` [P]. Jeśli między tapnięciem a `play()` jest `await import(...)`, Safari może uznać, że gest wygasł — efekt „podwójnego tapnięcia". Obejście: wywołać `video.play()` synchronicznie w handlerze (nawet przed ustawieniem źródła; odrzuconą obietnicę zignorować) albo mieć silnik gotowy przed tapnięciem dzięki etapowi B. lite-youtube z tego powodu na iOS przygotowuje iframe zawczasu [P].
- Fasada musi wyglądać **identycznie** jak player po załadowaniu (ten sam poster, ten sam przycisk), żeby podmiana była niewidoczna.

### `preload`

| Wartość | Zachowanie przeglądarki (natywne `<video src>`) | Uwaga przy hls.js |
|---------|-------------------------------------------------|-------------------|
| `none` | Nic nie pobiera do play | hls.js **ignoruje** atrybut; decyduje `autoStartLoad` |
| `metadata` | Nagłówki / wymiary / długość | j.w.; odpowiednik: `autoStartLoad:false` + `loadSource()` (sam manifest) |
| `auto` | Może pobrać dużo | odpowiednik: `autoStartLoad:true` (dziś) |

Wniosek: przy hls.js atrybut `preload="auto"` nic nie daje poza Safari z natywnym HLS, gdzie faktycznie uruchamia pobieranie. Ustawić `preload="none"` (z posterem) lub `metadata` i sterować ładowaniem przez `autoStartLoad:false` + `hls.startLoad()` [R].

### Poster i LCP

- Poster `<video>` jest kandydatem LCP; od Chrome 116 także pierwsza klatka wideo. Liczy się to, co pojawi się wcześniej [P/W].
- Atrybut `poster` nie przyjmuje `fetchpriority`. Gdy player jest nad zgięciem: `<link rel="preload" as="image" fetchpriority="high" href="…">` [P/W]. W snippetcie osadzanym w `<body>` prościej: zamiast `poster` użyć zwykłego `<img fetchpriority="high" decoding="async">` jako warstwy fasady [R].
- Przykład pomiarowy: LCP 1,55 s → 1,23 s po dodaniu postera → 1,20 s po preload z wysokim priorytetem [W, DebugBear].
- Poster musi mieć **te same proporcje** co wideo; `object-fit:cover` jako zabezpieczenie [W].
- Player poniżej zgięcia: `loading="lazy"` na obrazku fasady.

### `loading="lazy"` i IntersectionObserver

- `loading="lazy"` działa tylko na `<iframe>` i `<img>` — nie na `<script>`, `<video>` ani web componentach [P/W]. Wsparcie iframe: Chrome 77+, Edge 79+, Firefox 121+, Safari 16.4+ [P].
- Oszczędność dla YouTube ok. 500 KB na starcie; mediana oszczędności danych w sieci 2–3% [P].
- Dla skryptu inline odpowiednikiem jest IntersectionObserver z `rootMargin` rzędu `200px–400px` [R].

---

## 4. Start HLS

### hls.js — rozmiar (własny pomiar z jsDelivr, 2026-12-17) [P]

| Build | Raw | gzip | brotli |
|-------|-----|------|--------|
| `hls.min.js` 1.5.7 (używany) | 412 KB | **124 KB** | 103 KB |
| `hls.light.min.js` 1.5.7 | 296 KB | **90 KB** | 76 KB |
| `hls.min.js` 1.7.5 (latest) | 625 KB | 191 KB | 155 KB |
| `hls.light.min.js` 1.7.5 | 389 KB | 121 KB | 101 KB |

- Build light pomija m.in. alternatywne ścieżki audio, napisy, CMCD, EME/DRM. **Przed przejściem sprawdzić manifest Mux**: jeśli zawiera osobne renditions audio (`#EXT-X-MEDIA:TYPE=AUDIO`), light ich nie odtworzy. Oszczędność ok. 34 KB gzip — przydatna, ale drugorzędna wobec odroczenia ładowania.
- Aktualizacja 1.5.7 → 1.7.x **zwiększa** bundle o ok. 54%. Aktualizować dla poprawek, nie dla szybkości.
- jsDelivr dla przypiętej wersji (`@1.5.7`): `Cache-Control: public, max-age=31536000, immutable`; dla zakresu (`@1`): `max-age=604800` [P, pomiar]. Przypinać dokładną wersję.
- Parsowanie i wykonanie JS playera to ok. 250–500 ms opóźnienia startu na słabszych urządzeniach [W].

### hls.js — konfiguracja

Wartości domyślne z `docs/API.md` [P]; kolumna „propozycja" to [R].

| Opcja | Domyślnie | Propozycja dla embedu VOD | Uzasadnienie |
|-------|-----------|---------------------------|--------------|
| `autoStartLoad` | `true` | **`false`**, a `hls.startLoad()` przy play/rozgrzewce | Nie pobierać segmentów bez intencji |
| `startLevel` | `undefined` (pierwszy wariant z manifestu) | **`-1`** (zostaje) | Auto wybór na podstawie estymaty |
| `testBandwidth` | `true` | `true` | Przy `startLevel:-1` pierwszy fragment idzie z najniższego poziomu jako sonda — najszybsza pierwsza klatka, kosztem krótkiego startu w niskiej jakości |
| `abrEwmaDefaultEstimate` | `500000` (0,5 Mb/s) | `1000000–3000000` tylko, jeśli pomiary pokażą zbyt długi start w niskiej jakości | Zbyt wysoka wartość wydłuża start na słabym łączu |
| `abrEwmaDefaultEstimateMax` | `5000000` | bez zmian | — |
| `capLevelToPlayerSize` | `false` | **`true`** | Nie pobiera 1080p do okienka 400 px; uwzględnia `devicePixelRatio` |
| `maxDevicePixelRatio` | `Infinity` | `2` | Telefony z DPR 3 nie potrzebują 1080p+ w małym embedzie |
| `maxBufferLength` | `30` s | `10–15` s | Mniej zmarnowanego transferu przy porzuceniu |
| `maxMaxBufferLength` | `600` s | `30–60` s | j.w. |
| `maxBufferSize` | 60 MB | `20–30 MB` | Pamięć na mobile |
| `backBufferLength` | `Infinity` | `30` | Pamięć przy długich filmach |
| `startFragPrefetch` | `false` | `true` **tylko** w etapie rozgrzewki | Pobiera fragment startowy przed podpięciem `<video>` |
| `lowLatencyMode` | `true` | `false` | Dotyczy live LL-HLS; dla VOD bez znaczenia |
| `enableWorker` | `true` | `true` | Demuks poza głównym wątkiem → lepszy INP |
| `capLevelOnFPSDrop` | `false` | `true` (opcjonalnie) | Słabe telefony |
| `manifestLoadPolicy` | timeout 20 s | rozważyć 8–10 s + szybki retry | Szybszy komunikat błędu |

Kolejność wywołań: `attachMedia()` przed `loadSource()` jest poprawna i minimalnie szybsza; obecna kolejność odwrotna też działa.

### Safari / iOS

- hls.js działa wszędzie tam, gdzie jest MSE lub ManagedMediaSource: Chrome, Edge, Firefox, Safari desktop, iPadOS oraz **iPhone od iOS 17.1** (hls.js ≥ 1.5.0) [P/W]. Starsze iPhone'y mają wyłącznie natywny HLS — fallback `canPlayType('application/vnd.apple.mpegurl')` jest obowiązkowy.
- Dwa podejścia:

| Podejście | Zalety | Wady |
|-----------|--------|------|
| Najpierw hls.js (dziś) | Jednolite ABR, przełącznik jakości, telemetria | 124 KB JS także na Safari; z MMS zalecane `video.disableRemotePlayback = true`, co wyłącza AirPlay [W] |
| **Najpierw natywny HLS na Safari** | 0 KB JS, najszybszy start, AirPlay, natywny fullscreen | Brak ręcznego wyboru jakości (menu 720p/480p trzeba ukryć) |

Dla celu „ładuje się od razu" lepsze jest drugie podejście [R]: sprawdzać `canPlayType` **przed** pobraniem hls.js, a hls.js ładować dynamicznie tylko dla pozostałych przeglądarek.

### Mux

| Element | Wartości | Zastosowanie |
|---------|----------|--------------|
| `max_resolution` | `270p`…`2160p` [P] | Małe embedy: `720p` ogranicza manifest i koszt delivery |
| `min_resolution` | `270p`…`2160p` [P] | Tylko dla treści, gdzie liczy się czytelność (screencasty); wydłuża start na słabym łączu |
| `rendition_order` | jedyna wartość `desc`; domyślnie Mux ustawia jako pierwszy wariant ze środka drabinki [P] | **Nie używać `desc`** — „zwiększony czas startu" na wolnych łączach [P]. Ma znaczenie głównie dla natywnego HLS, który startuje od pierwszego wariantu |
| `redundant_streams` | `true`/`false`, domyślnie `false` [P] | Zapasowe CDN w manifeście; odporność, nie szybkość |
| Miniatura | `https://image.mux.com/{ID}/thumbnail.{jpg\|png\|webp}?width=&height=&time=&fit_mode=` [P] | Poster w rozmiarze kontenera, WebP |
| Animacja | `https://image.mux.com/{ID}/animated.{gif\|webp}` — do 640 px, do 10 s, domyślnie 15 fps [P] | Podgląd na hover / tryb email |
| Storyboard | `https://image.mux.com/{ID}/storyboard.{vtt\|json\|jpg}` | Podgląd przy przewijaniu; ładować dopiero po pierwszym play |
| Limit miniatur | 1 miniatura na 10 s długości; dla filmów < 100 s maks. 10 [P] | Ustalić 2–3 stałe szerokości, nie generować dowolnych |
| Public vs signed | Modyfikatory: w URL (public) lub jako claimy w JWT (signed) [P] | Public: zero dodatkowych zapytań, w pełni cache'owalne. Signed: token trzeba wygenerować po stronie serwera → dodatkowy round-trip |

Uwaga o bezpieczeństwie: przy **publicznym** playback ID sprawdzanie domeny w `get-embed-url` nie chroni strumienia — `stream.mux.com/<id>.m3u8` jest dostępny dla każdego, kto zna ID. Realne ograniczenie domen to signed playback + Playback Restrictions (referrer) po stronie Mux.

Proponowane szerokości postera [R]: 640 px (telefon), 960 px, 1280 px (desktop), wybierane wg szerokości kontenera × DPR (maks. 2). Dziś miniatury pochodzą z Supabase Storage (`thumbnail_url`) w jednym rozmiarze.

### `preconnect` / `dns-prefetch`

- `<link rel="preconnect" href="https://stream.mux.com">` oszczędza DNS + TCP + TLS (zwykle 100–300 ms na łączu mobilnym) dla **manifestu**. Segmenty idą z innych hostów CDN podanych w manifeście, więc tego połączenia nie da się rozgrzać z góry.
- `preconnect` do `image.mux.com` ma sens tylko, gdy poster jest stamtąd i jest nad zgięciem.
- Wstawiać dynamicznie w etapie B (hover/touchstart/viewport), nie statycznie na każdą odsłonę — nieużyte połączenia przeglądarka zamyka po ok. 10 s, a strona hosta traci zasoby [R].
- `dns-prefetch` jako tańszy fallback.

---

## 5. Iframe vs skrypt inline

| Kryterium | Wklejony HTML+JS (dziś) | Loader `<script async>` + `<div>` | `<iframe>` |
|-----------|-------------------------|-----------------------------------|------------|
| Izolacja CSS | Brak — style hosta mogą zepsuć player (stąd wszystko w `style=""`) | Możliwa przez Shadow DOM | Pełna |
| Izolacja JS / bezpieczeństwo | Kod działa w kontekście strony klienta; globalne `window['hls_…']` | j.w. | Pełna (osobny origin); można dodać `sandbox` |
| Działa w CMS / React | Często nie: edytory wycinają `<script>`, a skrypty wstawione przez `innerHTML` się nie wykonują | Zwykle tak | **Zawsze** |
| Aktualizacje bez ponownego wklejania | **Nie** | Tak | Tak |
| Cache | Brak (kod jest częścią HTML klienta) | Loader krótko, chunki `immutable` | Dokument krótko, assety `immutable` |
| Koszt startu | Brak dodatkowego dokumentu | 1 mały request | Dodatkowa nawigacja (dokument + własne zasoby), osobny proces |
| Lazy-load natywny | Nie | Nie (trzeba IntersectionObserver) | `loading="lazy"` |
| CLS | `aspect-ratio` na kontenerze | j.w. | `aspect-ratio` lub `width`/`height` na iframe |
| Autoplay | Polityka strony hosta | j.w. | Wymaga `allow="autoplay"` na cross-origin iframe [P] |
| Fullscreen | API strony hosta | j.w. | Wymaga `allow="fullscreen"` / `allowfullscreen` |
| Ograniczenie domen | Tylko przez serwer (edge function) | j.w. | Nagłówek CSP `frame-ancestors` na dokumencie playera — zero dodatkowych zapytań |
| Pomiar wpływu na hosta | JS obciąża główny wątek hosta (INP) | j.w. | Praca playera poza głównym dokumentem |

Rekomendacja [R]:

- **Docelowo dwa formaty**: iframe jako domyślny (odporność, izolacja, aktualizacje) i loader `<script async>` dla klientów, którzy potrzebują integracji ze stroną. Oba oparte o ten sam kod playera hostowany u nas.
- **Krótkoterminowo** (bez zmiany architektury): poprawić generowany snippet wg punktów 1–7 z TL;DR.
- Uwaga: Supabase Edge Functions nie nadają się do serwowania dokumentu HTML playera (na domyślnej domenie HTML jest zwracany jako tekst) — stronę `embed.html` trzymać na hostingu aplikacji.

---

## 6. Responsywność i mobile

### Layout bez CLS

```css
.wrap { position: relative; width: 100%; aspect-ratio: 16 / 9; background: #000; }
.wrap > video, .wrap > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
```

- `aspect-ratio` jest wspierane we wszystkich aktualnych przeglądarkach; fallback `padding-top` (56,25% dla 16:9, 177,78% dla 9:16) stosują nadal Wistia, Cloudflare i Bunny [P].
- Pion 9:16 [R]: zamiast `max-width:50%` użyć `max-height: min(80vh, 80svh); width: auto; margin-inline: auto;` — na telefonie pełna szerokość ograniczona wysokością ekranu, na desktopie wąska kolumna. `svh` uwzględnia paski przeglądarki mobilnej.
- Nic w playerze nie może zmieniać wysokości kontenera po załadowaniu (komunikaty błędów, pasek) — wszystko jako nakładki `position:absolute`.

### Autoplay

| Platforma | Wyciszony autoplay | Autoplay z dźwiękiem |
|-----------|--------------------|----------------------|
| iOS Safari | Dozwolony dla `muted` lub bez ścieżki audio; `<video autoplay>` startuje dopiero, gdy jest widoczny, i pauzuje po zniknięciu z ekranu; wymaga `playsinline` na iPhone [P] | Tylko po geście; odciszenie bez gestu pauzuje wideo [P] |
| Chrome Android | Zawsze dozwolony [P] | Po interakcji z domeną lub dla PWA; MEI nie działa na mobile [P] |
| Chrome desktop | Zawsze dozwolony [P] | Po interakcji lub przy wysokim Media Engagement Index (odtwarzanie > 7 s z dźwiękiem, wideo > 200×140 px) [P] |
| Cross-origin iframe | Wymaga `allow="autoplay"`, inaczej `play()` odrzuca `NotAllowedError` [P] | j.w. |

Projekt używa osobnego `<audio>` dla ścieżki dźwiękowej: oba `play()` (wideo i audio) muszą wyjść z tego samego handlera gestu — po `await` iOS może odrzucić audio.

### Fullscreen

| Urządzenie | Działające API |
|------------|----------------|
| Desktop, Android | `element.requestFullscreen()` na kontenerze (własne kontrolki zostają) |
| iPad | `webkitRequestFullscreen()` na elemencie |
| **iPhone** | Brak Fullscreen API dla elementów; tylko `video.webkitEnterFullscreen()` — natywny player systemowy, bez własnych kontrolek i brandingu [W, wiele zgodnych zgłoszeń] |

Kolejność prób [R]: `w.requestFullscreen` → `w.webkitRequestFullscreen` → `v.webkitEnterFullscreen`. Dla osobnej ścieżki `<audio>` sprawdzić, czy synchronizacja działa w natywnym fullscreen iPhone'a.

### Dotyk

- Minimalny cel dotykowy: 24×24 px (WCAG 2.2, kryterium 2.5.8, poziom AA); zalecane 44×44 pt (Apple HIG) i 48×48 dp (Material). Dla przycisków paska: `min-width:44px; min-height:44px` z ikoną 18–20 px w środku.
- Pasek postępu: widoczna linia 4 px może zostać, ale obszar trafienia ≥ 24–44 px wysokości (padding lub pseudo-element); obsługa przeciągania przez Pointer Events, `touch-action:none` na pasku.
- Kontrolki: pokazywać po tapnięciu w wideo i chować po ok. 3 s; logika `mouseenter` tylko dla `@media (hover:hover)`.
- Suwak głośności ukryć na dotyku (iOS i tak ignoruje `video.volume`); zostawić sam przycisk wyciszenia.
- Menu prędkości/jakości: pozycje ≥ 44 px wysokości, zamykanie tapnięciem poza menu.
- Przyciski ±15 s są 44×44 px — w porządku, ale dziś widoczne tylko na hover.

---

## 7. Metryki i pomiar

### Cele

| Metryka | Co mierzy | Cel | Źródło progu |
|---------|-----------|-----|--------------|
| LCP (strona hosta) | Największy element, często poster | ≤ 2,5 s (p75) | Core Web Vitals [P] |
| CLS | Przesunięcia układu | ≤ 0,1; wkład embedu = 0 | Core Web Vitals [P] |
| INP | Reakcja na interakcję | ≤ 200 ms (p75) | Core Web Vitals [P] |
| JS embedu przy wczytaniu strony | Bajty przed interakcją | ≤ 5–10 KB gzip, 0 blokujących skryptów | [R], wzorem fasad (< 4 KB) [W] |
| Poster | Rozmiar pliku | ≤ 50–100 KB (WebP, szerokość kontenera) | [R] |
| TTFF / Video Startup Time | Od polecenia play do pierwszej klatki | p50 ≤ 1–2 s, p95 ≤ 4 s; < 1 s = bardzo dobrze | [W] (Mux, Conviva, Bitmovin wg opracowań) |
| Próg porzuceń | — | Widzowie odchodzą już po ok. 2 s czekania | [P, Mux Data] |
| Rebuffering | Udział czasu buforowania | < 1% czasu oglądania | [W] |

Definicje Mux Data [P]: *Video Startup Time* — od polecenia play do pierwszej klatki; *Player Startup Time* — od inicjalizacji playera do gotowości; *Page Load Time* — od żądania strony do inicjalizacji playera; *Aggregate Startup Time* — suma trzech.

### Jak mierzyć

| Narzędzie | Co daje |
|-----------|---------|
| Lighthouse (mobile, Slow 4G, 4× CPU) | LCP, CLS, TBT strony testowej z embedem; audyty „third-party code" i „lazy load third-party resources with facades" |
| WebPageTest | Waterfall: czy hls.js blokuje parser, kiedy rusza manifest i segmenty, film porównawczy przed/po |
| Chrome DevTools → Performance + Network (throttling) | Długie zadania, kolejność zapytań, bajty przed interakcją |
| `PerformanceObserver` | `largest-contentful-paint`, `layout-shift`, `event` (INP), `resource` (czasy hls.js, manifestu, `get-embed-url`) |
| Zdarzenia hls.js | `MANIFEST_LOADING` → `MANIFEST_PARSED` → `LEVEL_LOADED` → `FRAG_LOADED` → `FRAG_BUFFERED`; `hls.bandwidthEstimate`; `ERROR` |
| Zdarzenia `<video>` | `loadstart`, `loadedmetadata`, `canplay`, `playing`, `waiting`, `stalled`; `requestVideoFrameCallback` dla dokładnej pierwszej klatki |
| Mux Data (`mux-embed` dla hls.js) | Gotowe percentyle startup time i rebufferingu z prawdziwych odsłon |

Minimalny pomiar TTFF:

```js
var t0;
playBtn.addEventListener('click', function () { t0 = performance.now(); });
video.addEventListener('playing', function once() {
  video.removeEventListener('playing', once);
  var ttff = performance.now() - t0;   // ms od kliknięcia do odtwarzania
  // wysłać np. navigator.sendBeacon(...)
});
```

Scenariusze do porównania przed/po: desktop kabel; telefon średniej klasy na Slow 4G; iPhone Safari (natywny HLS); player nad zgięciem i pod zgięciem; 16:9 i 9:16; z ograniczeniem domen i bez.

---

## 8. CDN, cache, edge function

### Cache skryptów i zasobów

| Zasób | Zalecany `Cache-Control` | Uwagi |
|-------|--------------------------|-------|
| hls.js z jsDelivr, przypięta wersja | już jest `max-age=31536000, immutable` [P] | Nie używać `@latest` ani zakresów (`@1` → tylko 7 dni) |
| Loader `embed.js` (stały URL) | `public, max-age=300–3600, stale-while-revalidate=86400` | Krótko, żeby poprawki docierały; SWR, żeby nigdy nie blokować [R] |
| Chunki playera z hashem w nazwie | `public, max-age=31536000, immutable` | Loader wskazuje aktualny hash [R] |
| Dokument iframe `embed.html` | `public, max-age=60–300, stale-while-revalidate=3600` | [R] |
| Poster z `image.mux.com` | zarządza Mux | Stałe URL-e (te same parametry) = trafienia w cache |
| Poster / plik z Supabase Storage | ustawić `cacheControl` przy uploadzie (np. `31536000` dla niezmiennych plików) | Sprawdzić obecną wartość nagłówka na produkcji |
| Manifest i segmenty Mux | zarządza Mux | Publiczne playback ID są w pełni cache'owalne na CDN |

Własny CDN dla hls.js zamiast jsDelivr: od czasu partycjonowania cache w przeglądarkach współdzielony CDN nie daje „darmowego" trafienia między witrynami, więc hostowanie hls.js obok loadera (jedno połączenie zamiast dwóch) jest równie dobre lub lepsze [R].

### Edge function `get-embed-url`

Dane Supabase po zmianach z 2025 r. [P]:

| Miara zimnego startu | Przed | Po |
|----------------------|-------|-----|
| Średnia | 870 ms | 42 ms |
| P95 | 8 502 ms | 86 ms |
| P99 | 15 069 ms | 460 ms |
| Najgorszy przypadek | 24 300 ms | 1 630 ms |
| Skoki > 1 s | 47% | 4% |

Opracowania wtórne podają dla świeżego wywołania 200–800 ms zależnie od importów [W]. Do tego dochodzi czas samej funkcji: 2 zapytania do bazy + podpisanie URL.

Jak zdjąć ją ze ścieżki krytycznej [R]:

1. **Film Mux-ready + publiczne playback ID**: start nie wymaga funkcji w ogóle. Snippet zna `playbackId`; poster i manifest ładują się bezpośrednio.
2. **Jeśli sprawdzenie domeny ma zostać**: wywołać je równolegle z rozgrzewką (etap B), nie blokować nim wyświetlenia fasady; wynik potrzebny dopiero przy play.
3. **Cache odpowiedzi w przeglądarce**: podpisany URL żyje 4 h (`14400`), więc wynik można trzymać w `sessionStorage` z zapasem (np. 3 h) — kolejne odsłony bez wywołania.
4. **Odchudzić funkcję**: import `supabase-js` z `esm.sh` zastąpić specyfikatorem `npm:`/`jsr:` z przypiętą wersją albo bezpośrednim `fetch` do PostgREST; połączyć dwa zapytania w jedno (join lub RPC).
5. **Żądanie „proste" zamiast preflightu**: dziś `POST` z `Content-Type: application/json` i nagłówkiem `apikey` wymusza dodatkowe zapytanie `OPTIONS` (pełny round-trip przed właściwym). `GET` z parametrami w URL nie wymaga preflightu — pod warunkiem, że funkcja nie potrzebuje nagłówka `apikey` (konfiguracja `verify_jwt`).
6. **Docelowo**: ograniczenie domen przez Mux (signed playback + Playback Restrictions) albo CSP `frame-ancestors` na dokumencie iframe — bez własnej funkcji na ścieżce odtwarzania.
7. Sztuczne „podgrzewanie" funkcji cronem nie jest potrzebne przy obecnych czasach zimnego startu; lepiej usunąć zależność.

---

## 9. Tryby embedu — uwagi

| Tryb | Główna rekomendacja |
|------|---------------------|
| Inline | Fasada + rozgrzewka w viewport; poster jako `<img>`; hls.js dynamicznie |
| Popover | Czysty click-to-load: na stronie tylko miniatura/przycisk; silnik i media po otwarciu. Rozgrzewka na `pointerover`/`touchstart` |
| Email | Wideo nie odtwarza się w klientach poczty: statyczna miniatura z nałożonym przyciskiem play jako link; ewentualnie `animated.gif` z Mux (maks. 640 px, 10 s). Zawsze `width`/`height` w HTML |
| LLM / transkrypt | Tekst renderować od razu w HTML; player obok jako fasada — tekst nie może czekać na wideo |

---

## 10. Sugerowana kolejność wdrożenia

| Faza | Zakres | Oczekiwany efekt |
|------|--------|------------------|
| 1 — szybkie poprawki snippetu | Usunąć spinner z pierwszego widoku; `async`/dynamiczny hls.js; `autoStartLoad:false`; `preload="none"`; natywny HLS na Safari przed hls.js; `capLevelToPlayerSize`; bufor 10–15 s | Zero blokowania strony hosta, zero transferu wideo bez intencji |
| 2 — mobile | Kontrolki na dotyk, cele 44 px, fullscreen iPhone, pion 9:16, obsługa przeciągania paska | Player używalny na telefonie |
| 3 — poster i sieć | Poster WebP z `image.mux.com` w 2–3 szerokościach; `preconnect` w rozgrzewce; edge function poza ścieżką krytyczną + cache w `sessionStorage` | Szybszy LCP, krótszy TTFF |
| 4 — pomiar | TTFF + zdarzenia hls.js + ewentualnie Mux Data; strona testowa pod Lighthouse/WebPageTest | Liczby przed/po |
| 5 — architektura | Loader `embed.js` i/lub iframe hostowane u nas; wersjonowanie; Shadow DOM; ograniczenie domen po stronie Mux | Aktualizacje bez ponownego wklejania, izolacja |

Wyjaśnić przed fazą 1: (a) czy przy ograniczeniu domen i filmie Mux-ready `get-embed-url` faktycznie nadpisuje źródło HLS adresem MP4; (b) czy manifesty Mux w tym projekcie mają osobne renditions audio (decyduje o build light).

---

## Źródła

Dokumentacja i repozytoria (pierwotne):

- hls.js API (opcje i wartości domyślne): https://github.com/video-dev/hls.js/blob/master/docs/API.md
- hls.js — repozytorium, buildy, wsparcie MMS od 1.5.0: https://github.com/video-dev/hls.js/ , https://github.com/video-dev/hls.js/releases/tag/v1.5.0
- hls.js na jsDelivr (pomiar rozmiarów i nagłówków, 2026-12-17): https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js , https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.light.min.js
- Mux — lazy-loading Mux Player: https://www.mux.com/docs/guides/player-lazy-loading
- Mux — How we made Mux Player's loading feel great (626 KB / 170 KB gzip): https://www.mux.com/blog/mux-player-lazy-loading-with-blurhash
- Mux — Control playback resolution: https://www.mux.com/docs/guides/control-playback-resolution
- Mux — Modify playback behavior: https://www.mux.com/docs/guides/modify-playback-behavior
- Mux — min_resolution i rendition_order: https://www.mux.com/blog/more-tools-to-control-playback-behavior-min-resolution-and-rendition-order
- Mux — Get images from a video: https://www.mux.com/docs/guides/get-images-from-a-video
- Mux — Startup time metrics: https://www.mux.com/docs/guides/data-startup-time-metric
- Mux — Monitor HLS.js (Mux Data): https://www.mux.com/docs/guides/monitor-hls-js
- Mux Player — referencja atrybutów: https://github.com/muxinc/elements/blob/main/packages/mux-player/REFERENCE.md
- web.dev — Best practices for third-party embeds: https://web.dev/articles/embed-best-practices
- web.dev — iframe lazy-loading: https://web.dev/articles/iframe-lazy-loading
- web.dev — Video performance: https://web.dev/learn/performance/video-performance
- web.dev — Lazy loading video: https://web.dev/articles/lazy-loading-video
- web.dev — Web Vitals (progi): https://web.dev/articles/vitals
- Chrome / Lighthouse — Third-party facades: https://developer.chrome.com/docs/lighthouse/performance/third-party-facades
- Chrome — Autoplay policy: https://developer.chrome.com/blog/autoplay
- WebKit — New video policies for iOS: https://webkit.org/blog/6784/new-video-policies-for-ios/
- lite-youtube-embed: https://github.com/paulirish/lite-youtube-embed
- Wistia — Aurora Player quick start: https://docs.wistia.com/docs/player-quick-start
- Wistia — multiple embeds: https://docs.wistia.com/docs/quick-guide-working-with-multiple-embeds
- Cloudflare Stream — Stream Player: https://developers.cloudflare.com/stream/viewing-videos/using-the-stream-player/
- Bunny Stream — Embedding: https://docs.bunny.net/stream/embedding
- Supabase — Persistent storage and 97% faster cold starts: https://supabase.com/blog/persistent-storage-for-faster-edge-functions
- WCAG 2.2 — Target Size (Minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- Apple Developer Forums — Fullscreen API na iOS: https://developer.apple.com/forums/thread/133248

Opracowania wtórne (liczby orientacyjne):

- DebugBear — Optimize LCP for video elements: https://www.debugbear.com/blog/optimize-video-lcp
- Gumlet — Embed video without slowing down your website (rozmiary playerów Vimeo/Wistia): https://www.gumlet.com/learn/embed-video-without-slowing-down-website/
- WebPerfClinic — Third-party facades and LCP (2026): https://webperfclinic.com/article/third-party-facades-lcp-embeds-2026
- Frontend Masters — Performance-optimized video embeds with zero JavaScript: https://frontendmasters.com/blog/performance-optimized-video-embeds-with-zero-javascript/
- Fora Soft — Video startup time (progi): https://www.forasoft.com/learn/video-streaming/glossary/terms-streaming/startup-time
- Fora Soft — hls.js guide 2026: https://www.forasoft.com/learn/video-streaming/articles-streaming/hls-js-deep-dive
- DEV — HLS przez Managed Media Source na iPhone: https://dev.to/masonwritescode/playing-hls-through-managed-media-source-on-iphone-with-hlsjs-3cn8
- BlazingCDN — hls.js guide: https://blog.blazingcdn.com/en-us/hls-js-guide-playing-hls-streams-in-the-browser
- Heart Internet — performance review of JS players (koszt parsowania 250–500 ms): https://www.heartinternet.uk/blog/streaming-video-on-the-web-a-performance-review-of-popular-javascript-players/
- Vuetify PR — fallback fullscreen na iPhone: https://github.com/vuetifyjs/vuetify/pull/23357
- WebVerse Arena — Supabase Edge Functions production guide 2026: https://www.webversearena.com/blog/supabase-edge-functions-production-guide-2026
