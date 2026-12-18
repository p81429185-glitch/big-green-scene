# Embed — runda poprawek po testach (L1–L35, U1–U24)

Data: 2026-12-18. Zakres: znaleziska z `03-testy-logika.md` i `04-testy-ux.md`.
Nic nie zostało zacommitowane ani wypchnięte. Baza, migracje, Edge Functions i `BrandedVideoPlayer.tsx` są nietknięte.

## 1. Wynik w skrócie

- Naprawione w całości: 31 z 35 znalezisk logiki i 17 z 24 znalezisk UX. Częściowo: 5 (U2, U18, U19, U22, U23). Nieruszone: L6, L15/U21, L34, L35, U24 — to decyzje właściciela albo rzeczy poza dozwolonym zakresem (sekcja 5).
- Start filmu po kliknięciu jest szybszy: Slow 4G 3,5 s → 1,5 s, Fast 4G 1,05 s → 0,45 s, desktop 0,65 s → 0,4 s (pomiary w sekcji 3).
- Wszystkie 30 testów `it.fails` opisujących znane błędy zastąpiły zwykłe, zielone testy (część przepisana pod nowe zachowanie). Łącznie doszło 45 testów (223 → 268).
- Snippet urósł z 6,8–7,0 KB do 9,5–9,6 KB gzip (28 KB bez kompresji). Mieści się w budżecie 10 KB, ale zapasu już prawie nie ma.
- Poprawki działają tylko w kodzie skopiowanym po wdrożeniu. Snippety wklejone wcześniej na strony klientów mają stary kod w sobie i trzeba je skopiować ponownie.

## 2. Status znalezisk

Pliki: `gen` = `src/lib/embed/generatePlayerCode.ts`, `rt` = `src/lib/embed/playerRuntime.ts`, `dlg` = `src/components/dashboard/EmbedDialog.tsx`.

### Priorytet wysoki

| ID | Status | Co zrobiono | Plik |
|---|---|---|---|
| L1 | naprawione | Po `recoverMediaError()` runtime sam wznawia ładowanie od bieżącej pozycji i odtwarzanie. | rt (`attach`) |
| L2 | naprawione | Dotyk przy ukrytych kontrolkach tylko je pokazuje; jedno kliknięcie, które przeglądarka skierowałaby w świeżo odkryty przycisk, jest blokowane. Duży ▶, kadr i komunikat błędu działają od razu. Mysz nie jest blokowana. | rt (nasłuchy `pointerdown` i `click` na kontenerze) |
| L3 | naprawione | Błąd zapisu domeny albo schowka daje komunikat o błędzie, a nie „Kod skopiowany". Przy błędzie schowka dialog pokazuje kod do ręcznego skopiowania. Dla Safari schowek dostaje obietnicę jeszcze w trakcie kliknięcia (`ClipboardItem`). | dlg (`copyWhenReady`, `handleCopy`) |
| U1 | naprawione | Rozgrzewka pobiera też playlistę poziomu startowego i zatrzymuje ładowanie przed pierwszym segmentem; robi preconnect do hosta segmentów. Na wolnym łączu segment trafia do dekodera w trakcie pobierania (tryb `progressive` hls.js — patrz sekcja 5). | rt (`attach`, `go`, `lp`) |
| U2 | częściowo | Na wąskim playerze pasek to przezroczysty gradient zamiast bloku w kolorze marki, ma 60 px zamiast 68 px, a ▶ i przyciski ±15 s stoją nad paskiem i nie nachodzą na niego. Geometrycznie pasek nadal zajmuje 28–33% kadru na telefonie 360–412 px, bo cele dotykowe mają 44×40 px. Obraz jest pod nim widoczny. | gen (`playerCss`, reguły `.bgs-n`) |
| U3 | naprawione | Kontener bez szerokości (flex bez `flex:1`, float) dostaje szerokość zapasową 320 px przed pierwszym malowaniem. CLS zostaje 0. Ukryta zakładka (`display:none`) nie jest ruszana. | rt (`sz`), gen (pole `mw`) |
| L6 | nie — decyzja właściciela | Polityki RLS tabeli `video_embed_settings` nadal pozwalają na zapis każdemu z kluczem anon. Zgodnie z poleceniem nie zmieniałem bazy ani migracji. | — |

### Priorytet średni

| ID | Status | Co zrobiono | Plik |
|---|---|---|---|
| L4 | naprawione | Limit 10 s na pobranie hls.js, potem MP4 albo komunikat. Nieudany `<script>` jest zastępowany przy ponowieniu. | rt (`lib`) |
| L5 | naprawione | Stałe id kontenera na czas pracy z filmem, podgląd przeładowuje się 250 ms po ostatniej zmianie, wysokość nie jest już polem. | dlg |
| L7 | naprawione | Dialog wczytuje zapisane ograniczenie (pole zaznaczone, domeny wpisane). Kopiowanie kodu bez ograniczenia nie dotyka bazy. Wyłączenie ograniczenia to osobny przycisk. | dlg |
| L9 | naprawione | Zapasowa wysokość z `padding-top` dla przeglądarek bez `aspect-ratio`. | gen |
| L10 | naprawione | `integrity` (sha384, skrót policzony z pobranego pliku 412 351 B, identyczny na jsDelivr i unpkg) i `crossorigin`. Niezgodny skrót kończy się fallbackiem jak błąd sieci. | gen (`HLS_JS_SRI`), rt (`lib`) |
| L11 | naprawione | Na stronie z loaderem AMD hls.js jest pobierany przez `fetch` z kontrolą integrity i uruchamiany z przesłoniętym `define`. Sprawdzone na prawdziwym RequireJS 2.3.6. Gdy CSP zabrania `eval`, używany jest `require()` hosta. | rt (`amd`) |
| L16 | naprawione | Wiodące `www.` jest usuwane. | gen (`normalizeDomain`) |
| L29 | naprawione | Zaznaczone pole z pustą domeną: ostrzeżenie w dialogu, kod nie jest kopiowany. | dlg |
| L30 | naprawione | Podgląd pokazuje ten sam player bez bramki i wyjaśnia to pod ramką. Ramka ma `allowfullscreen` i `sandbox="allow-scripts"` bez `allow-same-origin`. Odtwarzanie HLS i pełny ekran sprawdzone w takiej ramce w Chrome. | dlg |
| U4 | naprawione | Otwarcie menu i każdy klawisz pokazują kontrolki. Escape zamyka menu, strzałki chodzą po pozycjach. | rt |
| U5 | naprawione | Pierwszy Tab trafia w ▶. Niewidoczne przyciski wypadają z kolejności Tab. Po starcie fokus przechodzi na pauzę. Kontrolki nie znikają, dopóki fokus z klawiatury jest w playerze. | rt, gen |
| U6 | naprawione | Wznowienie z klawiatury i po powrocie sieci uzbraja ukrywanie po 3 s. | rt |
| U7 | naprawione | Limit wysokości 90% okna dla proporcji poziomych (80% dla pionu). Ultrawide 3440×1440: 2304×1296 px zamiast 3393×1909. | gen |
| U8 | naprawione | Menu jakości powstaje z poziomów manifestu (dla demo: Auto, 1080p, 720p, 540p, 360p, 270p). | rt (`qbuild`) |
| U9 | naprawione | `sizes` ograniczone do 800 px, runtime podnosi je dla szerszych playerów, doszedł wariant 1920 px. W dialogu opcja „Player jest daleko w dole strony" przełącza poster na `loading="lazy"`. Domyślnie zostaje `fetchpriority="high"`. | gen, rt, dlg |
| U10 | naprawione | Strefa chwytu paska 42–44 px na dotyku, uchwyt, grubszy tor podczas przeciągania. | gen, rt |
| U11 | naprawione | Runtime nie mierzy układu podczas parsowania, tworzenie instancji hls.js jest osobnym zadaniem, rozgrzewka czeka na wolną chwilę (`requestIdleCallback`). | rt |
| U12 | naprawione | Bieżący wybór jest zaznaczony. Na telefonie menu to siatka 5×2 nad paskiem, bez przewijania. | gen, rt |
| U13 | naprawione | Zepsuty poster jest ukrywany: czarne tło z ▶. | rt |
| U14 | naprawione | Długość filmu pochodzi z playlisty pobranej w rozgrzewce. Pasek jest ukryty do pierwszego play. | rt, gen |

### Priorytet niski

| ID | Status | Co zrobiono | Plik |
|---|---|---|---|
| L8 | naprawione | Tylko 403 oznacza odmowę domeny. 400/401/404/429/5xx to błąd ogólny z ponowieniem. | rt (`gate`) |
| L12 | naprawione | `defaultPlaybackRate` — prędkość przeżywa zmianę źródła. | rt (`rate`) |
| L13 | naprawione | Po usunięciu kontenera z DOM player niszczy instancję hls.js, interwał i nasłuch `online` (sprawdzane co 5 s). Przed rozgrzewką nie ma żadnych timerów. | rt (`tick`, `tear`) |
| L14 | naprawione | Odrzucone `audio.play()` pokazuje ikonę wyciszenia; następne dotknięcie wznawia dźwięk. | rt |
| L15 / U21 | nie — decyzja właściciela | Dwa playery nadal mogą grać naraz. Raport zostawił to do decyzji. | — |
| L17 | naprawione | Sama końcówka („pl") i same cyfry są odrzucane. | gen |
| L18 | naprawione | Prawy przycisk myszy nie zaczyna przeciągania; utrata przechwycenia je kończy. | rt |
| L19 | naprawione | Ścisły filtr kolorów: `url()` nie przechodzi. | gen (`cssColor`) |
| L20 | naprawione | W CSS nie ma sekwencji `{#`. | gen |
| L21 | naprawione | Nazwy z prototypu w `aspect_ratio` i błędny Unicode w playback ID nie wywracają generatora. | gen |
| L22 | naprawione | Jedno pole szerokości, wysokość wyliczona z proporcji, ostrzeżenie przy szerokości poniżej 120 px. | dlg |
| L23 | naprawione | Menu nie zawiera nieistniejących poziomów; po ponownym podpięciu etykieta wraca do „Auto". | rt |
| L24 | naprawione | „Spróbuj ponownie" zeruje liczniki ponowień. | rt (`retry`) |
| L25 | naprawione | Czas od 1 h w formacie g:mm:ss. | rt (`fmt`) |
| L26 | naprawione | Player nie zamyka cudzego pełnego ekranu. | rt (`fs`) |
| L27 | naprawione | Popover „responsywny" ma wymiary obrazka. | gen (`generatePopoverCode`) |
| L28 | naprawione | Tytuł filmu trafia do dialogu. | `src/pages/VideoPlayer.tsx` |
| L31 | naprawione | Opcje bez wpływu na kod są wyłączone i oznaczone „Wkrótce". | dlg |
| L32 | naprawione | „Kopiuj kod" jest nieaktywny na zakładkach bez kodu. | dlg |
| L33 / U20 | naprawione | `direction:ltr` na kontenerze. | gen |
| L34 | nie — poza zakresem | Wymaga zmiany Edge Function (`Access-Control-Max-Age`), a tych miałem nie ruszać. | — |
| L35 | nie — decyzja właściciela | Bramka nadal jest odpytywana w rozgrzewce. Przeniesienie na kliknięcie wydłuża start filmów z ograniczeniem domeny. | — |
| U15 | naprawione | Rozgrzewka zaczyna się pół ekranu przed playerem (`rootMargin: "50% 0px"`). | rt |
| U16 | naprawione | Przycisk pełnego ekranu znika, gdy pełny ekran jest niedostępny. Odrzucone żądanie w oknie bez fokusu nadal nie daje sygnału. | rt |
| U17 | naprawione | Odmowa domeny nie ma przycisku „Spróbuj ponownie". hls.js nadal pobiera się równolegle z bramką (raport zalecał to zostawić). | rt (`err`) |
| U18 | częściowo | Osobny komunikat „Brak połączenia z internetem" i kontrolki ukryte pod nakładką. Do komunikatu nadal mija kilkanaście sekund, bo hls.js najpierw ponawia żądania. | rt, gen |
| U19 | częściowo | Tor postępu liczony z koloru ikon, a na wąskim playerze ikony zawsze kontrastują z ciemnym gradientem. Domyślny zielony `#16a34a` (kontrast 3,3:1) bez zmian — to kolor marki. | gen |
| U22 | częściowo | Kursor znika z kontrolkami, kontrolki w pełnym ekranie mają 48 px, podwójne kliknięcie włącza pełny ekran. Po zakończeniu nadal jest ikona ▶, nie „od nowa". | gen, rt |
| U23 | częściowo | Pasek postępu jest suwakiem ze strzałkami, Home i End; menu mają `aria-expanded` i Escape; głośność czyta procenty. Po pauzie nadal są dwa przyciski „Odtwórz". Skróty F i M to zaplanowane F1.4. | gen, rt |
| U24 | nie — wymaga iPhone'a | Nie da się rozstrzygnąć w emulacji. | — |

## 3. Pomiary: przed i po

Chrome na Windows przez chrome-devtools MCP, strona `docs/embed/test-page/ux-one-mux.html`, publiczne demo Mux. Każdy pomiar w osobnym, czystym kontekście przeglądarki (pusty cache). TTFF liczę od kliknięcia ▶ do zdarzenia `playing`, po zakończonej rozgrzewce.

Kolumna „przed (ta sesja)" to ten sam nowy snippet z wyłączonym pobieraniem playlisty na zapas i trybem `progressive` — czyli stary sposób ładowania zmierzony na tym samym łączu tego samego dnia. To jest właściwe porównanie. Kolumna „przed (raport 04)" pochodzi z innej sesji.

| Miara | Przed (raport 04) | Przed (ta sesja) | Po |
|---|---|---|---|
| TTFF desktop, bez dławienia | 1,02 s (zimny) | 0,66 s i 0,64 s | 0,39 s i 0,46 s |
| TTFF Pixel 7, Fast 4G | 1,35 s | 1,05 s | 0,45 s |
| TTFF Pixel 7, Slow 4G | 3,62–3,66 s | 3,54 s | 1,46 s |
| TTFF Slow 4G, klik zaraz po załadowaniu | 5,11 s | 5,41 s | 4,18 s |
| LCP desktop | 0,08–0,24 s | — | 0,18–0,29 s (zimny cache) |
| LCP Fast 4G | 0,62 s | — | 0,51–0,56 s |
| LCP Slow 4G | 1,34–1,58 s | — | 1,44–1,46 s |
| CLS | 0 | — | 0 (także w kontenerze flex bez szerokości) |
| Żądania przed kliknięciem, player na ekranie | 3 | 3 | 4 (poster, hls.js, manifest, playlista poziomu) |
| Żądania przed kliknięciem, player poniżej ekranu | 1 | — | 1 (poster) |
| Segmenty wideo przed kliknięciem | 0 | 0 | 0 |
| Długie zadania przy CPU 4× | TBT 109–224 ms | — | 37 ms (zadania 64, 66, 53, 54 ms) |
| Pasek kontrolek, telefon 360 px | 68 px, 37%, pełny kolor | — | 60 px, 32,5%, gradient |
| Pasek kontrolek, telefon 320 px | — | — | 60 px, 37%, ▶ nie nachodzi |
| Pasek kontrolek, telefon 280 px | — | — | 60 px, 43%, ▶ nie nachodzi |
| Player w `<div style="display:flex"><div>` | 0×0 px | — | 320×180 px |
| Snippet (mux 16:9) | 19,4–19,9 KB / 6,8–7,0 KB gzip | — | 28,3 KB / 9,6 KB gzip |

Uwagi do pomiarów:

- To pojedyncze przebiegi (desktop: po dwa), więc różnice rzędu 50–100 ms traktuj jako szum. Zysk na Slow 4G i Fast 4G jest wielokrotnie większy.
- Rozbicie zysku na Slow 4G: sama playlista na zapas dała 3,54 s → 2,73 s, tryb `progressive` kolejne 2,73 s → 1,46 s. Na Fast 4G odpowiednio 1,05 s → 0,68 s → 0,45 s.
- Pomiary desktop „po" pochodzą sprzed dodania trybu `progressive`; nie powtarzałem ich.
- Przy kliknięciu zaraz po załadowaniu strony zysk jest mały, bo hls.js (1,3 s), manifest (0,7 s) i playlista (0,8 s) dopiero się pobierają.
- LCP się nie zmienił, bo poster i jego priorytet są te same.
- TBT liczyłem jako sumę nadwyżek długich zadań ponad 50 ms z `PerformanceObserver`. Lighthouse nie powtarzałem, więc wynik 65–85 pkt z raportu 04 nie ma nowego odpowiednika.
- Pasek 412 px nie był mierzony; z wymiarów wychodzi 28% (60 z 214 px).
- Nie testowałem dialogu w działającej aplikacji (wymaga logowania). Pokrywa go 29 testów oraz strona `ux-sandbox.html`, która odtwarza ramkę podglądu.

Zrzuty po poprawkach są w `docs/embed/test-screens/po-poprawkach-01…11-*.png`: telefon 360 px (stan początkowy, kontrolki, menu prędkości), 320 px, 280 px, kontenery flex/grid, desktop 1440, menu z klawiatury, ultrawide 3440, telefon poziomo, pion 9:16.

## 4. Wyniki poleceń

| Polecenie | Wynik |
|---|---|
| `npm test` | 3 pliki, 268 testów, wszystkie zielone (było 223). Żaden test nie używa już `it.fails`. |
| `npx tsc --noEmit -p tsconfig.app.json` | kod wyjścia 0, bez błędów |
| `npm run build` | zbudowane w 18,8 s; jedyne ostrzeżenie to istniejące wcześniej „chunk > 500 kB" |
| `npx eslint src/lib/embed src/components/dashboard/EmbedDialog.tsx` | 0 problemów (w `EmbedDialog.tsx` było 5) |
| `npx eslint .` | 63 problemy (było 68); żadnego nowego. `VideoPlayer.tsx` ma 6 starych, dodana linia `title={video.title}` nie dokłada żadnego. |

Zmienione pliki: `src/lib/embed/generatePlayerCode.ts`, `src/lib/embed/playerRuntime.ts`, `src/components/dashboard/EmbedDialog.tsx`, `src/pages/VideoPlayer.tsx` (jedna linia), oba pliki testów oraz `docs/embed/test-page/ux-generate.mjs` (dwie nowe strony: `ux-amd.html`, `ux-sandbox.html`). Zmiana w `supabase/config.toml` pochodzi z Fazy 0 i nie jest moja.

## 5. Decyzje dla właściciela

1. **Tryb `progressive` w hls.js.** Daje największy zysk na wolnym łączu, ale w hls.js 1.5.7 jest oznaczony jako eksperymentalny. Włączyłem go tylko wtedy, gdy przeglądarka zgłasza łącze poniżej 5 Mb/s, czyli wyłącznie w przeglądarkach Chromium; Firefox i Safari go nie dostają. W Chrome sprawdziłem 30 s odtwarzania na Slow 4G, przewijanie, zmianę jakości i pauzę — bez zacięć i błędów. Wyłącznik to jedna linia w `playerRuntime.ts`: `if(cn.downlink<5)o.progressive=true;`. Bez niej Slow 4G wraca do 2,7 s.
2. **L6 — RLS.** Najpoważniejsza otwarta sprawa: każdy z kluczem anon ze snippetu może wyłączyć ograniczenie domeny cudzego filmu. Gotowa poprawka jest w `03-testy-logika.md`, sekcja 4.4. Dialog zapisuje teraz przez `upsert` po `video_id` i sprawdza błąd, więc po zaostrzeniu polityk pokaże komunikat zamiast fałszywego sukcesu.
3. **Rozmiar snippetu.** 9,6 KB gzip na osadzenie przy budżecie 10 KB. Kolejne funkcje wymagają albo podniesienia budżetu, albo wyniesienia runtime'u do osobnego pliku z cache.
4. **L15 / U21** — czy start jednego playera ma pauzować pozostałe.
5. **L35** — bramka odpytywana w rozgrzewce (koszt przy dużym ruchu) czy dopiero przy kliknięciu (wolniejszy start).
6. **L34** — `Access-Control-Max-Age` w `get-embed-url`.
7. **U19** — domyślny zielony ma kontrast 3,3:1 z białym tekstem; `#15803d` dałby 5,0:1.
8. **Zmiany widoczne dla użytkowników panelu**, które warto zaakceptować świadomie:
   - pasek kontrolek jest ukryty do pierwszego play, a na wąskim playerze jest gradientem, nie blokiem w kolorze marki;
   - kontrolki nie chowają się, dopóki fokus z klawiatury jest w playerze;
   - w dialogu zniknęło pole wysokości, cztery martwe opcje są wyłączone z etykietą „Wkrótce", można wpisać kilka domen;
   - „Kopiuj kod" bez zaznaczonego ograniczenia nie wyłącza już ograniczenia w bazie — służy do tego osobny przycisk.

## 6. Do sprawdzenia na prawdziwym iPhonie i Androidzie

| Co | Jak | Dlaczego nie w emulacji |
|---|---|---|
| L2 — dotyk przy ukrytych kontrolkach | Film gra, odczekać 4 s, tapnąć w dół kadru i w miejsca przycisków ±15 s. Ma tylko pokazać kontrolki. Drugi tap w przycisk ma działać. | Cel zdarzenia `click` po dotyku wyznacza prawdziwa przeglądarka mobilna. |
| L3 — schowek w Safari | iPhone i Safari na macOS: zaznaczyć ograniczenie domeny, „Kopiuj kod", wkleić. | Ścieżka `ClipboardItem` z obietnicą jest sprawdzona tylko atrapą. |
| U1 na Androidzie | Chrome na telefonie w sieci komórkowej: czas od tapnięcia do obrazu, potem 2–3 minuty oglądania i przewijanie. | Tryb `progressive` sprawdzony tylko w desktopowym Chrome z dławieniem. |
| U24 — natywny HLS | iPhone: czy Safari pobiera segment przed kliknięciem. | Emulacja używa silnika Chrome. |
| iPhone — start i pełny ekran | Tap ▶: film rusza w tym samym geście; pełny ekran przez `webkitEnterFullscreen`. | iOS nie ma MSE ani Fullscreen API dla `<div>`. |
| L14 — dodatkowa ścieżka audio na iOS | Film z dual audio: czy jest dźwięk; przy ikonie wyciszenia tapnąć player. | Polityka autoplay iOS. |
| U2 / U10 — pasek i przeciąganie palcem | Telefon 360–412 px: czy przyciski 44×40 px są wygodne, czy pasek postępu łatwo złapać. | Ocena palcem, nie pomiar. |
| U7 — telefon poziomo | Obrócić telefon: player ma się mieścić na ekranie razem z paskiem adresu. | `90vh` zależy od paska adresu mobilnej przeglądarki. |
| L9 — stary Safari | iOS 14 lub starszy, jeśli jest dostępny: player ma mieć wysokość. | Brak takiej przeglądarki w testach. |
| U3 — kontener flex | Ten sam przykład na telefonie: player 320 px nie może wywołać poziomego przewijania przy ekranie 320 px. | Sprawdzone tylko na desktopie. |

## 7. Jak powtórzyć

```
node docs/embed/test-page/generate.mjs
node docs/embed/test-page/ux-generate.mjs
node docs/embed/test-page/serve.mjs 4620
```

Potem `http://127.0.0.1:4620/ux-one-mux.html` (pomiary), `ux-containers.html` (U3), `ux-amd.html` (L11), `ux-sandbox.html` (L30), `ux-wide.html` (U7). Serwer i karty przeglądarki z tej rundy są zamknięte.
