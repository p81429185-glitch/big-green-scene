# Embed playera — testy UX i wydajności w prawdziwej przeglądarce

> Stan na 2026-12-17. Testowany kod: `src/lib/embed/generatePlayerCode.ts` + `src/lib/embed/playerRuntime.ts` (snippet wygenerowany przez `docs/embed/test-page/generate.mjs` i mój pomocniczy `ux-generate.mjs`).
> Przeglądarka: Chrome 159 (Windows 11) sterowany przez chrome-devtools MCP, własne karty w izolowanych kontekstach. Dane zastępcze: publiczne demo Mux (2:14, poziomy 270/360/540/720/1080p), bramka `get-embed-url` mockowana przez `serve.mjs`.
> Kod produkcyjny i generator nie były zmieniane. Nic nie zostało zacommitowane. Serwer testowy (port 4610) i moje karty są zamknięte.

---

## 1. TL;DR

**Ocena: 7/10.** Model ładowania działa zgodnie z planem i jest dużym krokiem naprzód. Do „idealnego” UX brakuje głównie czterech rzeczy: startu na wolnej sieci, wyglądu kontrolek na telefonie, obsługi klawiaturą i kilku przypadków brzegowych układu.

Co działa dobrze (zmierzone):

- **Przed kliknięciem ładuje się tylko poster.** Embed poniżej ekranu: 1 request (poster). Embed przy ekranie: poster + hls.js (103 KB) + manifest (2,9 KB). **Zero segmentów wideo** we wszystkich wariantach Mux.
- **Poster jest elementem LCP i pojawia się szybko:** 0,08–0,24 s na desktopie, 0,62 s na Fast 4G, 1,34–1,58 s na Slow 4G (telefon, CPU 4×).
- **CLS embedu = 0** na każdym urządzeniu i w każdym układzie.
- **Brak poziomego scrolla** w żadnym z testowanych układów (200–3440 px, tryb stały 640 na ekranie 360 px).
- **Logika dotyku jest poprawna:** tapnięcie przy ukrytych kontrolkach tylko je pokazuje, ukrywanie po 3 s, menu nie znika samo, tapnięcie poza menu nie pauzuje filmu.
- **Odporność:** offline w trakcie oglądania → spinner → komunikat → po powrocie sieci samoczynne wznowienie w tym samym miejscu (ok. 1 s). Zablokowany CDN hls.js → fallback do MP4. Zły playback ID → MP4 albo czytelny komunikat.
- **Dual audio:** rozjazd ≤ 0,04 s po play, pauzie, skipie, zmianie prędkości, przewinięciu i rebufferze.
- **Konsola:** zero błędów i ostrzeżeń z embedu (jedyne wpisy to 403 z bramki w scenariuszu odmowy i 404 favicony strony testowej).

Najważniejsze problemy:

1. **Start na wolnej sieci nie mieści się w celu:** 3,6–3,9 s na Slow 4G / 3G (cel ≤ 2,5 s), 5,1 s przy kliknięciu zaraz po wczytaniu strony (U1).
2. **Na telefonie pasek kontrolek to nieprzezroczysty zielony blok zasłaniający 30–37% kadru**, a w wąskich kontenerach do 53%; duży przycisk ▶ nachodzi na pasek (U2).
3. **Player znika (0×0 px) w kontenerze bez własnej szerokości**, np. w elemencie flex — bez żadnego komunikatu (U3).
4. **Klawiatura:** menu potrafi otworzyć się niewidoczne, fokus ląduje na niewidocznych przyciskach, kontrolki chowają się spod fokusu albo nie chowają wcale (U4–U6).
5. **Lighthouse mobile: 65–85 pkt** dla strony z embedem wobec 96–100 dla tej samej strony bez embedu (U11). Wynik jest niestabilny i wymaga potwierdzenia na prawdziwym telefonie.

Nie sprawdziłem: prawdziwego iPhone’a/Safari, prawdziwego dotyku, Firefoksa, dialogu `EmbedDialog.tsx` w aplikacji ani produkcyjnej bramki (szczegóły w sekcji 6).

---

## 2. Środowisko i metoda

| Element | Jak |
|---|---|
| Strony testowe | `index.html` (10 wariantów) oraz moje `ux-*.html` — po jednym scenariuszu na stronę, generowane przez `docs/embed/test-page/ux-generate.mjs` z aktualnego generatora |
| Urządzenia (emulacja) | iPhone SE 375×667 @2, iPhone 15 393×852 @3 (UA iOS), Pixel 7 412×915 @2,625, Android 360×740 @3, telefon poziomo 667×375, desktop 1440×900 @1, ultrawide 3440×1440 |
| Sieć | bez throttlingu, Fast 4G, Slow 4G, Fast 3G („3G”), Offline — profile DevTools; każdy pomiar TTFF w świeżym kontekście (zimny cache) |
| CPU | telefony: spowolnienie 4× |
| Pomiary | `PerformanceObserver` (LCP, layout-shift, longtask), Resource Timing, zdarzenia `<video>`/`<audio>`, trace DevTools, Lighthouse (MCP: a11y/best practices; CLI 12.8 headless: wydajność, 4 przebiegi mobile + 1 desktop + 3 przebiegi strony kontrolnej bez embedu) |
| Rozmiary plików | `curl` |

Ograniczenia metody, które wpływają na interpretację wyników:

- **Dotyk jest syntetyczny.** Kliknięcie z MCP ma `pointerType: "mouse"` nawet w emulacji dotyku, więc sekwencje dotykowe wysyłałem jako `PointerEvent` z `pointerType: "touch"` z JS. Logika jest sprawdzona, fizyczne gesty nie.
- **Chrome na tej maszynie raportuje `navigator.connection.downlink` = 1,5–1,75 Mb/s** także bez throttlingu. Dlatego we wszystkich przebiegach player startował od 270p. Osobny przebieg z wymuszonym `downlink = 10` pokazuje zachowanie na „szybkim” łączu.
- **Zakładka `localhost` miała w tym profilu zoom 200%**, co psuło emulację. Od tego momentu testowałem przez `http://127.0.0.1:4610`.
- Zrzut ekranu z MCP przesuwa kursor poza player, więc stany „hover” na desktopie robiłem przez fokus.

---

## 3. Metryki — cel vs zmierzone

Cele z `02-plan-i-testy.md`, sekcja 5.1 (kolumna „po Fazie 0”).

### 3.1 Ładowanie strony

| Metryka | Cel | Desktop 1440, bez throttlingu | Pixel 7, Fast 4G, CPU 4× | Pixel 7, Slow 4G, CPU 4× | Pixel 7, 3G, CPU 4× | Wynik |
|---|---|---|---|---|---|---|
| Element LCP | poster | `IMG.bgs-ps` | `IMG.bgs-ps` | `IMG.bgs-ps` | `IMG.bgs-ps` | OK |
| LCP (DevTools, obserwowany) | ≤ 2,5 s | 0,08–0,24 s | 0,62 s | 1,34–1,58 s | 1,48 s | OK |
| Czas do postera | ≤ 1,5 s na Slow 4G | — | — | 1,34–1,58 s | — | na granicy |
| CLS embedu | ≤ 0,02 | 0 | 0 | 0 | 0 | OK |
| Requesty embedu przed interakcją (nad linią zgięcia) | ≤ 3 | 3 | 3 | 3 | 3 | OK |
| Requesty embedu poniżej linii zgięcia | ≤ 3 | 1 (sam poster) | — | — | — | OK |
| Segmenty wideo przed kliknięciem | 0 | 0 | 0 | 0 | 0 | OK |
| JS z sieci przed interakcją | 124 KB async | 100,6 KB (hls.js, po `load`) | jw. | jw. | jw. | OK |
| Długie zadania przed interakcją (TBT) | ≤ 100 ms na CPU 4× | 0 ms | 146 ms | 109–224 ms | 157 ms | **nie spełnia** |

LCP na Slow 4G wg trace’u DevTools: 1,44 s = TTFB 565 ms (opóźnienie throttlingu) + opóźnienie startu pobierania 160 ms + pobieranie postera 658 ms + render 57 ms.

### 3.2 Lighthouse

| Przebieg | Wydajność | LCP | TBT | CLS | Dostępność |
|---|---|---|---|---|---|
| Desktop, strona z embedem (CLI) | 100 | 0,7 s | 30 ms | 0 | 100 |
| Mobile, strona z embedem (CLI, 4 przebiegi) | 65 / 66 / 85 / 70 | 3,3 / 3,3 / 2,5 / 3,3 s | 1860 / 1660 / 500 / 1050 ms | 0 | 100 |
| Mobile, **ta sama strona bez embedu** (3 przebiegi) | 100 / 96 / 100 | 1,4 / 1,4 / 1,5 s | 0 / 230 / 40 ms | 0 | — |

Uwaga do interpretacji: Lighthouse mobile symuluje sieć i mnoży czas CPU ×4. Większość TBT to zadania „Unattributable” (450–1000 ms po przeliczeniu), które w zwykłym Chrome z prawdziwym spowolnieniem 4× nie wystąpiły — tam najdłuższe zadania to 84–217 ms. Przypisane wprost do embedu są: `hls.min.js` 117–159 ms i skrypt inline 95–107 ms. Pierwszy przebieg mobile (65 pkt) leciał równolegle z innymi testami, więc jest najmniej wiarygodny. Różnica względem strony kontrolnej jest jednak powtarzalna, dlatego traktuję ją jako realny koszt embedu do potwierdzenia na telefonie (U11).

### 3.3 Start odtwarzania (TTFF: od kliknięcia do zdarzenia `playing`)

| Urządzenie / sieć | Cel | TTFF | Jakość startowa → docelowa | Rebuffering | Wynik |
|---|---|---|---|---|---|
| Desktop, bez throttlingu, zimny cache | ≤ 1,0 s | 1,02 s | 270p → 540p w ciągu ok. 12 s | 0 | na granicy |
| Desktop, bez throttlingu, `downlink = 10` | ≤ 1,0 s | 0,89 s | 540p od razu | 0 | OK |
| Desktop, ciepły cache | ≤ 1,0 s | 0,53 s | 270p | 0 | OK |
| Pixel 7, Fast 4G, CPU 4× | — | 1,35 s | 270p → 720p po 5 s | 0 w 20 s | OK |
| Pixel 7, Slow 4G, CPU 4×, klik po 5 s | ≤ 2,5 s | **3,62–3,66 s** | 270p → 360p po 10 s | 0 w 20 s | **nie spełnia** |
| Pixel 7, Slow 4G, klik 0,7 s po `load` | ≤ 2,5 s | **5,11 s** | 270p | 0 w 6 s | **nie spełnia** |
| Pixel 7, 3G, CPU 4× | — | **3,85 s** | 270p → 360p po 10 s | 0 w 40 s | powyżej celu Slow 4G |

Rozbicie TTFF na Slow 4G (3,66 s): playlista poziomu 0,80 s → pierwszy segment 270p 2,56 s → dekodowanie ok. 0,1 s. Pierwszy segment 270p ma **521 KB** (5 s wideo), co przy 1,6 Mb/s daje ok. 2,6 s samego pobierania.

### 3.4 Pozostałe

| Metryka | Cel | Zmierzone | Wynik |
|---|---|---|---|
| INP: klik → zdarzenie `play` | ≤ 200 ms | 7–8 ms desktop; 44–54 ms przy CPU 4× (najdłuższe zadanie przy kliknięciu 51–69 ms) | OK |
| Cele dotykowe — przyciski | ≥ 44 px | 44×44 px (pasek, skipy), ▶ 64×64, pozycje menu 44 px | OK |
| Cele dotykowe — pasek postępu | ≥ 44 px | 24 px wysokości (tor 4 px) | **nie spełnia** |
| Pasek postępu — szerokość przy 320–360 px | ≥ 100 px | 292–352 px (osobny rząd) | OK |
| Dual audio — rozjazd | ≤ 0,2 s | 0,00–0,04 s | OK |
| Zgubione klatki | — | 0 / 733–2444 | OK |
| Rozmiar snippetu | — | 19,4–19,9 KB, 6,8–7,0 KB gzip | — |
| hls.js po kompresji | — | 102,8 KB (wersja light: 76,5 KB) | — |
| Poster WebP 640 / 960 / 1280 (demo) | — | 5,4 / 9,6 / 12,6 KB | — |

---

## 4. Znaleziska

Waga: **W1** — psuje odbiór lub funkcję u wielu użytkowników, **W2** — wyraźna niedoskonałość, **W3** — kosmetyka. Poprawki oznaczone „propozycja” nie były testowane.

### W1

| ID | Urządzenie / sieć | Kroki | Oczekiwane vs faktyczne | Zrzut | Proponowana poprawka |
|---|---|---|---|---|---|
| **U1** | Telefon, Slow 4G / 3G (także desktop) | Wejść, odczekać 5 s, kliknąć ▶ | Oczekiwane: TTFF ≤ 2,5 s. Faktyczne: 3,6–3,9 s; 5,1 s przy kliknięciu zaraz po `load`. Po kliknięciu wszystko idzie szeregowo: playlista poziomu (0,8 s na Slow 4G, 0,37 s na desktopie — host w USA) → segment 521 KB. | `11-pixel7-slow4g-spinner-po-tapnieciu.png` | `playerRuntime.ts`, `attach()` (linie 103–123): w rozgrzewce pobrać też playlistę poziomu startowego. Propozycja: po `MANIFEST_PARSED`, gdy `!want`, wywołać `h.startLoad(-1)`, a w `LEVEL_LOADED` (gdy nadal `!want`) `h.stopLoad()`; sprawdzić w Network, że nie rusza fragment. Zysk: ok. 0,8 s na Slow 4G, ok. 0,4 s na WiFi. Pozostałe 2,6 s to rozmiar segmentu — do zbadania `progressive: true` w hls.js albo krótsze segmenty po stronie Mux. Cel 2,5 s na Slow 4G jest bez tego nieosiągalny; realny to ok. 3 s. |
| **U2** | Telefon 360–412 px; kontenery < 480 px | Uruchomić film, tapnąć kadr | Oczekiwane: kontrolki nie zasłaniają obrazu. Faktyczne: pasek ma 2 rzędy (24 + 44 px = 68 px) w pełnym kolorze marki i zasłania 32% kadru przy 412 px, 37% przy 360 px, 38–53% w kontenerach 280–200 px. W pauzie dochodzą trzy duże przyciski (skip, ▶, skip). Przy szerokości ≤ 320 px przycisk ▶ (64 px) nachodzi na pasek. | `12-pixel7-odtwarzanie-kontrolki-po-tapnieciu.png`, `18-waskie-kontenery-kontrolki-widoczne.png`, `25-android360-jasny-branding-kontrolki.png` | `generatePlayerCode.ts`, `playerCss()`: tło paska jako gradient do przezroczystości zamiast pełnego `var(--bgs-bar)` (linia 168), kolor marki tylko na wypełnieniu postępu i ▶; w trybie `.bgs-n` rząd postępu bez własnego tła (linie 187–188); `.bgs-x .bgs-bp` zmniejszyć do 48 px i ukrywać, gdy pasek jest widoczny (linia 157). |
| **U3** | Dowolne | Wkleić snippet do `<div style="display:flex"><div>SNIPPET</div><div>tekst</div></div>` (`ux-containers.html`, pierwszy przykład) | Oczekiwane: player widoczny. Faktyczne: **0×0 px**, nic nie widać, brak błędu. `width:100%` w elemencie bez określonej szerokości (flex item, `inline-block`, `float`, `position:absolute`) daje zero. Stary snippet ze stałym 640×360 działał w takim miejscu. | `24-kontenery-flex-grid-ukryty.png` | `playerRuntime.ts`, `sz()` (linia 60): gdy `w.clientWidth === 0` i `w.offsetParent !== null` (czyli nie `display:none`), ustawić `w.style.minWidth` na np. 320 px. Rozróżnienie jest konieczne, bo ukryta zakładka też daje 0 i tam zachowanie jest dziś poprawne. |

### W2

| ID | Urządzenie / sieć | Kroki | Oczekiwane vs faktyczne | Zrzut | Proponowana poprawka |
|---|---|---|---|---|---|
| **U4** | Desktop, klawiatura | Uruchomić film, Tab do „Prędkość”, odczekać 4 s, Enter | Oczekiwane: widoczne menu. Faktyczne: menu ma klasę otwartą, ale pasek ma `opacity: 0`, więc **nic nie widać**; zostaje tak do następnego Tab. | `08-desktop-klawiatura-menu-otwarte-ale-niewidoczne.png` | `playerRuntime.ts`, `menu()` (linia 57): wywołać `show()` przy otwieraniu. Dodatkowo `show()` w obsłudze `keydown` na kontenerze. |
| **U5** | Desktop, klawiatura | Świeża strona, Tab | Oczekiwane: pierwszy Tab trafia w ▶, fokus zawsze widoczny. Faktyczne: pierwsze dwa Taby trafiają w niewidoczne „Cofnij 15 s” i „Do przodu 15 s” (`opacity: 0`). Po 3 s kontrolki chowają się, mimo że fokus jest w środku. | `05-desktop-tab1-fokus-na-niewidocznym-skipie.png` | `generatePlayerCode.ts` (linia 163): niewidoczne skipy z `visibility:hidden` (wypadają z kolejności Tab), widoczne dopiero z `.bgs-on.bgs-st`. `playerRuntime.ts`, `hide()` (linia 48): nie chować, gdy `w.contains(d.activeElement)` i fokus jest `:focus-visible`. |
| **U6** | Desktop, klawiatura; każdy po błędzie sieci | (a) Pauza spacją, odczekać 4 s, wznowić spacją. (b) Offline → komunikat → powrót sieci | Oczekiwane: kontrolki znikają po 3 s odtwarzania. Faktyczne: **zostają na stałe**, dopóki nie ruszy się mysz lub nie tapnie ekran — timer ukrywania uzbraja się tylko przy zdarzeniach wskaźnika. | — (stan potwierdzony odczytem klas) | `playerRuntime.ts`, obsługa `playing` (linie 183–188): dodać `if(vis)arm();`. |
| **U7** | Ultrawide 3440; każdy szeroki kontener; telefon poziomo | Otworzyć `ux-wide.html` | Oczekiwane: cały player mieści się na ekranie. Faktyczne: tryb responsywny 16:9 nie ma limitu wysokości — 3393×1909 px przy oknie 1440 px (133%), pasek kontrolek poza ekranem. Poster kończy się na 1280 px, więc jest rozmyty. Telefon poziomo 667×375: player zajmuje 95% wysokości. | `22-ultrawide-3440-pelna-szerokosc.png`, `21-telefon-poziomo-667x375-16x9.png` | `generatePlayerCode.ts`, `widthCss` (linie 240–242): limit jak dla pionu, np. `width:min(100%, calc(90vh * 16 / 9))` z wyśrodkowaniem; do `POSTER_WIDTHS_LANDSCAPE` (linia 22) dodać 1920. To zmienia układ na bardzo szerokich stronach — decyzja właściciela. |
| **U8** | Wszystkie (hls.js) | Menu „Jakość” → „480p” | Oczekiwane: 480p albo brak takiej pozycji. Faktyczne: ustawia się 360p, a przycisk pokazuje „360p”. Manifest ma 270/360/540/720/1080, menu oferuje tylko Auto/720p/480p — nie da się wybrać 540p ani 1080p. | — | `playerRuntime.ts` (linie 209–215): budować menu z `hls.levels` po `MANIFEST_PARSED` (to zaplanowane F1.7); do tego czasu przynajmniej nie pokazywać poziomów, których nie ma. |
| **U9** | Desktop; strony z wieloma embedami | (a) Player 200–760 px na ekranie 1440. (b) Embed 2179 px poniżej ekranu | Oczekiwane: poster dobrany do rozmiaru playera, pobierany z niskim priorytetem poza ekranem. Faktyczne: (a) `sizes="100vw"` wybiera zawsze wariant 1280 px, nawet dla playera 200 px; 9:16 o szerokości 300 px dostaje 1080 px. (b) poster poniżej ekranu jest pobierany od razu, z `fetchpriority="high"`, i konkuruje z zasobami strony klienta. | — | `generatePlayerCode.ts` (linie 262–268): `fetchpriority="high"` tylko gdy właściciel zaznaczy „player na górze strony”, w pozostałych przypadkach bez atrybutu i z `loading="lazy"`; `sizes` z realistycznym ograniczeniem, np. `(max-width: 800px) 100vw, 800px`. |
| **U10** | Telefon | Przeciągnąć palcem pasek postępu | Oczekiwane: cel ≥ 44 px. Faktyczne: strefa chwytu 24 px, tor 4 px, bez uchwytu; tuż pod nią rząd przycisków. Logika przeciągania działa (przewija po puszczeniu, `touch-action: none`). | `12-pixel7-odtwarzanie-kontrolki-po-tapnieciu.png` | `generatePlayerCode.ts` (linie 178–180, 193): w `@media (pointer:coarse)` powiększyć strefę chwytu do 44 px, wysuwając ją nad pasek (żeby nie pogłębić U2), dodać uchwyt i pogrubiać tor w trakcie przeciągania. |
| **U11** | Telefon, CPU 4× | Lighthouse mobile; trace DevTools | Oczekiwane: TBT embedu ≤ 100 ms. Faktyczne: w Chrome ze spowolnieniem 4× zadania 84 + 122–217 + 59–73 ms (TBT 109–224 ms). Lighthouse mobile 65–85 pkt wobec 96–100 dla strony bez embedu. Dodatkowo `sz()` wywołane synchronicznie w skrypcie inline wymusza przeliczenie układu w trakcie parsowania (41 ms przy CPU 4×; na ciężkiej stronie klienta będzie więcej). | — | `playerRuntime.ts`: (1) linie 244–245 — przy dostępnym `ResizeObserver` nie wołać `sz()` synchronicznie (obserwator i tak wywoła je po layoucie, a pasek jest wtedy niewidoczny); (2) `attach()` uruchamiać w osobnym zadaniu (`setTimeout(…, 0)`), żeby nie sklejać go z ewaluacją hls.js; (3) `near()` (linia 158) — ładować hls.js w `requestIdleCallback`. Potwierdzić na prawdziwym telefonie. |
| **U12** | Telefon (i desktop) | Otworzyć menu prędkości | Oczekiwane: widać bieżący wybór. Faktyczne: 10 pozycji po 44 px w oknie 162 px — widać 3,5 pozycji, „Normalna” jest ucięta na dole. Żadne menu nie zaznacza aktualnej wartości. Menu zasłania fragment paska postępu. | `13-pixel7-menu-predkosci.png`, `03-desktop1440-menu-predkosci.png` | `playerRuntime.ts`, `item()` / `menu()` (linie 57–58): klasa „wybrane” + `scrollIntoView` przy otwarciu; krótsza lista (np. 0,5–2×). `generatePlayerCode.ts` (linia 183): w trybie `.bgs-n` zakotwiczyć menu nad rzędem postępu. |
| **U13** | Wszystkie | Poster się nie wczytuje (usunięty asset, zablokowane `image.mux.com`, offline) | Oczekiwane: czarne tło z ▶. Faktyczne: ikona zepsutego obrazka i tekst `alt` w lewym górnym rogu. | `17-desktop-zly-playback-id-przed-kliknieciem.png` | `playerRuntime.ts`: `on(q("ps"),"error",…)` ukrywający obrazek (plus sprawdzenie `complete && !naturalWidth` na starcie). |
| **U14** | Wszystkie (HLS) | Najechać / tapnąć przed startem | Oczekiwane: znana długość filmu. Faktyczne: „0:00 / 0:00” aż do kliknięcia (dla MP4 długość jest od razu). | `02-desktop1440-hover-przed-startem.png` | Przekazać długość z bazy w konfiguracji (`C`) w `generatePlayerCode.ts` albo ukrywać czas do `durationchange`. Znika też po wdrożeniu poprawki U1. |

### W3

| ID | Urządzenie / sieć | Faktyczne zachowanie | Proponowana poprawka |
|---|---|---|---|
| **U15** | Przewijanie strony | Rozgrzewka startuje 179 px przed wejściem playera w ekran (`rootMargin: "200px"`). Przy szybkim przewinięciu to ułamek sekundy zapasu. | `playerRuntime.ts` (linia 247): większy margines, np. wysokość ekranu. Koszt jest mały: hls.js raz na stronę + manifest 2,9 KB. |
| **U16** | Osadzenie w iframe bez `allowfullscreen` | Gdy `requestFullscreen()` zostaje odrzucone, przycisk pełnego ekranu nie robi nic i nie daje sygnału. Zaobserwowane, gdy okno testowe nie miało fokusu. | `playerRuntime.ts` (linie 216–222): ukryć przycisk, gdy `!d.fullscreenEnabled` i brak `webkitEnterFullscreen`. |
| **U17** | Bramka odmówiła | Komunikat jest poprawny i nie ma requestów do `stream.mux.com`, ale: przycisk „Spróbuj ponownie” nic nie zmienia, hls.js (103 KB) i tak się pobiera, w konsoli zostaje 403. Zrzut: `15-desktop-bramka-odmowila.png`. | `playerRuntime.ts`, `err()` (linie 63–70): bez przycisku dla `T.d`. Pobieranie hls.js równolegle z bramką przyspiesza przypadek dozwolony — zostawiłbym. |
| **U18** | Offline | 25 s spinnera, potem ogólny komunikat „Nie udało się załadować filmu”. Pod nakładką prześwitują kontrolki i da się do nich dojść Tabem; czas pokazuje starą pozycję. Zrzut: `14-desktop-offline-komunikat-bledu.png`. | Osobny tekst przy `!navigator.onLine`; `visibility:hidden` dla kontrolek pod nakładką. |
| **U19** | Kontrast | Biały tekst 11–12 px na domyślnym `#16a34a` ma kontrast 3,3:1 (WCAG AA wymaga 4,5:1). Przy jasnym kolorze paska tor postępu (`rgba(255,255,255,.3)`) jest niewidoczny, a ikony skipów zlewają się z ciemnym tłem. Zrzut: `25-android360-jasny-branding-kontrolki.png`. | `generatePlayerCode.ts` (linia 179): tor liczony z koloru ikon (`currentColor` z przezroczystością). Domyślny zielony ciemniejszy (np. `#15803d`, 5,0:1) albo ostrzeżenie o kontraście w dialogu. |
| **U20** | Strona klienta z `direction: rtl` | Pasek się odwraca, a przeliczenie pozycji przewijania zakłada lewą krawędź. Zrzut: `23-wrogi-css-hosta.png`. | `generatePlayerCode.ts`, `rootStyle` (linia 251): `direction:ltr`. |
| **U21** | Wiele embedów | Uruchomienie drugiego nie pauzuje pierwszego — na `index.html` grało 10 naraz. | `playerRuntime.ts`, `play()`: zdarzenie DOM „pauzuj pozostałe”. Do decyzji właściciela. |
| **U22** | Desktop | Kursor „rączka” nie znika w pełnym ekranie; kontrolki w pełnym ekranie mają nadal 36 px i czcionkę 11 px; brak podwójnego kliknięcia = pełny ekran; po zakończeniu ikona ▶ zamiast „od nowa”. Zrzuty: `09-desktop-fullscreen.png`, `04-desktop1440-koniec-filmu.png`. | CSS: `cursor:none` bez `.bgs-on` w `:fullscreen`, większe kontrolki w `:fullscreen`. |
| **U23** | Czytnik ekranu | Drzewo dostępności jest czytelne i Lighthouse daje 100, ale: pasek postępu nie jest suwakiem (brak roli i obsługi klawiszy), menu nie mają `aria-expanded` ani Escape, są dwa przyciski „Odtwórz”, suwak głośności czyta „1” zamiast procentów. Skróty klawiszowe (strzałki, F, M) to zaplanowane F1.4. | `generatePlayerCode.ts` (linie 307–316) + `playerRuntime.ts`. |
| **U24** | UA iPhone’a (emulacja) | Na ścieżce natywnego HLS `preload="metadata"` pobrał w Chrome manifest, playlistę i jeden segment jeszcze przed kliknięciem. Zachowanie prawdziwego Safari może być inne. | Sprawdzić na iPhonie. Jeśli Safari też pobiera segment: w `useNat()` (linia 101) ustawiać `src` dopiero przy `touchstart` / kliknięciu. |

---

## 5. Scenariusze zakończone powodzeniem

**Ładowanie i sieć**
- T-01: poster ostry i nieprzyciemniony, ▶ widoczny od pierwszego malowania, brak skryptów blokujących parser (`01-desktop1440-poczatkowy.png`, `10-pixel7-poczatkowy.png`).
- T-04: embed poniżej ekranu — 0 requestów do `stream.mux.com` i hls.js przed przewinięciem; po zbliżeniu manifest, zero segmentów.
- T-09: Chrome używa hls.js (`currentSrc` to `blob:`), mimo że zgłasza natywny HLS.
- T-17: 10 embedów na stronie, w tym ten sam snippet wklejony dwa razy — hls.js pobrany raz, każdy player gra niezależnie, brak błędów JS.
- T-18: offline po starcie → spinner → komunikat → po powrocie sieci samoczynne wznowienie od 1:40 w ok. 1 s.
- T-19: zablokowany `cdn.jsdelivr.net` → fallback do MP4, strona ładuje się normalnie.
- Szybkie kliknięcie zaraz po wczytaniu (hls.js jeszcze niepobrany): spinner od razu, film startuje bez drugiego kliknięcia.
- Podwójne kliknięcie i 9 szybkich przełączeń play/pauza: stan i etykiety spójne.

**Interakcje**
- Mysz: play, pauza, skip ±15 s, prędkość 0,25–4×, głośność i wyciszenie (także powrót z 0), przeciąganie paska (również poza krawędzie i anulowanie), ukrywanie kontrolek po 3 s, menu otwarte nie znika.
- T-12 (dotyk syntetyczny): tapnięcie przy ukrytych kontrolkach tylko je pokazuje — także w miejscu przycisku pauzy i skipa; drugie tapnięcie pauzuje; tapnięcie poza menu zamyka je bez pauzy.
- T-13 (dotyk syntetyczny): przeciąganie paska działa, `touch-action: none` na pasku.
- Pełny ekran na desktopie: 16:9 i 9:16 (T-15) wypełniają ekran, wideo wyśrodkowane, jakość rośnie do 1080p, po wyjściu układ wraca (`09-desktop-fullscreen.png`, `26-desktop-fullscreen-9x16.png`).
- Koniec filmu: ostatnia klatka, ▶ i kontrolki widoczne; ponowne odtworzenie startuje od zera.
- Klawiatura: Tab przechodzi przez wszystkie kontrolki, Enter i spacja działają, pierścień fokusu widoczny na pasku (`07-desktop-fokus-na-predkosci.png`).

**Układ**
- T-11: 320–360 px — nic się nie wylewa, pasek postępu 292–352 px, przyciski 44 px.
- T-14: 9:16 na 375×667 — 300×534 px, czyli 80% wysokości ekranu, wyśrodkowany (`19-iphoneSE-375-pion-9x16.png`). Szerokość ogranicza limit 80vh, więc nie jest to pełna szerokość kolumny.
- T-16: tryb stały 640 na ekranie 360 px — 328 px, bez poziomego scrolla.
- Kontenery 200/236/280/320/360/480 px, siatka 3 kolumn, 1:1, 4:3: proporcje zachowane, progi układu działają.
- Ukryta zakładka (`display:none`): brak rozgrzewki, po pokazaniu poprawny rozmiar i rozgrzewka.
- Agresywny CSS strony klienta (`button`, `img`, `video`, `svg`, `line-height`): rozmiary i układ się trzymają; przebija tylko `!important` hosta i `direction: rtl` (U20).

**Regresje**
- R-01: „Ogranicz do domeny” + Mux — jeden strumień (HLS), MP4 nie jest pobierany, publiczny URL pliku nie występuje w snippecie.
- R-02: odmowa bramki — komunikat od razu, `role="alert"`, zero requestów do `stream.mux.com`.
- R-08: film bez Mux — MP4, hls.js niepobierany, menu jakości ukryte.
- R-11: kontenery 4:3 i 1:1 mają poprawne proporcje. R-16: wariant z własnymi kolorami i logo odtwarza się bez błędów (wyglądu logo nie oceniałem na zrzucie).
- R-12, R-13: dual audio — dźwięk z dodatkowej ścieżki, oryginał wyciszony, synchronizacja ≤ 0,04 s; przy rebufferze audio pauzuje i wraca zsynchronizowane.
- Zły playback ID: z plikiem zapasowym → MP4; bez niego → komunikat po 170 ms od kliknięcia.

---

## 6. Czego nie dało się sprawdzić

**Wymaga prawdziwego urządzenia lub innej przeglądarki**
- iPhone / Safari: natywny HLS, odtwarzanie inline, `webkitEnterFullscreen`, obrót ekranu, AirPlay (T-05–T-08), odblokowanie audio przy pierwszym tapnięciu dla dual audio (R-14). W emulacji z UA iPhone’a potwierdziłem tylko, że hls.js nie jest pobierany i że błąd natywnego HLS kończy się fallbackiem do MP4.
- Prawdziwy dotyk: wygoda trafiania, to, czy strona nie przewija się podczas przeciągania paska, gesty systemowe.
- Firefox (T-10), Safari na macOS, Edge.
- Prawdziwe sieci komórkowe i tani Android: throttling DevTools to model, a TBT i Lighthouse mobile wymagają potwierdzenia (U11).
- Rzeczywisty czytnik ekranu — sprawdziłem tylko drzewo dostępności.
- Słyszalność: brak „pyknięcia” audio przy starcie i odczuwalna synchronizacja obrazu z dźwiękiem.
- Wyjście z pełnego ekranu klawiszem Escape (zdarzenie z CDP nie wyzwala obsługi przeglądarki).

**Poza zasięgiem tej sesji**
- Dialog `EmbedDialog.tsx` w aplikacji (T-22) i zakładka Popover (T-21) — wymagają uruchomionej aplikacji z logowaniem.
- Produkcyjna bramka `get-embed-url`: prawdziwe domeny, subdomeny, wygasanie podpisanego URL (R-03–R-07). Bramka była atrapą.
- Kliknięcie przed odpowiedzią wolnej bramki — atrapa odpowiada natychmiast.
- Środowiska hosta: WordPress, CSP, React (R-18).
- Prawdziwe filmy z projektu: prawdziwy film 9:16, większe postery, film MP4 o realnym rozmiarze. Plik zastępczy ma 1,1 MB, więc nie da się ocenić, ile danych Chrome pobiera przy `preload="metadata"` dla filmu bez Mux ani dla ścieżki audio.
- Stare snippety (R-17), wewnętrzny player (R-19), statystyki (R-20), napisy (R-15).

---

## 7. Pliki z tej sesji

- Zrzuty ekranu: `docs/embed/test-screens/` (26 plików PNG, nazwy przywołane w tabelach).
- Strony pomocnicze: `docs/embed/test-page/ux-generate.mjs` → 21 stron `ux-*.html`. Dodatkowo `ux-control.html` — strona kontrolna bez embedu, utworzona jednorazowo z `ux-one-mux.html` na potrzeby porównania Lighthouse (generator jej nie odtwarza).
- Odtworzenie: `node docs/embed/test-page/ux-generate.mjs`, potem `node docs/embed/test-page/serve.mjs 4610` i adres `http://127.0.0.1:4610/ux-one-mux.html` (przez `127.0.0.1`, nie `localhost`, jeśli przeglądarka ma dla niego zapisany zoom).
