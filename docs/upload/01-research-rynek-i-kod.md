# Upload wideo — research rynku i analiza kodu

Data: 2026-12-18 · Zakres: tylko analiza, **żaden plik kodu nie został zmieniony**, żaden SQL nie został uruchomiony, nic nie zostało wgrane na produkcję.

Oznaczenia wiarygodności używane w całym dokumencie:

- **[Z]** — zweryfikowane przeze mnie (przeczytane w kodzie repo / w źródle biblioteki / zmierzone zapytaniem).
- **[D]** — tak mówi oficjalna dokumentacja lub autor biblioteki (link w sekcji Źródła).
- **[S]** — szacunek albo hipoteza. Wymaga pomiaru, zanim uznamy to za fakt.

---

## 1. TL;DR

1. **Granica „~2 GB" to najpewniej ustawienie Lovable, a nie kod ani łącze.** Lovable Cloud domyślnie przyjmuje pliki do **2 GB**, a maksimum, jakie da się ustawić, to **5 GB** (More → Storage → Settings → „Upload size limit") [D]. Kod i bucket są ustawione na 5 GB [Z], więc jeśli limit projektu nie był ruszany, plik >2 GB jest odrzucany przez serwer od razu. Sprawdzenie zajmuje minutę.
2. **Plików >5 GB nie da się wgrać do magazynu Lovable w ogóle** — to twardy sufit platformy [D]. Jedyna droga dla 5–10 GB to wysyłka z przeglądarki **prosto do Mux** (Mux Direct Upload) albo zewnętrzny magazyn.
3. **Kompresja w aplikacji jest martwa.** Adres silnika ffmpeg w kodzie zwraca **404** [Z] (paczka `@ffmpeg/core-st` nie istnieje w wersji 0.12.6). Po kliknięciu „Kompresuj i prześlij" aplikacja po cichu wysyła oryginał. Czyli realna kompresja odbywa się poza aplikacją (HandBrake itp.) i to ona zjada czas.
4. **Kompresja przed wysyłką psuje jakość dwa razy.** Mux i tak przekodowuje każdy plik, więc wcześniejsza kompresja = dwie stratne generacje zamiast jednej. YouTube wprost zaleca wysyłać „highest quality video possible" [D]. Koszt w Mux liczy się od minut, nie od gigabajtów [D] — większy plik nie kosztuje tam więcej.
5. **Upload dziś nie jest naprawdę wznawialny.** Ścieżka pliku zawiera losowy UUID i jest częścią „odcisku" wznawiania [Z], więc po odświeżeniu strony wznowienie nigdy nie trafi. Do tego przerwa w sieci dłuższa niż ok. 37 s kończy upload błędem, a kod kasuje to, co już wysłano [Z]. Przy plikach, które idą kilkadziesiąt minut, to jest najbardziej prawdopodobne źródło „crashy".
6. **Kawałki po 6 MB, jeden na raz, przez zwykły adres projektu** — to trzy rzeczy, które spowalniają. Supabase sam zaleca osobny adres `…storage.supabase.co` do dużych plików [D], autorzy tus piszą, że małe kawałki „drastycznie" obniżają wydajność [D], a inżynier Mux: „im mniej kawałków, tym szybszy upload" [D]. Plik 5 GB to dziś 854 osobne żądania [Z].
7. **Uczciwie o limicie fizycznym:** żadna zmiana nie przebije prędkości wysyłania Twojego łącza. Jeśli widżet pokazuje prędkość bliską temu, co daje speedtest, to zysk czasu da już tylko rezygnacja z kompresji. Jeśli pokazuje wyraźnie mniej — zysk da tuning. **Tego nie zmierzyłem** (wymagałoby wgrywania plików na produkcję) i to jest pierwszy krok planu.

### Ranking rekomendacji

| # | Wariant | Co daje | Ryzyko pogorszenia | Nakład | Koszt |
|---|---------|---------|--------------------|--------|-------|
| **0** | **Kroki bez kodu** (limit Lovable 5 GB, pomiar, przestać kompresować pliki <5 GB) | Odblokowuje 2–5 GB od ręki; skraca proces o cały czas kompresji | Żadne | 15 min właściciela | 0 |
| **1** | **A — tuning obecnego TUS** (adres storage, większe kawałki, prawdziwe wznawianie, ostrzeżenie przed zamknięciem karty) | Szybciej o ok. 10–45% na typowym łączu, 2–4× na bardzo szybkim [S]; koniec utraty uploadu po zerwaniu sieci | Niskie (flaga, powrót do 6 MB jednym przełącznikiem) | 0,5–1 dzień | 0 |
| **2** | **C — hybryda**: A dla plików ≤5 GB + **B (Mux Direct Upload)** za flagą dla dużych | Pliki 5–10 GB+, brak kosztu magazynu i transferu Supabase, jedna generacja kompresji | Średnie, ale odcięte flagą i automatycznym powrotem na TUS | 2–4 dni | 0 dodatkowych (Mux już jest) |
| 3 | B w całości (wszystko przez Mux Direct) | Jak wyżej, prostszy przepływ | Średnie–wysokie: znika oryginał w Supabase, od którego zależy 6 miejsc w kodzie | 3–5 dni | 0 |
| 4 | D — inny dostawca (Cloudflare Stream / Bunny / R2) | Brak przewagi w szybkości nad B | Wysokie: cały player i embed stoją na Mux | 1–2 tygodnie | nowy rachunek |

**Zalecana kolejność: 0 → A → pomiar → B za flagą (czyli C).** Każdy krok jest odwracalny i żaden nie rusza obecnej ścieżki, dopóki flaga jest wyłączona.

---

## 2. Jak działa obecny pipeline (plik:linia)

```
wybór pliku → [okno kompresji >100 MB] → kolejka (1 plik naraz)
  → TUS do Supabase Storage (kawałki 6 MB, 1 równolegle)
  → kontrola rozmiaru (storage.list) → INSERT do videos
  → edge submit-to-mux (signed URL 1 h) → Mux pobiera plik z Supabase → transkodowanie
  → mux-webhook / sync-mux-status → status „ready" → HLS ze stream.mux.com
```

| Etap | Gdzie | Co robi |
|------|-------|---------|
| Limit rozmiaru w kliencie | `src/lib/uploadConstants.ts:3` | `MAX_FILE_SIZE` = 5 GB; plik większy odrzucany przed wysyłką (`useVideoStore.ts:477–479`) |
| Rozmiar kawałka | `uploadConstants.ts:6, 9–11` | 6 MB domyślnie; „adaptacyjnie" 12 lub 24 MB |
| Okno kompresji | `UploadDialog.tsx:127–132` | Tylko dla **jednego** pliku >100 MB; przy kilku plikach kompresja jest pomijana |
| Kompresja | `useVideoCompression.ts:37–45, 58, 140–149, 202–215` | ffmpeg.wasm, wymaga `crossOriginIsolated`, limit 2 GB, cały plik w pamięci |
| Kolejka | `useUploadQueue.ts:53, 180–238` | Maks. 20 plików, ściśle po kolei, bez przycisku „ponów", bez ostrzeżenia przy zamykaniu karty |
| Wysyłka TUS | `useVideoStore.ts:281–449` | endpoint `:313`, ponowienia `:315`, kawałek `:316`, równoległość `:319`, odcisk `:327–328`, odświeżanie tokenu `:335–339` |
| Ścieżka w magazynie | `useVideoStore.ts:501` | `crypto.randomUUID()` + nazwa pliku — **nowa przy każdej próbie** |
| Kontrola integralności | `useVideoStore.ts:515–534` | `storage.list` i porównanie rozmiaru; przy różnicy plik jest kasowany |
| Wpis do bazy | `useVideoStore.ts:537–557` | Dopiero po udanej wysyłce (celowo, żeby nie było „duchów") |
| Po błędzie | `useVideoStore.ts:593` | `storage.remove([storagePath])` — kasuje to, co już doszło |
| Zgłoszenie do Mux | `useVideoStore.ts:575–579` → `supabase/functions/submit-to-mux/index.ts:16–18, 33–44` | Signed URL ważny 3600 s, `mp4_support: "capped-1080p"`, brak `video_quality` |
| Webhook | `supabase/functions/mux-webhook/index.ts:105, 120` | Obsługuje tylko `video.asset.ready` i `video.asset.errored` |
| Tryb wideo + osobne audio | `useVideoStore.ts:674–780` | Dwa pliki po kolei; wpis od razu jako „ready" (`:746–747`) |
| Limity bucketów | migracje `20260222160006…`, `20260224145554…` | `file_size_limit = 5368709120` (5 GB) dla `videos` |
| Nagłówki COOP/COEP | `vite.config.ts:14–17, 19–24` | Ustawione **tylko** dla serwera deweloperskiego i `vite preview` |
| Plan Lovable | `.lovable/plan.md:12–14` | Równoległość celowo obniżona do 1 „dla stabilności UI" |

Projekt Supabase leży w regionie **AWS eu-central-1 (Frankfurt)** [Z — adres IPv6 bazy sprawdzony w oficjalnej liście zakresów AWS]. Do krawędzi Cloudflare w Warszawie jest stąd ok. 27 ms [Z]. To blisko, więc „przyspieszanie transferu" typu S3 Transfer Acceleration nic tu nie da.

---

## 3. Wąskie gardła — co znalazłem

### 3.1 Limit 2 GB / 5 GB po stronie Lovable [D]

Dokumentacja Lovable: *„Your app's storage accepts files up to 2 GB by default. You can raise or lower this limit, up to 5 GB, in Storage settings."* Limit projektu jest nadrzędny wobec limitu bucketa. W repo bucket ma 5 GB, ale limitu projektu nie widać ani w kodzie, ani w SQL — widać go tylko w panelu Lovable.

Zakładam, że projekt stoi na Lovable Cloud (klucz `VITE_SUPABASE_PUBLISHABLE_KEY`, bramka `ai.gateway.lovable.dev`, brak dostępu do service role) [S]. Jeśli to jednak własny projekt Supabase podpięty do Lovable, obowiązują limity Supabase: 50 MB na planie Free, do 500 GB na płatnych [D].

### 3.2 Kompresja w przeglądarce nie działa i nie powinna wrócić w tej formie

- `useVideoCompression.ts:58` ładuje `https://unpkg.com/@ffmpeg/core-st@0.12.6/dist/umd/ffmpeg-core.js`. Ten adres zwraca **404**; `@ffmpeg/core-st` kończy się na wersji 0.11.1, a poprawna paczka dla 0.12 to `@ffmpeg/core` (ta zwraca 200) [Z]. Ten sam błędny adres jest w `useFFmpegConvert.ts:30`.
- Skutek w kodzie: `loadFFmpeg()` rzuca błąd → `compressVideo` zwraca `null` (`:246–256`) → `CompressionPrompt.tsx:43–48` wywołuje `onSkip()` → idzie oryginał. Użytkownik nie dostaje komunikatu, że kompresji nie było [Z — z lektury kodu; nie odpalałem w przeglądarce].
- Nagłówki COOP/COEP są tylko w trybie deweloperskim (`vite.config.ts`). Jeśli hosting produkcyjny ich nie wysyła, okno pokaże „Kompresja niedostępna" [S — nie znam adresu produkcji; sprawdzenie: w konsoli przeglądarki wpisać `crossOriginIsolated`].
- Nawet po naprawie adresu: ffmpeg.wasm ma twardy limit wejścia 2 GB [D], `fetchFile(file)` wczytuje cały plik do pamięci, `writeFile` kopiuje go do pamięci WASM, a wynik jest czytany trzeci raz (`:202, :215`) — czyli 2–3× rozmiar pliku w RAM [S]. W benchmarku Remotion ffmpeg.wasm robił 12 kl./s przy 804 kl./s dla Mediabunny (WebCodecs) [D].
- Etykieta w `CompressionPrompt.tsx:151` mówi „H.264 5 Mbps, bez utraty jakości". To nieprawda — przekodowanie do stałego bitrate jest stratne.

### 3.3 Wznawianie jest tylko z nazwy

- Odcisk wznawiania to `[wersja, bucket, storagePath, rozmiar, lastModified]` (`useVideoStore.ts:327–328`), a `storagePath` dostaje świeży UUID przy każdym wywołaniu (`:501`). Po odświeżeniu strony odcisk jest inny, więc `findPreviousUploads()` (`:428`) niczego nie znajdzie [Z].
- Ponowienia: `retryDelays: [0, 2000, 5000, 10000, 20000]` i limit 5 prób (`:315, :340–345`). Licznik zeruje się, gdy upload ruszy dalej [Z — `tus-js-client` 4.3.1, `upload.js:452–458`], ale pojedyncza przerwa dłuższa niż ok. 37 s kończy się błędem.
- Po błędzie `catch` kasuje obiekt z magazynu (`:593`), kolejka nie ma „ponów" (`UploadQueue.tsx`), a strona nie ostrzega przed zamknięciem karty. Uśpienie laptopa, restart routera albo przypadkowe F5 = start od zera.
- Im dłużej trwa wysyłka, tym większa szansa na taką przerwę. To pasuje do opisu „powyżej 2 GB za długo i czasem się wywala" [S].

### 3.4 Małe kawałki i jeden strumień

- 6 MB na kawałek oznacza: 500 MB → 84 żądania, 2 GB → 342, 5 GB → 854, 10 GB → 1707 [Z — arytmetyka]. Każde żądanie to osobna runda: blokada po stronie serwera, sprawdzenie uprawnień (RLS jest sprawdzany przy każdym PATCH [D]), zapis części do S3, odpowiedź.
- „Adaptacyjny" rozmiar kawałka (`:373–404`) ma dwie wady [Z]: nowy rozmiar obowiązuje dopiero dla **następnego** pliku w tej samej sesji (po odświeżeniu znów 6 MB), a licznik `chunksSent` rośnie co próbkę 0,5 s, nie co kawałek — „pierwsze 3 kawałki" to w praktyce pierwsze 1,5 s, czyli rozruch połączenia, który zaniża pomiar.
- Komentarze w kodzie są nieaktualne: docstring mówi o 3 równoległych (`:275`), komentarz o 6 (`:317`), a wartość to 1 (`:319`).
- Równoległości w TUS Supabase nie da się uczciwie włączyć: `tus-js-client` wymaga do tego rozszerzenia `concatenation` [D], a magazyn S3 używany przez Supabase deklaruje tylko `creation`, `creation-with-upload`, `creation-defer-length`, `termination`, `expiration` [Z — źródło `@tus/s3-store`]. Nie testowałem tego na żywo.
- Endpoint to `…supabase.co/storage/v1/upload/resumable` (`:313`). Supabase: *„For optimal performance when uploading large files you should always use the direct storage hostname"* — `https://<ref>.storage.supabase.co` [D]. Ten adres odpowiada dla tego projektu (wersja storage 1.112.1) [Z].
- Notka „chunk musi mieć 6 MB" pochodzi z dokumentacji Supabase [D]. W kodzie serwera nie znalazłem walidacji tej wartości; domyślny rozmiar części po stronie serwera to 50 MB (`TUS_PART_SIZE`), a minimum S3 to 5 MiB [Z]. Do tego limit 500 GB na plik przy maks. 10 000 części S3 wymaga części ≥50 MB. Wniosek: większe kawałki powinny działać, ale to trzeba potwierdzić jednym plikiem testowym [S]. W konsoli przeglądarki właściciela mogą już być wpisy `[adaptive-chunk] … selected chunk size: 12/24 MB` — jeśli tak i uploady przeszły, mamy dowód.

### 3.5 Podwójny transfer plik → Supabase → Mux

Mux pobiera plik z Supabase serwer–serwer, więc to nie jest główny pożeracz czasu (rząd 1–3 min dla 5 GB [S]). Kosztuje jednak:

- transfer wychodzący z Supabase za każdy plik (stawka Supabase: 0,09 USD/GB ponad pulę [D]; Lovable nie publikuje własnego cennika transferu),
- miejsce w magazynie (ok. 0,021 USD/GB/mies. [D]) — 100 filmów po 5 GB to ok. 10 USD miesięcznie [S],
- signed URL ważny tylko 1 h (`submit-to-mux/index.ts:18`) — ryzykowne, jeśli Mux ponawia pobieranie później.

### 3.6 Skąd biorą się „crashe" >2 GB — podsumowanie

| Kandydat | Ocena |
|----------|-------|
| Limit projektu Lovable 2 GB → natychmiastowe odrzucenie | Najbardziej prawdopodobne dla plików >2 GB [D + S] |
| Zerwanie sieci >37 s przy długim uploadzie → utrata całości | Bardzo prawdopodobne; rośnie z czasem wysyłki [Z + S] |
| Odświeżenie / zamknięcie karty / uśpienie komputera | Pewna utrata, brak zabezpieczeń [Z] |
| Pamięć przeglądarki przy samym uploadzie | Mało prawdopodobne: `tus-js-client` wysyła `file.slice()`, bez wczytywania pliku do RAM [Z — `FileSource.js:23–25`] |
| Pamięć przy kompresji ffmpeg.wasm | Dziś nie zachodzi, bo kompresja się nie uruchamia [Z] |

### 3.7 Co się stanie z plikiem 4–10 GB dzisiaj

| Rozmiar | Przebieg |
|---------|----------|
| 4 GB | Klient przepuszcza. Jeśli limit Lovable = 2 GB → serwer odrzuca przy tworzeniu uploadu [S]. Jeśli podniesiony do 5 GB → 683 żądania po kolei; każda dłuższa przerwa w sieci = start od zera. Kompresja pominięta (limit 2 GB, `:140`). |
| 5–10 GB | Odrzucone natychmiast w przeglądarce: „Plik za duży" (`useVideoStore.ts:477–479`). Podniesienie stałej nic nie da — bucket i platforma kończą się na 5 GB. |

---

## 4. Ile czasu to naprawdę zajmuje

### 4.1 Granica fizyczna: sam transfer [Z — arytmetyka]

| Łącze (wysyłanie) | 500 MB | 2 GB | 5 GB | 10 GB |
|-------------------|--------|------|------|-------|
| 10 Mb/s | 7 min | 29 min | 72 min | 2 h 23 min |
| 20 Mb/s | 3,5 min | 14 min | 36 min | 72 min |
| 50 Mb/s | 1,4 min | 5,7 min | 14 min | 29 min |
| 100 Mb/s | 42 s | 2,9 min | 7,2 min | 14 min |
| 300 Mb/s | 14 s | 57 s | 2,4 min | 4,8 min |
| 1 Gb/s | 4 s | 17 s | 43 s | 86 s |

Tego nie przebije żaden dostawca. Równoległe połączenia pomagają tylko wtedy, gdy pojedyncze połączenie nie wysyca łącza.

### 4.2 Narzut kawałków 6 MB [S]

Zakładam 0,3–1,0 s narzutu na żądanie (nie zmierzone — do potwierdzenia w zakładce Network: czas „Waiting" przy każdym PATCH).

| Plik | Żądań przy 6 MB | Narzut | Żądań przy 48 MB | Narzut |
|------|-----------------|--------|------------------|--------|
| 500 MB | 84 | 0,4–1,4 min | 11 | 3–11 s |
| 2 GB | 342 | 1,7–5,7 min | 43 | 13–43 s |
| 5 GB | 854 | 4,3–14 min | 107 | 0,5–1,8 min |

Przykład dla 5 GB: na łączu 50 Mb/s dziś ok. 19–28 min, po zmianie ok. 15–16 min. Na łączu 300 Mb/s dziś ok. 7–17 min, po zmianie ok. 3–4 min. Na łączu 20 Mb/s różnica to kilka procent.

### 4.3 Kiedy kompresja przed wysyłką w ogóle się opłaca

Opłaca się tylko, gdy `czas kompresji + (mały plik ÷ łącze) < duży plik ÷ łącze`. Próg łącza:

```
łącze progowe [MB/s] = (rozmiar oryginału − rozmiar po kompresji) ÷ czas kompresji
```

Przykład: 10 GB → 2 GB w 20 minut daje próg 8000 MB ÷ 1200 s = 6,7 MB/s, czyli ok. **53 Mb/s**. Powyżej tej prędkości wysyłania szybciej jest wysłać oryginał. Poniżej — kompresja skraca czas, ale kosztem jakości.

---

## 5. Co robią inni (research)

### 5.1 Supabase Storage

| Fakt | Źródło |
|------|--------|
| TUS, URL uploadu ważny do 24 h, tylko jeden klient na URL | [D] resumable-uploads |
| Zalecany osobny adres `<ref>.storage.supabase.co` dla dużych plików | [D] |
| Limit pliku: Free 50 MB, płatne do 500 GB (od lipca 2025) | [D] file-limits, blog |
| S3 multipart z przeglądarki przez token sesji (RLS działa); `secretAccessKey` = klucz anon, nowe klucze „publishable" jeszcze nieobsługiwane | [D] s3/authentication |
| Endpoint S3 odpowiada dla tego projektu (403 „Missing signature") | [Z] |
| Klucz w `.env` ma format JWT (`eyJ…`), więc pasuje do S3 z tokenem sesji | [Z] |
| Brak rozszerzenia `concatenation` → brak równoległości w TUS | [Z] źródło |

S3 multipart z równoległymi częściami to jedyny sposób na równoległość bez zmiany dostawcy. Wymaga dodatkowej biblioteki i nie rozwiązuje limitu 5 GB, więc zostawiam to jako opcję rezerwową, nie główną.

### 5.2 Mux Direct Upload

| Fakt | Źródło |
|------|--------|
| Edge function tworzy upload (`POST /video/v1/uploads`), przeglądarka wysyła plik prosto do Mux | [D] |
| `timeout` domyślnie **3600 s**, maks. 604800 s — dla dużych plików trzeba ustawić np. 24 h, inaczej upload wygaśnie | [D] |
| `cors_origin` obowiązkowy dla przeglądarki | [D] |
| Kawałki: wielokrotność 256 KB; UpChunk domyślnie **30 MB**, tryb dynamiczny do 512 MB | [D] README UpChunk |
| Brak równoległych kawałków: „our primary backend (GCS) doesn't support uploading chunks concurrently… the fewer chunks, the faster the upload in total" | [D] inżynier Mux, issue #116 |
| Wznowienie po odświeżeniu strony — brak w bibliotece, prośba otwarta od 2020 r. | [D] issue #21 |
| Safari i pliki ≥4 GB: potrzebny tryb `useLargeFileWorkaround` (ładuje plik do pamięci) | [D] issue #134 |
| Otwarty błąd z września 2026: mignięcie offline/online w trakcie kawałka może zapisać bajty pod złym offsetem i po cichu uszkodzić plik | [D] issue #161 |
| Od kwietnia 2025 adresy uploadu to subdomeny mux.com zamiast storage.googleapis.com | [D] changelog |
| Limit: 12 h na film; limitu rozmiaru pliku dokumentacja nie podaje | [D] |
| Wejście „standardowe" (H.264/HEVC, 1080p ≤8 Mb/s, zamknięty GOP, AAC) przetwarza się szybciej; inne wymaga dodatkowego etapu | [D] minimize-processing-time |
| Jakość: `basic` (darmowe kodowanie, uboższa drabinka) to domyślna dla kont założonych po 28.08.2024; `plus` ma kodowanie „per-title" za 0,03125 USD/min w 1080p | [D] |
| Cena zależy od minut i rozdzielczości, **nie od rozmiaru pliku** | [D] |
| Darmowe pliki pomocnicze: `highest.mp4` i `audio.m4a`; `mp4_support` jest przestarzałe | [D] static renditions |

Dwie uwagi do jakości i szybkości:

- `submit-to-mux` nie ustawia `video_quality`, więc obowiązuje domyślna z konta. Jeśli to `basic`, przełączenie na `plus` jest najprostszą dźwignią jakości — płatną.
- Oryginał o bardzo wysokim bitrate (np. 50 Mb/s z kamery lub OBS) jest dla Mux wejściem niestandardowym i przetwarza się dłużej niż plik po kompresji. To wydłuża „przetwarzanie", nie upload, i nie obniża jakości.

Nie wiem, czy wysyłka z Polski do Mux będzie szybsza, czy wolniejsza niż do Frankfurtu — serwery odbiorcze Mux mogą stać w USA [S]. Dlatego wariant B wchodzi dopiero po pomiarze A/B.

### 5.3 Inni dostawcy

| Dostawca | Upload | Limity | Uwagi |
|----------|--------|--------|-------|
| Cloudflare Stream | TUS obowiązkowy >200 MB; kawałek 5–200 MB, **zalecane 50 MB** | — | Wymiana playera i embedu |
| Cloudflare R2 | S3 multipart, części 5 MiB–5 GiB, do 10 000, **równolegle** | 5 TiB na obiekt | Tylko magazyn; Mux mógłby pobierać stamtąd oryginały |
| Bunny Stream | TUS | — | Dokumentacji nie udało się pobrać (404 po przekierowaniu) |
| YouTube | Własny protokół wznawialny, jeden strumień | 256 GB / 12 h | Zaleca „highest quality video possible" |

Wspólny wzorzec rynku: duże kawałki (30–50 MB), prawdziwe wznawianie, wysyłka prosto do systemu transkodującego, brak kompresji po stronie użytkownika.

### 5.4 Przeglądarka

- `File.slice()` nie wczytuje pliku do pamięci — rozmiar pliku nie jest problemem dla samej wysyłki [Z].
- WebCodecs (np. biblioteka Mediabunny) koduje sprzętowo i strumieniowo, bez limitu 2 GB [D]. To realna alternatywa dla ffmpeg.wasm, ale nadal stratna, a kodery sprzętowe dają gorszą jakość przy tym samym bitrate niż x264 [S]. Traktuję to jako eksperyment na później.
- Background Fetch (wysyłka po zamknięciu karty) działa tylko w Chrome/Edge, nie ma go w Firefoksie ani Safari [D]. Nie nadaje się na podstawę.
- Web Worker nie przyspieszy wysyłki — wąskim gardłem jest sieć, nie procesor [S].
- Po odświeżeniu strony przeglądarka nie pamięta pliku; użytkownik musi wskazać go ponownie, a aplikacja może wtedy wznowić od zapisanego miejsca. Dotyczy to każdej technologii.

---

## 6. Warianty

### Wariant 0 — bez kodu (zrobić od razu)

1. Lovable → More → Storage → Settings → „Upload size limit" → **5 GB** → Save.
2. Zmierzyć: speedtest (upload) i prędkość z widżetu uploadu dla tego samego pliku 500 MB–1 GB.
3. Dla plików ≤5 GB przestać kompresować, jeśli łącze jest powyżej progu z sekcji 4.3.
4. W konsoli przeglądarki na produkcji wpisać `crossOriginIsolated` i przesłać wynik.

### Wariant A — tuning obecnego TUS

| | |
|---|---|
| Zmiany | (1) endpoint na `<ref>.storage.supabase.co`; (2) stały kawałek 48 MB zamiast wadliwej adaptacji; (3) stabilny odcisk bez UUID + odczyt ścieżki z zapisanego uploadu; (4) nie kasować obiektu przy błędzie sieci, dodać „Ponów" i wznawianie po zdarzeniu `online`; (5) ostrzeżenie `beforeunload`; (6) wyłączyć albo opisać uczciwie okno kompresji; (7) signed URL dla Mux 24 h |
| Pliki | `src/lib/uploadConstants.ts`, `src/hooks/useVideoStore.ts`, `src/hooks/useUploadQueue.ts`, `src/components/dashboard/UploadQueue.tsx`, `UploadDialog.tsx`, `CompressionPrompt.tsx`, `supabase/functions/submit-to-mux/index.ts` |
| Zysk czasu | Ok. 10–45% na łączu 50 Mb/s, 2–4× na 300 Mb/s, kilka procent na 20 Mb/s [S]. Do tego koniec restartów od zera. |
| Jakość | Bez zmian; lepiej, jeśli zniknie kompresja wstępna |
| Ryzyko | Niskie. Jedyna niewiadoma to kawałek >6 MB — testujemy jednym plikiem, przełącznik wraca do 6 MB |
| Koszt | 0 |
| Nakład | 0,5–1 dzień + testy |
| Od właściciela | Limit Lovable 5 GB; SQL niepotrzebny |
| Ograniczenie | Sufit 5 GB zostaje |

### Wariant B — Mux Direct Upload

| | |
|---|---|
| Zmiany | Nowa edge function `create-mux-upload` (z weryfikacją JWT) tworząca upload z `timeout` 24 h, `passthrough` = id filmu, `static_renditions: highest + audio-only`; wysyłka kawałkami 30–50 MB z przeglądarki; webhook obsługuje `video.upload.asset_created`, `video.upload.errored/cancelled`; `sync-mux-status` sprawdza też uploady |
| Pliki | nowa `supabase/functions/create-mux-upload/`, `supabase/config.toml`, `mux-webhook`, `sync-mux-status`, `useVideoStore.ts`, `useUploadQueue.ts`, `package.json` (`@mux/upchunk` albo własny uploader ok. 100 linii) |
| Miejsca zależne od oryginału w Supabase | `VideoPlayer.tsx:249–251` i `:412` (odtwarzanie przed gotowością Mux), `transcribe-video/index.ts:49, 62`, `get-embed-url/index.ts:75–77`, `generatePlayerCode.ts:417–420`, `useFFmpegConvert.ts:42–45`, `AdminUsersView.tsx:305, 353`. Zamienniki: `highest.mp4` i `audio.m4a` z Mux |
| Zysk czasu | Mniej żądań (5 GB: 171 zamiast 854), brak etapu Supabase→Mux, brak sufitu 5 GB. Realna prędkość z Polski — **do zmierzenia** |
| Jakość | Najlepsza możliwa: jedna generacja kompresji z oryginału |
| Ryzyko | Średnie: nieznana przepustowość do Mux; błąd #161 w UpChunk (stąd sugestia własnego prostego uploadera); brak wznowienia po odświeżeniu „z pudełka"; oryginał przestaje leżeć u nas |
| Koszt | Upload darmowy; kodowanie i przechowywanie jak dziś. Odpada magazyn i transfer Supabase dla tych plików |
| Nakład | 2–4 dni + testy |
| Od właściciela | Sekrety `MUX_TOKEN_ID` / `MUX_TOKEN_SECRET` już są w Lovable; potrzebny adres produkcyjny aplikacji (do `cors_origin`) i SQL z sekcji 7.2 |

Oryginału w Supabase przy tym wariancie nie da się zachować bez drugiej wysyłki tego samego pliku. Mux trzyma swój master i może wystawić go do pobrania na 24 h (`master_access: temporary`) [D].

### Wariant C — hybryda (zalecany cel)

Router w `uploadVideo`: flaga wyłączona → obecna ścieżka po tuningu A. Flaga włączona → pliki powyżej progu (np. >2 GB albo >5 GB) idą przez B, reszta i tryb „wideo + audio" zostają na TUS. Jeśli utworzenie uploadu w Mux się nie powiedzie, a plik ma ≤5 GB, aplikacja sama wraca na TUS.

### Wariant D — inny dostawca

Cloudflare Stream i Bunny nie dają nic szybszego niż B, a wymagają przepisania playera, embedu i webhooków, które dopiero co zostały dopracowane pod Mux. R2 jako magazyn oryginałów z równoległym multipart byłby najszybszy na bardzo szybkich łączach, ale wymaga nowego konta i podpisywania żądań w edge function. Nie teraz.

---

## 7. SQL — gotowe, **nie uruchomione**

### 7.1 Diagnostyka (tylko odczyt, bezpieczne)

```sql
-- Limity bucketów
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- 20 największych plików, jakie kiedykolwiek przeszły
select name,
       round((metadata->>'size')::numeric / 1073741824, 2) as rozmiar_gb,
       created_at
from storage.objects
where bucket_id = 'videos'
order by (metadata->>'size')::bigint desc nulls last
limit 20;

-- Stan filmów względem Mux
select processing_status, mux_status, count(*) as ile,
       round(sum(size)::numeric / 1073741824, 1) as razem_gb
from public.videos
group by 1, 2
order by 3 desc;
```

Drugi wynik powie, czy jakikolwiek plik >2 GB kiedykolwiek przeszedł — czyli czy limit Lovable był już podnoszony.

### 7.2 Wariant B / C (tylko dodaje kolumny, niczego nie usuwa)

```sql
alter table public.videos
  add column if not exists upload_backend text not null default 'supabase',
  add column if not exists mux_upload_id text;

create index if not exists videos_mux_upload_id_idx
  on public.videos (mux_upload_id) where mux_upload_id is not null;

create index if not exists videos_mux_asset_id_idx
  on public.videos (mux_asset_id) where mux_asset_id is not null;
```

`storage_path` zostaje `NOT NULL`. Dla filmów wysłanych prosto do Mux kod wpisze tam znacznik `mux-direct/<id>`, dzięki czemu wycofanie zmiany nie wymaga ruszania schematu.

### 7.3 Opcjonalnie: pomiary do testów porównawczych

```sql
create table if not exists public.upload_metrics (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  backend text not null,
  file_size bigint not null,
  chunk_size bigint,
  duration_ms bigint,
  avg_speed_bps bigint,
  retries integer not null default 0,
  resumed boolean not null default false,
  success boolean not null,
  error text,
  user_agent text
);

alter table public.upload_metrics enable row level security;

create policy "upload_metrics insert" on public.upload_metrics
  for insert to authenticated with check (true);

create policy "upload_metrics select" on public.upload_metrics
  for select to authenticated using (true);
```

---

## 8. Plan wdrożenia z bezpiecznym powrotem

| Etap | Co | Flaga | Powrót |
|------|----|-------|--------|
| 0 | Limit Lovable 5 GB, pomiar łącza, diagnostyka SQL 7.1 | — | Cofnięcie limitu w panelu |
| 1 | Wariant A za flagą `localStorage['upload.tuning']` (`'on'`/`'off'`), domyślnie wyłączone | tylko u właściciela | Usunięcie klucza z localStorage |
| 2 | Testy A (sekcja 9). Jeśli lepiej lub tak samo → domyślnie włączone | — | Jedna stała w `uploadConstants.ts` |
| 3 | SQL 7.2, edge function, wariant B za flagą `localStorage['upload.backend'] = 'mux-direct'` | tylko u właściciela | Flaga wyłączona = kod B w ogóle się nie wykonuje |
| 4 | Testy A/B. Jeśli B wygrywa dla dużych plików → router C z progiem rozmiaru | próg w stałej | Próg ustawiony na nieskończoność |

Zasada: obecna ścieżka (TUS 6 MB) zostaje w kodzie nietknięta jako ścieżka awaryjna do końca etapu 4.

---

## 9. Plan testów porównawczych

**Pliki:** 500 MB, 2 GB, 5 GB, 8–10 GB (ten ostatni tylko B). Najlepiej prawdziwe nagrania właściciela, w tym jedno o wysokim bitrate.

**Łącza:** domowe właściciela (kabel i Wi-Fi), hotspot LTE z telefonu, opcjonalnie dławienie w DevTools.

**Przeglądarki:** Chrome, Edge, Firefox; Safari osobno dla pliku >4 GB.

| Mierzymy | Jak |
|----------|-----|
| Czas wysyłki i średnia prędkość | Log `[upload] TUS success … elapsedSec` już istnieje (`useVideoStore.ts:417–422`); dla B analogiczny |
| Stosunek do łącza | prędkość z widżetu ÷ wynik speedtestu |
| Czas do „gotowe" | od końca wysyłki do `video.asset.ready` |
| Integralność | rozmiar w magazynie = rozmiar pliku; w Mux długość filmu = długość źródła |
| Jakość | ten sam film: po kompresji + Mux kontra oryginał + Mux, porównanie stopklatek 1080p w ruchu i w ciemnych scenach |

**Testy odporności (każdy wariant):** Wi-Fi wyłączone na 60 s; laptop uśpiony na 5 min; F5 w połowie i ponowne wskazanie pliku; zamknięcie karty; dwa pliki w kolejce.

**Warunek przejścia:** nowa ścieżka nie jest wolniejsza o więcej niż 5% w żadnym scenariuszu i nie gubi uploadu w żadnym teście odporności, w którym stara go gubi.

---

## 10. Czego potrzebuję od właściciela

1. Aktualna wartość „Upload size limit" w Lovable (More → Storage → Settings).
2. Wynik speedtestu (upload) z miejsca, gdzie zwykle wgrywa, oraz prędkość z widżetu dla tego samego dnia.
3. Typowy film: długość, rozmiar oryginału, rozmiar po kompresji, czym i jak długo kompresuje.
4. Wynik `crossOriginIsolated` z konsoli na produkcji i adres produkcyjny aplikacji.
5. Wyniki trzech zapytań z sekcji 7.1.
6. W panelu Mux: domyślna jakość wideo konta (`basic` czy `plus`).
7. Jeśli to możliwe: zrzut konsoli z nieudanego uploadu >2 GB (kod błędu rozstrzygnie, czy to limit, czy sieć).

---

## 11. Rzeczy zauważone przy okazji (poza zakresem)

- `submit-to-mux` ma `verify_jwt = false` i nie sprawdza użytkownika (`supabase/config.toml:3–4`) — nowa funkcja uploadu nie może powielić tego wzorca.
- Bucket `videos` pozwala anonimowym na wgrywanie i kasowanie (migracja `20260222134703…:37–39`).
- `deleteVideo` (`useVideoStore.ts:603–613`) kasuje plik i wiersz, ale nie usuwa zasobu w Mux — przechowywanie w Mux jest dalej naliczane.
- `mp4_support: "capped-1080p"` jest przestarzałe w Mux.

---

## 12. Ograniczenia tego researchu

- **Nie wykonałem żadnego testowego uploadu** — wymagałby zapisu do produkcyjnego magazynu. Wszystkie liczby o zysku czasu to szacunki oznaczone [S].
- Reddit był niedostępny: Fortress dostał ekran logowania, a agent-reach nie ma tu skonfigurowanego backendu Reddita ani X/Twittera. Głosy praktyków pochodzą z GitHub Issues (UpChunk, tus), forum Transloadit i wypowiedzi inżynierów Mux.
- Dokumentacji Bunny Stream i artykułu AWS o multipart nie udało się odczytać.
- Mux nie podaje publicznie maksymalnego rozmiaru pliku ani regionu serwerów odbiorczych.
- Zachowania hostowanego Supabase przy kawałkach >6 MB i przy `Upload-Concat` nie sprawdzałem na żywo — wnioski pochodzą z lektury kodu źródłowego.

---

## 13. Źródła

**Lovable**
- Storage, limity 2 GB / 5 GB: https://docs.lovable.dev/features/storage
- Usage and costs: https://docs.lovable.dev/features/usage-and-costs

**Supabase**
- Resumable uploads: https://supabase.com/docs/guides/storage/uploads/resumable-uploads
- File limits: https://supabase.com/docs/guides/storage/uploads/file-limits
- S3 uploads: https://supabase.com/docs/guides/storage/uploads/s3-uploads
- S3 authentication: https://supabase.com/docs/guides/storage/s3/authentication
- Upload FAQ: https://supabase.com/docs/guides/storage/uploads/faq
- 500 GB i ceny transferu (18.07.2025): https://supabase.com/blog/storage-500gb-uploads-cheaper-egress-pricing
- Kod serwera storage (konfiguracja TUS): https://github.com/supabase/storage/blob/master/src/config.ts , https://github.com/supabase/storage/blob/master/src/http/routes/tus/index.ts
- Dyskusja o zacinaniu na 6 MB: https://github.com/orgs/supabase/discussions/29676

**tus**
- tus-js-client API (chunkSize, parallelUploads): https://github.com/tus/tus-js-client/blob/main/docs/api.md
- @tus/s3-store (lista rozszerzeń): https://github.com/tus/tus-node-server/blob/main/packages/s3-store/src/index.ts
- Forum Transloadit, „Uppy Tus uploading too slow": https://transloadit.com/forum/t/uppy-tus-protocol-uploading-too-slow/17386/

**Mux**
- Upload files directly: https://www.mux.com/docs/guides/upload-files-directly
- Create direct upload (API): https://www.mux.com/docs/api-reference/video/direct-uploads/create-direct-upload
- Mux Uploader — funkcje: https://www.mux.com/docs/guides/uploader-web-core-functionality
- Minimize processing time: https://www.mux.com/docs/guides/minimize-processing-time
- Video quality levels: https://www.mux.com/docs/guides/use-video-quality-levels
- Domyślna jakość (28.08.2024): https://www.mux.com/docs/changelog/encoding-tiers-rename-and-default-video-quality
- Static MP4 renditions: https://www.mux.com/docs/guides/enable-static-mp4-renditions
- Zmiana domeny uploadu: https://www.mux.com/docs/changelog/direct-upload-domain-change
- Cennik: https://www.mux.com/docs/pricing/overview , https://www.mux.com/pricing.md
- UpChunk README: https://github.com/muxinc/upchunk
- UpChunk #116 (równoległe kawałki): https://github.com/muxinc/upchunk/issues/116
- UpChunk #21 (wznowienie po odświeżeniu): https://github.com/muxinc/upchunk/issues/21
- UpChunk #134 (Safari 4 GB+): https://github.com/muxinc/upchunk/issues/134
- UpChunk #161 (uszkodzenie przy offline/online): https://github.com/muxinc/upchunk/issues/161
- UpChunk #89 (pamięć): https://github.com/muxinc/upchunk/issues/89

**Inni dostawcy i przeglądarka**
- Cloudflare Stream, resumable uploads: https://developers.cloudflare.com/stream/uploading-videos/resumable-uploads/
- Cloudflare R2 multipart: https://developers.cloudflare.com/r2/objects/multipart-objects/
- Cloudflare o szybkości uploadu HTTP/2: https://blog.cloudflare.com/delivering-http-2-upload-speed-improvements/
- YouTube, zalecenia dla plików: https://support.google.com/youtube/answer/4603579
- ffmpeg.wasm FAQ (limit 2 GB): https://ffmpegwasm.netlify.app/docs/faq
- Mediabunny: https://mediabunny.dev/ ; benchmark Remotion: https://www.remotion.dev/blog/mediabunny
- Background Fetch API: https://developer.mozilla.org/en-US/docs/Web/API/Background_Fetch_API
- Zakresy adresów AWS (region projektu): https://ip-ranges.amazonaws.com/ip-ranges.json
