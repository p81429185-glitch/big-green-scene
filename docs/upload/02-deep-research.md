# Szybszy upload dużych plików wideo — deep research

> Data: 2026-12-18. Status dokumentu: **v2** — sekcja Mux zweryfikowana na docs.mux.com i w README UpChunk.
> Zakres: tylko analiza. Żaden plik kodu nie został zmieniony. SQL z sekcji 9 jest do wklejenia ręcznie — nie został uruchomiony.
> Wszystkie czasy w sekcjach 0 i 7 to **szacunki [R]**, nie pomiary — nikt nie publikuje pomiarów dla plików 5–20 GB z przeglądarki (sekcja 11).
>
> **Legenda liczb:** **[P]** źródło pierwotne (oficjalna dokumentacja, kod źródłowy, cennik dostawcy) · **[W]** źródło wtórne (blog, artykuł, forum) · **[R]** własny szacunek (arytmetyka podana).

---

## 0. TL;DR — co zrobić, w kolejności wpływ / nakład

| # | Rekomendacja | Zysk | Nakład | Ryzyko |
|---|---|---|---|---|
| 1 | **Sprawdzić limit uploadu w Lovable: Więcej → Storage → Settings → „Upload size limit"**. Domyślnie to **2 GB**, maksimum **5 GB** [P] | Prawdopodobna przyczyna „ściany ~2 GB" — i powód, dla którego w ogóle trzeba kompresować | 1 klik | Brak |
| 2 | **Przestać kompresować przed uploadem** — w aplikacji i w programie zewnętrznym; wysyłać oryginał | Znika cały czas kodowania (minuty do godzin, zależnie od narzędzia). Jakość rośnie: jedna generacja stratna mniej | Żaden (zmiana nawyku) + mała zmiana UI | Większy plik = dłuższy upload o różnicę rozmiaru; przy łączu ≥ 100 Mb/s wychodzi podobnie lub szybciej (7.1), a jakość jest lepsza; przy wolnym łączu i źródle o bardzo wysokim bitrate kompresja bywa szybsza — wtedy eksport ≥ 8 Mb/s (1080p) / 20 Mb/s (4K), nie 5 |
| 3 | **Upload TUS na bezpośredni host storage** `https://<ref>.storage.supabase.co` zamiast `https://<ref>.supabase.co` | Supabase: „greatly improve performance when uploading large files" [P] — bez opublikowanej liczby | 1 linia | Niskie; łatwy powrót |
| 4 | **Wydłużyć signed URL dla Mux z 1 h do 24 h** | Usuwa ryzyko, że Mux nie zdąży pobrać dużego pliku / ponowi pobieranie po wygaśnięciu | 1 linia | Brak |
| 5 | **Docelowo: upload prosto do Mux (Direct Upload + UpChunk)** — najpierw tylko dla plików > 5 GB, z obecnym TUS jako fallback | Jeden transfer zamiast dwóch, chunki 30 MB+ zamiast 6 MB, brak limitu 5 GB Lovable, przetwarzanie startuje zaraz po uploadzie | Średni (1 nowa Edge Function, 1 gałąź w webhooku, nowa ścieżka w uploaderze, SQL z sekcji 9) | Średnie; oryginał nie leży już w Supabase (8.2); UpChunk **nie wznawia po przeładowaniu strony** — trzeba to dopisać i przetestować (7.2) |
| 5a | **Usunąć `mp4_support: "capped-1080p"` z `submit-to-mux`**, jeśli pliki MP4 z Mux nie są używane (w kodzie nie ma ani jednego odwołania do nich) | Oszczędność: przygotowanie MP4 kosztuje $0,008–$0,048 za minutę wideo + przechowywanie [P] | 1 linia | Brak, o ile MP4 faktycznie nie są potrzebne |
| 6 | **Jeśli oryginał MUSI zostać u Ciebie i/lub łącze ≥ 300 Mb/s: Cloudflare R2 multipart (4–6 części równolegle) + Mux pobiera z R2** | Najszybszy „surowy" upload, pliki do 5 TiB [P], zero opłat za egress [P] | Większy (konto Cloudflare, 4 sekrety, 3–5 endpointów podpisujących) | Średnie; nowy dostawca |

**Trzy najważniejsze wnioski:**

1. **Kompresja jest skutkiem limitu rozmiaru, a nie rozwiązaniem — i to ona psuje jakość.** Wbudowana kompresja w aplikacji dziś w ogóle się nie uruchamia (adres rdzenia ffmpeg zwraca 404 — sprawdzone, sekcja 1), więc kompresowanie odbywa się poza aplikacją, żeby zmieścić się w limicie. Po zdjęciu limitu (pkt 1 i 5) przestaje być potrzebne. Żadna z badanych platform (YouTube, Vimeo, Wistia, Mux, Cloudflare, Bunny, Frame.io) nie przekodowuje pliku w przeglądarce przed wysyłką; ffmpeg.wasm kodowałby ok. 0,08–0,5× czasu rzeczywistego [P/W/R].
2. **Obecny upload jest strukturalnie wolny na szybkim łączu:** 6 MB na żądanie × 1 strumień = ok. 320 kolejnych żądań na 2 GB i ok. 800 na 5 GB [R]. Serwer TUS Supabase nie obsługuje rozszerzenia `concatenation` [P], więc `parallelUploads > 1` nie zadziała nigdy — zrównoleglenie wymaga zmiany protokołu (S3 multipart) albo celu (Mux / R2).
3. **Plików 5–20 GB nie da się trzymać w storage Lovable Cloud** (twardy sufit 5 GB [P]), niezależnie od SQL. Dla takich plików jedyne realne drogi to: prosto do Mux, albo zewnętrzny object storage (R2), albo przeniesienie backendu na własny projekt Supabase Pro (limit do 500 GB [P]).

**Uczciwe zastrzeżenie o zysku:** przy łączu 50–100 Mb/s wąskim gardłem jest samo łącze. Zmiana architektury (pkt 5–6) da tam ok. 10–30% krótszy upload [R]; duży zysk daje dopiero przy ≥ 300 Mb/s (2–3×) [R]. Natomiast zdjęcie limitu rozmiaru (pkt 1, 5) i rezygnacja z kompresji (pkt 2) działają na każdym łączu.

**Zgodność z drugim raportem** (`docs/upload/01-research-rynek-i-kod.md`, powstał niezależnie): te same wnioski co do limitu Lovable 2/5 GB, braku równoległości w TUS Supabase, hosta bezpośredniego i Mux Direct Upload. Dwa ustalenia z tamtego raportu sprawdziłem osobno i potwierdzam: adres rdzenia ffmpeg zwraca 404, a wznawianie uploadu po przeładowaniu strony nie działa (sekcja 1).

---

## 1. Diagnoza obecnego stanu (z kodu w repo)

| Element | Jak jest dziś | Gdzie w kodzie | Problem |
|---|---|---|---|
| Kompresja | ffmpeg.wasm, rdzeń **jednowątkowy** `@ffmpeg/core-st@0.12.6`; cały plik kopiowany do pamięci WASM (`fetchFile` → `writeFile`); twardy próg 2 GB; `libx264 -preset fast -b:v 5M` (1080p) / `15M` (4K), `aac 128k` | `src/hooks/useVideoCompression.ts:58, 112–113, 140` | Bardzo wolno; limit 2 GB; **5 Mb/s to mniej niż zalecają YouTube (8–12), Vimeo (10–20) i sam Mux (7)** [P]; druga generacja stratna przed transkodowaniem Mux |
| **Kompresja faktycznie nie działa** | Adres rdzenia `https://unpkg.com/@ffmpeg/core-st@0.12.6/dist/umd/ffmpeg-core.js` zwraca **HTTP 404** (sprawdzone 2026-12-18; `@ffmpeg/core@0.12.6` pod tym samym układem zwraca 200). Ładowanie rzuca błąd → `compressVideo` zwraca `null` → okno woła `onSkip()` → **idzie oryginał, bez komunikatu** | `useVideoCompression.ts:58`, `CompressionPrompt.tsx:43–48` | Użytkownik myśli, że skompresował, a nie skompresował. Realna kompresja odbywa się więc poza aplikacją. Naprawianie tego adresu **nie jest zalecane** (sekcja 4) |
| Kiedy kompresja się pojawia | Okno kompresji dla pojedynczego pliku > 100 MB | `src/components/dashboard/UploadDialog.tsx:128` | Każdy duży plik przechodzi przez pytanie o kompresję |
| **Wznawianie jest tylko z nazwy** | Odcisk do wznawiania zawiera `storagePath`, a ten dostaje nowy losowy UUID przy każdym uploadzie → po przeładowaniu strony `findPreviousUploads()` nigdy nic nie znajdzie. Po błędzie obiekt jest kasowany ze storage | `useVideoStore.ts:327–328, 501, 593` | Przeładowanie strony, uśpienie laptopa albo przerwa w sieci dłuższa niż suma `retryDelays` (~37 s) = start od zera. Przy plikach wielogigabajtowych to główne źródło „czasem się wywala" |
| Protokół uploadu | tus-js-client 4.3.1 → Supabase Storage | `src/hooks/useVideoStore.ts:312–319` | — |
| Host uploadu | `${VITE_SUPABASE_URL}/storage/v1/upload/resumable` (host ogólny) | `useVideoStore.ts:313` | Supabase zaleca host bezpośredni `<ref>.storage.supabase.co` dla dużych plików [P] |
| Rozmiar chunka | Start 6 MB; po pomiarze prędkości **następny** upload dostaje 12 lub 24 MB | `src/lib/uploadConstants.ts`, `useVideoStore.ts:316, 380–401` | Dokumentacja Supabase: „it must be set to 6MB (for now) do not change it" [P]. 12/24 MB to odstępstwo od oficjalnej instrukcji — możliwe źródło nieregularnych błędów (hipoteza H3) |
| Równoległość | `parallelUploads: 1` | `useVideoStore.ts:319` | Poprawnie: serwer nie wspiera `concatenation` [P]. Komentarz w kodzie („TUS spec allows arbitrary concurrency") nie dotyczy Supabase |
| Limit rozmiaru | `MAX_FILE_SIZE = 5 GB`, bucket `file_size_limit = 5368709120` | `uploadConstants.ts`, migracje `20260222160006…`, `20260224145554…` | Limit globalny Lovable (domyślnie 2 GB, maks. 5 GB [P]) ma pierwszeństwo przed limitem bucketa [P] |
| Przekazanie do Mux | Edge Function tworzy signed URL ważny **3600 s** i woła `POST /video/v1/assets` z `input.url`; Mux **pobiera** plik z Supabase | `supabase/functions/submit-to-mux/index.ts:18, 33–44` | Drugi pełny transfer pliku; 1 h ważności to mało dla wielogigabajtowych plików; `mp4_support: "capped-1080p"` jest przestarzałe [P] |
| Rola oryginału w Supabase | Odtwarzanie awaryjne zanim Mux skończy, tryb embed „bez Mux", transkrypcja (pobiera tylko pierwsze 20 MB) | `src/pages/VideoPlayer.tsx:249–251, 412`, `get-embed-url`, `transcribe-video/index.ts:10` | Te trzy funkcje zależą od `storage_path` — ważne przy architekturze „prosto do Mux" |
| Bezpieczeństwo funkcji | `verify_jwt = false` dla funkcji Mux | `supabase/config.toml` | Nowa funkcja wydająca URL-e uploadu **musi** sprawdzać JWT, inaczej każdy może wgrywać na Twój rachunek Mux |

### Hipotezy przyczyn „> 2 GB się nie wgrywa / crashuje" (do potwierdzenia jednym testem każda)

| # | Hipoteza | Jak sprawdzić | Podstawa |
|---|---|---|---|
| H1 | Limit globalny storage w Lovable stoi na domyślnych **2 GB** — plik jest odrzucany (przy tworzeniu uploadu albo dopiero na końcu; do odczytania w konsoli) | Lovable → Więcej → Storage → Settings → „Upload size limit"; ewentualnie upload pliku 2,5 GB **bez kompresji** i odczyt błędu w konsoli (`[upload] TUS error`, status 413) | Lovable: 2 GB domyślnie, maks. 5 GB [P]; zgłoszenie o 413 na ostatnim chunku [W] |
| H2 | Długi upload bez działającego wznawiania: każda przerwa > ~37 s, uśpienie komputera lub F5 kasuje postęp; im większy plik, tym większa szansa | W konsoli: `[upload] TUS error` w środku uploadu; test z wyłączeniem Wi-Fi na 60 s | Kod: `useVideoStore.ts:315, 327–328, 501, 593` |
| H2b | Kompresja w aplikacji nie jest przyczyną awarii, bo się nie ładuje (404). Gdyby została naprawiona: limit 2 GB wejścia [P] i 2–3 kopie pliku w RAM | W konsoli: błąd ładowania `ffmpeg-core.js`; `crossOriginIsolated` | ffmpeg.wasm FAQ [P]; test adresu |
| H3 | Drugi i kolejne uploady w tej samej sesji idą chunkiem 12/24 MB, wbrew instrukcji „6 MB, nie zmieniać" | W konsoli szukać `[adaptive-chunk] … selected chunk size`; porównać powodzenie pierwszego i kolejnych uploadów | Dokumentacja Supabase [P]; zachowanie hostowanej usługi dla innych rozmiarów — niepotwierdzone |
| H4 | Mux nie zdąża pobrać pliku w 1 h albo ponawia pobieranie po wygaśnięciu URL | Logi `submit-to-mux` / status assetu `errored` dla dużych plików | `createSignedUrl(…, 3600)` w kodzie |

---

## 2. Jak robią to duże platformy

### 2.1 Tabela porównawcza protokołów (wszystko [P], o ile nie zaznaczono)

| Platforma | Protokół | Chunk / część | Równolegle? | Maks. plik | Życie niedokończonego uploadu |
|---|---|---|---|---|---|
| YouTube | własny „resumable" Google (session URI) | wielokrotność 256 KB, stały | nie | 256 GB lub 12 h | „finite lifetime" (bez liczby) |
| Google Drive / GCS | ten sam | wielokrotność 256 KiB; GCS: „co najmniej 8 MiB", najlepiej jeden chunk | nie | — | 1 tydzień |
| **Mux Direct Upload** | resumable PUT w stylu Google (odpowiedź 308) | wielokrotność 256 KiB; UpChunk domyślnie 30 720 kB, dynamicznie 256–512 000 kB | nie — protokół jest sekwencyjny (jeden offset); dokumentacja nie wspomina o równoległości | brak udokumentowanego limitu rozmiaru; maks. długość assetu 12 h | `timeout` domyślnie 3600 s, maks. 604 800 s (7 dni) |
| Vimeo | tus 1.0.0 | **zalecane 128–512 MB** | nie | 300 GB / 24 h | — |
| Cloudflare Stream | tus | min. 5 MiB, **zalecane 50 MiB**, maks. 200 MiB | nie udokumentowano | 30 GB domyślnie | — |
| Bunny Stream | tus (podpis SHA256) | — | nie udokumentowano | 230 GB / 72 h | do wygaśnięcia podpisu lub ~48 h bezczynności |
| api.video | własny chunked (`part N/*`) | min. 5 MiB; SDK domyślnie 50 MB, maks. 128 MB | **tak** | — | — |
| Frame.io V4 | **S3 multipart**, presigned URL na część | rozmiar narzuca API | **tak**, SDK 5 wątków | 5 TB | — |
| Dropbox | upload session | ≤ 150 MiB/żądanie; tryb concurrent: wielokrotność 4 MiB | **tak** | ~2 TiB | 7 dni |
| Wistia | zwykły POST multipart/form-data | brak chunków | nie | 26 GB [P wg snippetu] | brak wznawiania |
| **Supabase TUS (obecnie)** | tus | **6 MB (wymagane)** | **nie** (brak `concatenation`) | 5 GB na Lovable / 500 GB na własnym Pro | 24 h |

### 2.2 Wspólne wzorce — co faktycznie sprawia, że jest szybko i odpornie

1. **Bajty nigdy nie idą przez serwer aplikacji.** Backend wydaje krótkotrwałe uprawnienie (presigned URL, session URI, podpis), przeglądarka wysyła prosto do warstwy ingestu/storage [P — Frame.io, Cloudflare, Bunny, api.video, Mux, Vimeo].
2. **Dwie szkoły wydajności:**
   - *sekwencyjna z dużymi chunkami* (Google/YouTube/Mux, tus u Vimeo i Cloudflare): jeden strumień, chunki 30–500 MB, mało żądań;
   - *równoległa z niezależnymi częściami* (S3 multipart u Frame.io, Dropbox concurrent, api.video): 4–6 połączeń naraz.
   **Obecna konfiguracja (mały chunk + jeden strumień) nie należy do żadnej z nich** — łączy wady obu.
3. **Wznawianie od offsetu / od części**, sesje żyją od 24 h do 7 dni, retry z rosnącym odstępem (typowo `[0, 3000, 5000, 10000, 20000]` ms [P — Cloudflare, Bunny]).
4. **„Najpierw cokolwiek oglądalnego":** YouTube najpierw przetwarza niską jakość („initially be processed in low quality" [P]; 4K/60 min do 4 h na pełną jakość [P]); Cloudflare oznacza wideo `ready`, zanim skończy wszystkie poziomy [P]; Mux koduje just-in-time — mediana do gotowości 2,0 s (0–1 min), 9,0 s (5–20 min), 46,4 s (20–60 min), 93,5 s (60+ min) [P, dane z 2023]; Bunny „Early-Play" odtwarza oryginał do końca kodowania [P]. Twoja aplikacja już robi wariant Early-Play (odtwarza plik z Supabase, zanim Mux skończy).
5. **Nikt nie kompresuje w przeglądarce.** Platformy publikują ustawienia eksportu z programu montażowego i kodują po swojej stronie [P]. Jedyny udokumentowany wyjątek to natywne SDK Mux na iOS/Android: konwertuje **tylko** wejścia niestandardowe, zgodne przepuszcza bez zmian, a przy błędzie wysyła oryginał [P].
6. Nie znaleziono żadnego pierwotnego potwierdzenia, że ktokolwiek zaczyna transkodowanie **w trakcie** uploadu gotowego pliku — nie przyjmować tego jako faktu.

### 2.3 Opublikowane pomiary (jest ich mało)

| Pomiar | Wynik | Etykieta |
|---|---|---|
| AWS, przeglądarka, plik 485 MB, łącze 79 Mb/s, bucket w US East | 1 żądanie: 72 s; multipart 5 MB × 6 równolegle: ~45 s (−38%); + Transfer Acceleration: 28 s (−61%) | [P], 2023 |
| tus-js-client, klient ~186 Mb/s, serwer za Nginx | 1 strumień, chunk 20 MB: 3–4 MB/s; 5 równolegle, chunk 100 MB: 17–18 MB/s; 8 równolegle: ~19 MB/s (≈5×) | [P — zgłoszenie użytkownika, jeden pomiar, zmieniano dwie rzeczy naraz] |
| ESnet, TCP: strata 1 pakietu na 22 000 przy RTT 90 ms | 490 Mb/s zamiast 8,2 Gb/s (~17× wolniej) | [P] |
| Cloudflare, HTTP/2 z oknem 64 KB, 200 Mb/s, RTT 40 ms | upload „prawie o połowę" wolniejszy niż HTTP/1.1; po autotuningu okna ~3× szybciej | [P], 2020 |
| Frame.io „do 5× szybciej", AWS TA „50–500%" | deklaracje marketingowe bez metodologii | [P] |

Brak jakiegokolwiek opublikowanego pomiaru dla plików 5–20 GB z przeglądarki oraz dla Supabase TUS. **Własny pomiar przed/po jest konieczny** (sekcja 10).

---

## 3. Fizyka uploadu i konkretne ustawienia

### 3.1 Dlaczego mały chunk × jeden strumień jest wolny

- Każdy chunk to osobne żądanie HTTP: runda do serwera, blokada uploadu w Postgresie, zapis części do S3, odpowiedź — dopiero potem następny [P — kod serwera Supabase Storage]. Przepustowość ogranicza czas obsługi żądania, a nie łącze.
- Dokumentacja tus-js-client: `chunkSize` — „**Do not set this value**, unless you are being forced to"; „A small chunk size (less than a few MBs) may reduce the upload performance dramatically" [P]. 6 MB jest wymuszone wyłącznie przez Supabase.
- Liczba żądań przy 6 MiB [R]: 2 GB → 2·10⁹ / 6 291 456 ≈ **318**; 5 GB ≈ **795**; 10 GB ≈ 1 590; 20 GB ≈ **3 179**.
- Model [R]: `czas = 8·S/U + N·t_o`, gdzie `t_o` to narzut jednego żądania. Przy `t_o = 0,5 s` (założenie; realnie 0,3–1,0 s zależnie od regionu projektu) efektywna prędkość dla chunka 6 MiB wynosi: przy łączu 50 Mb/s ≈ 33 Mb/s, przy 100 Mb/s ≈ 50 Mb/s, przy 300 Mb/s ≈ **75 Mb/s** (6 MiB = 50,3 Mbit; 50,3 / (50,3/U + 0,5)). Im szybsze łącze, tym większa strata.

### 3.2 Jeden strumień czy wiele

- Pojedyncze połączenie TCP nie zawsze wysyca łącze: przy stratach pakietów i dużym RTT okno przeciążenia rośnie wolno (ESnet, wyżej [P]). Równoległe strumienie obchodzą to ograniczenie.
- Gdy wąskim gardłem jest sam uplink (typowe 50–100 Mb/s), równoległość nie da nic ponad fizyczną przepustowość [R].
- HTTP/1.1: przeglądarki otwierają do 6 połączeń na host — stąd domyślne `limit: 6` w Uppy [P] i 5 wątków Frame.io [P]. HTTP/2: wiele strumieni w jednym połączeniu TCP, więc „równoległość" nie omija strat pakietów, a okno flow-control startuje od 65 535 B [P — Chromium]. HTTP/3: w Firefoksie do wersji 121 upload bywał ~3× wolniejszy niż w Chrome (8 GB: 28 vs 8 min) — naprawione w Firefox 122 [P].
- **Praktyczny punkt startowy: 4 części równolegle na desktopie, 2 na telefonie, maks. 6** [R na podstawie wartości domyślnych Uppy, Frame.io i testu AWS].

### 3.3 Rozmiar chunka — rekomendacje

| Sytuacja | Wartość | Uzasadnienie |
|---|---|---|
| Supabase TUS (zostaje jako fallback) | **dokładnie 6 MiB** | „do not change it" [P] |
| Protokół sekwencyjny (Mux/GCS, tus bez limitu) | **30–64 MB**, na stabilnym łączu do 128–256 MB | UpChunk 30 MB domyślnie [P]; Cloudflare 50 MiB [P]; Vimeo 128–512 MB [P]; GCS ≥ 8 MiB [P] |
| S3 multipart równolegle (R2) | **64 MiB stałe**, 4 równolegle | 20 GB = ~299 części [R]; R2 wymaga równych części [P]; przykład wdrożenia: 64 MiB × 4 [W] |
| Twarde limity S3/R2 | część 5 MiB–5 GiB, maks. 10 000 części | [P] |

Kompromis: większy chunk = mniej żądań, ale po zerwaniu traci się więcej (do całego chunka). Przy 64 MiB i 100 Mb/s strata to maks. ~5 s pracy [R: 537 Mbit / 100].

### 3.4 Retry i wznawianie

- Retry: wykładniczo z jitterem. Wzorzec AWS SDK: `delay = random(0,1) × min(20 s, base × 2^próba)` [P]. Dla uploadu praktycznie: `[0, 3000, 5000, 10000, 20000]` ms (Cloudflare [P]) lub wydłużone o `60000, 60000` (Bunny [P]). Licznik prób w tus-js-client zeruje się po każdym udanym chunku [P] — to dobre zachowanie, warto je zachować w każdej nowej ścieżce.
- Nie ponawiać po 401/403 (już jest w kodzie); ponawiać 408, 429, 500, 502, 503, 504 i błędy sieci.
- **Wznowienie po zamknięciu karty:** stan (URL uploadu / `uploadId` + lista części) zapisany w `localStorage`/IndexedDB; **użytkownik musi ponownie wskazać plik** — strona nie ma do niego dostępu po restarcie. Wyjątek: File System Access API (uchwyt pliku w IndexedDB + `requestPermission()`), ale tylko Chromium desktop 86+ i Chrome Android 132+; Firefox i Safari — nie [P].
- **Upload w tle po zamknięciu karty — realnie nie działa:** Background Fetch tylko w Chromium (status „experimental"; Firefox/Safari nie) [P], a przy wdrożeniu przyjmował wyłącznie żądania bez body (aktualność niezweryfikowana) [P]; Background Sync tylko Chromium [P]; Service Worker nie utrzyma wielogodzinnego uploadu. **Wniosek: karta musi zostać otwarta.**
- Karta w tle: Chrome dławi timery (po 5 min ukrycia do 1×/min), ale nie same żądania sieciowe [P]. Karty nie są zamrażane/odrzucane m.in. gdy aktualizują tytuł lub favicon [P] — warto pokazywać postęp w tytule karty.
- Uśpienie komputera: **Screen Wake Lock** (`navigator.wakeLock.request('screen')`) — Chrome 84+, Firefox 126+, Safari 16.4+ [P]. Plus ostrzeżenie `beforeunload` tylko na czas aktywnego uploadu [P].

### 3.5 Pamięć — jak nie wysypać karty przy 10–20 GB

- `File` to leniwy uchwyt; `file.slice(a, b)` nie czyta danych. Bezpieczny wzorzec: wysyłać `Blob` z `slice()` jako body żądania — przeglądarka strumieniuje z dysku. Tak działają tus-js-client, UpChunk i `@aws-sdk/lib-storage`.
- **Czego nie wolno robić dla dużych plików:** `file.arrayBuffer()` / `FileReader.readAsArrayBuffer` na całym pliku (w Chromium pada tuż poniżej 2 GiB [W]); kopiowanie do systemu plików WASM (`fetchFile` + `writeFile` — dokładnie to robi dziś kompresja); UpChunk `useLargeFileWorkaround` (czyta cały plik do RAM [P]).
- WASM 32-bit: 2 GB, od Chrome 83 do 4 GB na całą stertę [P]. ffmpeg.wasm: „2 GB, which is a hard limit" [P].
- Sumy kontrolne: tus-js-client nie implementuje rozszerzenia Checksum [P], serwer Supabase też nie [P]. S3/R2 zwraca ETag na część. Jeśli potrzebna własna weryfikacja: hash strumieniowy w Web Workerze (hash-wasm MD5 ~850 MB/s [P]) — przy 20 GB to ok. 24 s [R]. Obecna kontrola „rozmiar w storage = rozmiar pliku" jest rozsądnym minimum.
- Streaming body (`fetch` + `ReadableStream`, `duplex: 'half'`) — tylko Chromium 105+ i tylko HTTP/2/3 [P]; nie opierać na tym rozwiązania.

---

## 4. Kompresja po stronie klienta — kiedy ma sens, a kiedy szkodzi

### 4.1 Werdykt

**Domyślnie nie kompresować.** Kompresja ma sens tylko wtedy, gdy jednocześnie: (a) źródło ma bitrate wyraźnie powyżej tego, co platforma uznaje za „standard input", (b) łącze jest wolne, (c) koder jest sprzętowy (WebCodecs), nie ffmpeg.wasm.

### 4.2 Jakość — dlaczego obecne ustawienie szkodzi

| Kto | Zalecany bitrate pliku źródłowego 1080p | 4K |
|---|---|---|
| YouTube [P] | 8 Mb/s (24–30 kl./s), 12 Mb/s (48–60 kl./s) | 35–45 / 53–68 Mb/s |
| Vimeo [P] | 10–20 Mb/s | 30–60 Mb/s |
| Wistia [P] | 5–8 Mb/s | — |
| Mux „standard input" [P] | **≤ 8 Mb/s** (szczyt GOP ≤ 16 Mb/s), własny przepis ffmpeg: 7 Mb/s | ≤ 20 Mb/s, przepis: 18 Mb/s |
| **Obecna aplikacja** | **5 Mb/s** | **15 Mb/s** |

- Każde stratne przekodowanie dokłada straty do poprzedniego („generation loss") [W]; transkodowany materiał jest gorszy niż bezpośrednie kodowanie oryginału przy tym samym bitrate końcowym [P — arXiv 1702.07548].
- Jedyny znaleziony pomiar dwóch generacji (hobbystyczny test YouTube 4K, VMAF końcowego strumienia względem mastera) [W]: master bezstratny 99,92; H.264 100 Mb/s 99,07; 60 Mb/s 98,96; **40 Mb/s 97,46**. Obecne 15 Mb/s dla 4K jest 2,7× niżej niż najniższy testowany punkt — strata będzie większa niż 2,5 pkt VMAF [R]. Dla „5 Mb/s 1080p → drabinka HLS" nie ma opublikowanego pomiaru.
- Mux nigdy nie odzyska detali usuniętych przed uploadem. Dla materiału 1080p60, dynamicznego lub nagrań ekranu 5 Mb/s jest najsłabszym ogniwem całego łańcucha.

### 4.3 Szybkość — ffmpeg.wasm vs WebCodecs

| | ffmpeg.wasm (obecnie) | WebCodecs (sprzętowo) |
|---|---|---|
| Prędkość względem natywnego ffmpeg | 0,04× (1 wątek), 0,08× (wielowątkowy) [P] | — |
| Prędkość 1080p | ok. 0,1–0,5× czasu rzeczywistego na typowym sprzęcie [R z P/W]; oficjalny test 720p: 0,078× [R z P] | średnia półka 80–100 kl./s, wysoka do 200 kl./s [W] = 2,7–6× dla 30 kl./s, 1,3–3,3× dla 60 kl./s [R] |
| 4K | praktycznie nieużywalne | ~52 kl./s na M2 Pro [W] = 1,7× dla 4K30 [R] |
| Limit pliku | 2 GB wejścia [P]; WORKERFS zdejmuje limit wejścia, ale wyjście dalej w pamięci WASM [W] | brak (odczyt `File.slice`, zapis strumieniowy — Mediabunny [P]) |
| Kontrola jakości | pełna (CRF, presety) | tylko średni bitrate, bez presetów/CRF/B-klatek/2 przebiegów [P] |
| Jakość przy tym samym bitrate | libx264 — wzorzec | H.264 sprzętowy potrzebuje ok. 5–10% więcej bitrate niż x264 medium (NVENC z najlepszymi ustawieniami) [W]; w przeglądarce różnica zapewne większa [R] |
| Wsparcie | wszędzie, gdzie jest WASM; wielowątkowość wymaga COOP/COEP | Chrome/Edge 94+, Firefox desktop 130+, Safari pełne od 26.0; Firefox Android — brak [P]. Kodowanie H.264: 99,6% sesji, AAC: 92% [W] |
| Utrzymanie | ostatnie wydanie 2025-01-07, baza FFmpeg 5.1 (2022) [P] | standard W3C; biblioteka Mediabunny (MPL-2.0) aktywna; `@remotion/webcodecs` wycofywane na jej rzecz [P] |

### 4.4 Próg opłacalności [R]

Kompresja skraca łączny czas tylko gdy **`U < k × (b_źródła − b_wyjścia)`**, gdzie `U` = upload w Mb/s, `k` = prędkość kodowania w krotnościach czasu rzeczywistego. Długość filmu skraca się w równaniu — próg od niej nie zależy.

Przykład: plik 10 GB, 1080p60, 50 Mb/s (26 min 40 s materiału) → wyjście 8 Mb/s (1,6 GB):

| Łącze | Wyślij oryginał | ffmpeg.wasm (k = 0,3) | WebCodecs (k = 1,5) | WebCodecs (k = 3) |
|---|---|---|---|---|
| 20 Mb/s | 66,7 min | 99,6 min — wolniej | 28,4 min | 19,6 min |
| 50 Mb/s | 26,7 min | 93,2 min — wolniej | 22,1 min | 13,2 min |
| 100 Mb/s | 13,3 min | 91,0 min — wolniej | 19,9 min — wolniej | 11,0 min |
| 300 Mb/s | 4,4 min | 89,6 min — wolniej | 18,5 min — wolniej | 9,6 min — wolniej |
| Próg `U*` | — | 12,6 Mb/s | 63 Mb/s | 126 Mb/s |

Dla źródła tylko trochę ponad limit (1080p30, 12 → 8 Mb/s) próg wynosi 1,2 Mb/s dla ffmpeg.wasm i 12 Mb/s dla WebCodecs — **kompresowanie umiarkowanych plików prawie nigdy się nie opłaca**.

### 4.5 Reguła decyzyjna (wzorowana na SDK Mux [P])

1. Źródło to H.264/HEVC + AAC, ≤ 8 Mb/s przy ≤ 1080p (≤ 20 Mb/s przy 4K) → **wysyłaj bez zmian**. Kompresja to czysta strata czasu i jakości.
2. Źródło ponad limit (telefon 4K, kamera, OBS 20–100 Mb/s) → **domyślnie wysyłaj bez zmian**; Mux sam zrobi kodowanie pośrednie (wydłuża to przetwarzanie po jego stronie, zdarzenie `video.asset.non_standard_input_detected` [P]).
3. Opcjonalny tryb „wolne łącze" (etap późniejszy): WebCodecs + Mediabunny, cel **8 Mb/s dla 1080p / 20 Mb/s dla 4K** (górna granica „standard input"), ścieżka audio kopiowana bez przekodowania, bez skalowania w górę, przy jakimkolwiek błędzie — wysyłka oryginału. Proponować tylko, gdy zmierzone `U < k × (b_źródła − b_wyjścia)` z zapasem.
4. Materiał HDR / 10-bit → zawsze bez zmian (kodowanie HEVC dostępne w ~77% sesji, w Firefoksie wcale [W]).

### 4.6 Remux bez rekompresji

- Bezstratny i szybki (ograniczony dyskiem; ~180× czasu rzeczywistego dla demuksu [R z P]), ale **nie zmniejsza pliku**, więc nie skraca uploadu.
- Mux przyjmuje MP4, MOV, MKV, TS [W — streszczenie referencji API] i nie wymaga „fast start" (brak takiego wymogu w definicji standard input [P]). Obecne `-movflags +faststart` nie jest potrzebne dla Mux; ma znaczenie tylko dla odtwarzania oryginału prosto z Supabase.
- Wniosek: remux nie jest potrzebny w ścieżce uploadu.

---

## 5. Mux — Direct Upload, UpChunk, parametry, koszt

### 5.1 Direct Upload

- `POST https://api.mux.com/video/v1/uploads` — pola: `cors_origin` (wymagane dla przeglądarki), `new_asset_settings`, `timeout` (domyślnie 3600 s, min. 60, **maks. 604 800 s = 7 dni**), `test` [P].
- Odpowiedź: `id`, `url`, `status` ∈ `waiting | asset_created | errored | cancelled | timed_out`, później `asset_id` [P].
- URL jest wznawialny: `PUT` z `Content-Range: bytes a-b/total`, chunki będące wielokrotnością 256 KiB, odpowiedź `308` = kontynuuj, `200/201` = koniec [P].
- Asset powstaje po zakończeniu uploadu (`video.upload.asset_created` → `video.asset.created` → `video.asset.ready`) [P]. Mux zaczyna przetwarzanie dopiero po otrzymaniu całego pliku.
- Powiązanie z wierszem w bazie: `new_asset_settings.passthrough` (do 255 znaków) lub `meta.external_id` (do 128) [P].
- **Limit rozmiaru pliku: brak udokumentowanego** — ani przewodnik Direct Uploads, ani referencja „Create asset" nie podają limitu w GB; jedyny twardy limit to **12 h długości** assetu [P]. Przed wdrożeniem zrobić próbę z plikiem 20 GB.
- Dokumentacja nie mówi, dokąd fizycznie trafiają bajty (dostawca/region) ani co się dzieje, gdy URL wygaśnie w trakcie uploadu [P — brak informacji]. Dlatego `timeout` ustawić z dużym zapasem (24 h).
- Wejście z URL (obecna metoda): „The URL of the file that Mux should download and use"; MP4, MOV, MKV, TS, „most audio/video file formats and codecs" [P]. Zachowanie przy wygasłym URL, liczba ponowień i prędkość pobierania — nieudokumentowane.

### 5.2 UpChunk (oficjalna biblioteka Mux)

| Opcja | Domyślnie | Uwagi |
|---|---|---|
| `chunkSize` | 30 720 kB (~30 MB) | wielokrotność 256 kB [P] |
| `dynamicChunkSize` | `false` | po włączeniu skaluje chunk w górę/w dół wg sieci [P] |
| `minChunkSize` / `maxChunkSize` | 256 kB / 512 000 kB | [P] |
| `attempts` | 5 | [P] |
| `delayBeforeAttempt` | 1 s | [P] |
| `retryCodes` | `[408, 502, 503, 504]` | [P] |
| `useLargeFileWorkaround` | `false` | **nie włączać** — czyta cały plik do RAM [P] |
| `maxFileSize` | brak | opcjonalny limit po stronie klienta [P] |
| Równoległość | brak | README nie przewiduje równoległości; `pause()` działa „after the current in-flight chunk" (jeden chunk w locie) [P]; protokół ma jeden offset |
| Pauza / wznowienie | `pause()`, `resume()` | w ramach tej samej sesji strony [P] |
| Zdarzenia | `attempt`, `attemptFailure`, `chunkSuccess`, `error`, `offline`, `online`, `progress`, `success` | wykrywa utratę sieci [P] |
| Wznowienie po przeładowaniu strony | **nie ma** | README nie opisuje żadnego utrwalania stanu [P]. W praktyce to nie regres: obecny TUS też nie wznawia (błąd odcisku, sekcja 1) — ale warto to mieć |

Rozbieżność w źródłach Mux: przewodnik pisze, że UpChunk wysyła „in ~5mb chunks", a README podaje domyślne 30 720 kB — przyjąć README (kod biblioteki) [P].

**Jak odzyskać wznawianie po przeładowaniu (do zbudowania i przetestowania):** URL uploadu żyje do 7 dni, a protokół jest tym samym co w YouTube/Drive/GCS, gdzie offset odczytuje się pustym `PUT` z `Content-Range: bytes */<rozmiar>` → `308` + nagłówek `Range: bytes=0-N` [P — dokumentacja Google]. Trzeba więc: zapisać `{ url uploadu, rozmiar, lastModified, id wiersza }` w `localStorage`, po powrocie odpytać offset i dosłać resztę własną pętlą `file.slice()`. **Niewiadoma:** czy Mux wystawia nagłówek `Range` dla JavaScriptu (CORS) — nieudokumentowane; sprawdzić jednym testem. Jeśli nie — wznowienie po przeładowaniu w wariancie B jest niemożliwe i dla tej cechy lepszy jest wariant C.

Komponent `<mux-uploader>` to nakładka UI na UpChunk: atrybuty `endpoint`, `max-file-size`, `chunk-size`, `dynamic-chunk-size`, `use-large-file-workaround`; 5 automatycznych ponowień; wykrywanie braku sieci; opcjonalna pauza [P]. Nie dodaje równoległości ani wznawiania po przeładowaniu.

### 5.3 Parametry assetu (aktualne nazwy)

| Parametr | Wartości | Uwagi |
|---|---|---|
| `video_quality` | `basic` / `plus` / `premium` | zastępuje przestarzałe `encoding_tier`. **Domyślna wartość to ustawienie konta w panelu Mux** — kod dziś jej nie podaje, więc o koszcie decyduje panel [P] |
| `max_resolution_tier` | `1080p` (domyślnie) / `1440p` / `2160p` | wyższy poziom = droższe kodowanie, przechowywanie i dostarczanie [P] |
| `static_renditions` | `highest`, `audio-only`, `2160p` … `270p` | zastępuje przestarzałe **`mp4_support`** (wartości: `none`, `standard`, `capped-1080p`, `audio-only`) [P]. Pliki: `https://stream.mux.com/{PLAYBACK_ID}/highest.mp4`, `audio.m4a`. Powstają **po** `video.asset.ready` i go nie opóźniają [P]. Płatne osobno (5.5). Można dodać później do istniejącego assetu [P] |
| `master_access` | `none` (domyślnie) / `temporary` | URL do pliku master ważny **24 h**; można włączyć w dowolnym momencie; zdarzenia `video.asset.master.preparing/ready/errored/deleted` [P] |
| `normalize_audio` | `false` domyślnie | [P] |
| `playback_policies` | `public` / `signed` / `drm` | zastępuje `playback_policy`; bez żadnej polityki asset nie ma playback ID [P] |
| `inputs` | zastępuje `input` | [P] |
| `passthrough`, `meta` | identyfikacja po Twojej stronie | [P] |

**Czym jest „master":** „a version of the video that's equivalent in quality to the original video" [P] — czyli kopia o jakości oryginału, **niekoniecznie bit w bit ten sam plik**. Mux nie deklaruje wprost, że przechowuje oryginalny plik wejściowy. Jeśli potrzebujesz dokładnie swojego pliku — trzymaj go u siebie (wariant C).

**Poziomy jakości:** `basic` — „reduced encoding ladder, with a lower target video quality"; `plus` — kodowanie per-title („boosts bitrates for high-complexity content"); `premium` — to samo, strojone pod treści premium. Wszystkie trzy: do 2160p, just-in-time encoding, static renditions, master access. Tylko `basic` nie ma DRM i transmisji na żywo [P]. **Skoro priorytetem jest jakość — `plus`; `basic` jest darmowy w kodowaniu, ale ma niższą jakość docelową.**

### 5.4 „Standard input" (krótsze przetwarzanie)

H.264 lub HEVC, zamknięty GOP, 8-bit 4:2:0, AAC, do 2048×2048, klatka kluczowa co ≤ 20 s, **≤ 8 Mb/s** (szczyt ≤ 16 Mb/s), 5–120 kl./s; dla 4K: ≤ 4096 px, ≤ 20 Mb/s, ≤ 60 kl./s [P]. Wejście niestandardowe jest przyjmowane, ale Mux robi najpierw kodowanie pośrednie — dłużej [P]. Maks. długość assetu: 12 h [P].

### 5.5 Cennik Mux (odczyt 2026-12-18, wszystko [P]; widełki = pierwszy próg wolumenu → najwyższy)

| Pozycja | `basic` | `plus` | `premium` |
|---|---|---|---|
| Kodowanie 720p, $/min | **0** | 0,025 → 0,0225 | 0,0375 → 0,03375 |
| Kodowanie 1080p, $/min | **0** | 0,03125 → 0,028125 | 0,046875 → 0,042188 |
| Kodowanie 1440p, $/min | **0** | 0,05 → 0,045 | 0,075 → 0,0675 |
| Kodowanie 2160p, $/min | **0** | 0,10 → 0,09 | 0,15 → 0,135 |
| Przechowywanie 1080p, $/min/mies. | 0,003 → 0,0028 | 0,003 → 0,0028 | 0,0045 → 0,0042 |
| Przechowywanie 2160p, $/min/mies. | 0,0096 → 0,00896 | 0,0096 → 0,00896 | 0,0144 → 0,01344 |
| Dostarczanie 1080p, $/min | 0,001 → 0,0007 | 0,001 → 0,0007 | 0,0015 → 0,00105 |
| Dostarczanie 2160p, $/min | 0,0032 → 0,00224 | 0,0032 → 0,00224 | 0,0048 → 0,00336 |

- Progi kodowania: pierwsze 5 000 min, kolejne 10 000, kolejne 10 000, ponad 25 000. Progi przechowywania: 50 000 / 100 000 / 100 000 / ponad 250 000 min.
- **Pierwsze 100 000 minut dostarczania w miesiącu gratis**, niezależnie od jakości i rozdzielczości. Plan pay-as-you-go zawiera **$20 kredytu miesięcznie**.
- **Cold storage automatycznie:** brak odtworzeń 30+ dni → −40%; 90+ dni → −60%; nowy asset startuje w najtańszym poziomie do pierwszego odtworzenia.
- **Static renditions (MP4/M4A):** przygotowanie **$0,008–$0,048 za minutę za każdy plik** (zależnie od rozdzielczości i poziomu), przechowywanie $0,0006–$0,0036/min/mies., pobranie liczone jak dostarczanie. → obecne `mp4_support: "capped-1080p"` kosztuje przy 3 000 min/mies. co najmniej 3 000 × $0,008 = **$24/mies.** za samo przygotowanie [R], a kod nigdzie tych plików nie używa.
- Koszt `master_access` — w dokumentacji brak informacji.
- `max_resolution_tier: 2160p` to ok. 3,2× droższe przechowywanie i dostarczanie niż 1080p (0,0096 / 0,003) [R] — włączać tylko, gdy 4K jest naprawdę potrzebne.

---

## 6. Supabase Storage, Lovable Cloud i alternatywy

### 6.1 Limity

| Co | Wartość | Etykieta |
|---|---|---|
| Lovable Cloud: limit pliku domyślnie | **2 GB** | [P] |
| Lovable Cloud: limit pliku maksymalnie | **5 GB** (Więcej → Storage → Settings → Upload size limit) | [P] |
| Własny Supabase Free | 50 MB | [P] |
| Własny Supabase Pro/Team | do **500 GB** (historycznie 50 GB) | [P] |
| Limit globalny vs limit bucketa | globalny ma pierwszeństwo; bucket nie może go przekroczyć; globalnego **nie da się zmienić SQL-em** | [P] |
| TUS: rozmiar chunka | 6 MB, „do not change it" | [P] |
| TUS: `concatenation` (równoległość) | **nieobsługiwane** (`@tus/s3-store`: Concatenation ❌, Checksum ❌) | [P — kod] |
| TUS: ważność URL uploadu | 24 h | [P] |
| Zwykły upload (1 żądanie) | do 5 GB; zalecany do 6 MB | [P] |
| Signed upload URL | ważny 2 h | [P] |
| S3 multipart na Supabase | obsługiwany; część do 5 GB; plik do 500 GB (płatne plany); automatyczne przerwanie po 24 h | [P] |
| Edge Functions | pamięć 256 MB; czas 150 s (Free) / 400 s (płatne); CPU 2 s | [P] |

Wniosek dla Edge Functions: nadają się do podpisywania URL-i i zapisów w bazie, **nie do przenoszenia bajtów** (20 GB w 400 s wymagałoby 50 MB/s przy 256 MB RAM [R]).

### 6.2 Protokół S3 Supabase z przeglądarki (opcja eksperymentalna)

- Endpoint: `https://<ref>.storage.supabase.co/storage/v1/s3`, `forcePathStyle: true` [P].
- Uwierzytelnienie sesją użytkownika: `accessKeyId = <ref>`, `secretAccessKey = <anon key>`, `sessionToken = <JWT użytkownika>`; RLS obowiązuje [P]. Klucze S3 z panelu są tylko serwerowe i wymagają dostępu do panelu Supabase — niedostępne w Lovable [P].
- Supabase: „Multipart Uploads split the file into smaller parts and upload them in parallel, maximizing the upload speed on a fast network" [P].
- **Niewiadome, które trzeba przetestować przed decyzją:** (1) czy endpoint S3 wystawia nagłówek `ETag` dla JavaScriptu (CORS) — bez tego multipart z przeglądarki nie zadziała; (2) region projektu do podpisu SigV4 — w Lovable niewidoczny; (3) dokumentacja zaznacza, że nowy „publishable key" nie jest jeszcze wspierany w tym trybie, tylko stary klucz anon [P] — w tym projekcie `VITE_SUPABASE_PUBLISHABLE_KEY` ma postać JWT (`eyJ…`), czyli jest to stary klucz anon, więc ten warunek jest spełniony; (4) JWT wygasa po ok. 1 h — klient S3 musi odświeżać poświadczenia; (5) wznawianie trzeba zbudować samemu (`ListParts`).
- I tak nie zdejmuje sufitu 5 GB.

### 6.3 Cloudflare R2

| Co | Wartość | Etykieta |
|---|---|---|
| Multipart: część | 5 MiB – 5 GiB, wszystkie części poza ostatnią **tej samej wielkości** | [P] |
| Maks. części / obiekt | 10 000 / 5 TiB | [P] |
| Części równolegle | tak | [P] |
| Presigned URL | GET/HEAD/PUT/DELETE, ważność 1 s – 7 dni; tylko domena API S3 (nie własna) | [P] |
| Niedokończony multipart | automatycznie usuwany po 7 dniach | [P] |
| CORS dla przeglądarki | `AllowedMethods: PUT`, `ExposeHeaders: ETag` | [P] |
| Storage | **$0,015/GB-mies.** dziś; **$0,0185** od 2027-01-01 (nowe subskrypcje) / 2027-03-15 (istniejące) | [P] |
| Operacje | klasa A $4,50/mln, klasa B $0,36/mln; 1 mln A i 10 mln B gratis/mies. | [P] |
| Egress | **$0** | [P] |
| Darmowy pakiet | 10 GB-mies. | [P] |
| Lokalizacja | wskazówka `weur`/`eeur` (best effort) lub jurysdykcja `eu` (gwarancja; nie da się zmienić po utworzeniu) | [P] |

Upload trafia do najbliższego punktu Cloudflare i dalej siecią Cloudflare; brak opublikowanego pomiaru z przeglądarki.

### 6.4 Koszt przechowywania oryginałów (USD/mies.) [R z cenników P]

Założenie: 300 GB nowych oryginałów miesięcznie, każdy raz pobierany przez Mux.

| Dostawca | 500 GB | 2 TB | Odczyt 300 GB przez Mux | Maks. plik |
|---|---|---|---|---|
| Lovable Cloud storage | brak cennika za GB | brak cennika | liczone jako „Network", brak stawki | **5 GB** |
| Własny Supabase Pro (+ $25 planu) | $8,52 | $40,47 | $4,50–$27,00 | 500 GB |
| **Cloudflare R2** (stawka dziś) | **$7,35** | **$29,85** | **$0** | 5 TiB |
| Cloudflare R2 (stawka 2027) | $9,07 | $36,82 | $0 | 5 TiB |
| Backblaze B2 | $3,41 | $13,83 | $0 (do 3× wolumenu) | nie weryfikowano |
| AWS S3 Frankfurt | $12,25 | $49,00 | $18,00 | nie weryfikowano |
| Tylko Mux (bez własnej kopii) | $0 | $0 | $0 | wg limitów Mux |

Jeżeli oryginały kasować po okresie retencji (np. 30 dni), wolumen w R2 trzyma się w okolicach miesięcznego napływu: 300 GB ≈ $4,35/mies. [R].

---

## 7. Ranking rekomendowanych architektur

### 7.0 Założenia do szacunków czasu [R]

- Czas surowy = `8 × rozmiar / łącze`. 2 GB = 16 000 Mbit; 10 GB = 80 000 Mbit.
- Narzut żądania `t_o = 0,5 s` (zakres realny 0,3–1,0 s).
- Mux pobiera z Supabase z prędkością 300 Mb/s, z R2 500 Mb/s (brak opublikowanych danych — założenie).
- Przetwarzanie Mux do stanu „ready": 2 min dla wejścia standardowego (mediana Mux dla 60+ min to 93,5 s [P, 2023]); wejście niestandardowe — dłużej, bez opublikowanej liczby.
- Pojedynczy strumień HTTP wysyca łącze do ok. 200 Mb/s (założenie ostrożne dla łącza 300 Mb/s).
- Przykład z kompresją: plik 2 GB = 13 min 20 s materiału 1080p30 przy 20 Mb/s, kompresowany do 5 Mb/s (0,5 GB). Program zewnętrzny (np. HandBrake, x264): `k = 1–3` (założenie; zależy od komputera i presetu). ffmpeg.wasm w przeglądarce, gdyby działał: `k = 0,3`.

### 7.1 Czas „od wybrania pliku do gotowe do odtwarzania" [R]

**Plik 2 GB**

| Wariant | 50 Mb/s | 100 Mb/s | 300 Mb/s |
|---|---|---|---|
| Dziś: kompresja w programie zewnętrznym (k = 1–3) + upload 0,5 GB | ~9–18 min | ~8–17 min | ~8–16 min |
| Kompresja w przeglądarce (ffmpeg.wasm, gdyby działała) | ~49 min | ~48 min | ~48 min |
| Dziś bez kompresji (= etap A; wymaga limitu Lovable ≥ rozmiar pliku) | ~10,9 min | ~8,2 min | ~6,4 min |
| **B: prosto do Mux** | ~7,9 min | ~5,2 min | ~3,9 min |
| **C: R2 równolegle + Mux z URL** | ~8,1 min | ~5,3 min | ~3,5 min |

**Plik 10 GB**

| Wariant | 50 Mb/s | 100 Mb/s | 300 Mb/s |
|---|---|---|---|
| Dziś: kompresja zewnętrzna do < 2 GB (27 min materiału 50 Mb/s → 8 Mb/s, k = 1–3) + upload 1,6 GB | ~18–36 min | ~16–34 min | ~14–32 min |
| Dziś bez kompresji | **niemożliwe** (limit 5 GB) | — | — |
| Hipotetycznie obecny TUS bez limitu | ~46 min | ~33 min | ~24 min |
| **B: prosto do Mux** | ~31 min | ~18 min | ~11 min |
| **C: R2 równolegle + Mux z URL** | ~33 min | ~19 min | ~9,3 min |

Wniosek z tabel: przy łączu ≥ 100 Mb/s wysłanie oryginału nową ścieżką trwa **tyle samo albo krócej** niż dzisiejsze „kompresja + upload", bez pracy ręcznej i bez straty jakości; przy 300 Mb/s wyraźnie krócej. Przy wolniejszym łączu szybka kompresja zewnętrzna nadal potrafi wygrać czasowo — kosztem jakości: próg to `k × (b_źródła − b_wyjścia)` z 4.4, czyli 15–45 Mb/s dla przykładu 2 GB i 42–126 Mb/s dla przykładu 10 GB. Jeśli więc przy wolnym łączu kompresować, to do **≥ 8 Mb/s (1080p) / 20 Mb/s (4K)**, nie do 5 Mb/s.

Rozbicie kompresji zewnętrznej (s): 2 GB → kodowanie 800/k = 267–800, upload 0,5 GB 80/40/13 + narzut 80 żądań × 0,5 = 40, pobranie 13, przetwarzanie 120. 10 GB → kodowanie 1 600/k = 533–1 600, upload 1,6 GB 256/128/43 + narzut 254 × 0,5 = 127, pobranie 43, przetwarzanie 120.

Rozbicie (s): dziś 2 GB = upload 320/160/53 + narzut 318 żądań × 0,5 = 159 + pobranie przez Mux 53 + przetwarzanie 120. B 2 GB = 320/160/80 + 64 żądania × 0,5 = 32 + 120. C 2 GB = (320/160/53) × 1,05 + pobranie 32 + 120. Dla 10 GB upload, narzut i pobranie ×5; przetwarzanie przyjęto bez zmian (założenie).

### 7.2 Ranking

#### Miejsce 1 — Etap A: „szybkie wygrane" na obecnej architekturze (zrobić od razu)

- **Co:** (1) limit Lovable na 5 GB; (2) usunąć niedziałające okno kompresji z domyślnej ścieżki i wysyłać oryginał; (3) host `<ref>.storage.supabase.co` dla TUS; (4) chunk z powrotem na sztywne 6 MiB; (5) signed URL dla Mux 24 h; (6) Wake Lock + `beforeunload` + postęp w tytule karty; (7) usunąć `mp4_support` (albo zastąpić przez `static_renditions`, jeśli MP4 są potrzebne); (8) jawnie podać `video_quality` zamiast polegać na ustawieniu konta; (9) **naprawić wznawianie**: odcisk bez losowego UUID (np. nazwa + rozmiar + `lastModified`), ta sama ścieżka w storage przy ponownej próbie, nie kasować obiektu po błędzie sieci, dłuższe `retryDelays`, przycisk „ponów".
- **Zysk czasu:** pliki 2–5 GB przechodzą bez ręcznej kompresji: 2 GB w ~6–11 min zamiast ~8–18 min z kompresją zewnętrzną [R]; znikają też powtórki od zera po zerwaniu.
- **Jakość:** lepsza (znika generacja 5 Mb/s).
- **Niezawodność:** lepsza — działające wznawianie, brak usypiania, signed URL nie wygasa.
- **Koszt:** większe pliki w storage Lovable i większy transfer (brak cennika za GB — obserwować saldo kredytów).
- **Nakład:** godziny, nie dni.
- **Ryzyka:** nadal sufit 5 GB; nadal dwa transfery; nadal 6 MB × 1 strumień.
- **Fallback:** każdą zmianę da się cofnąć pojedynczo; kompresję zewnętrzną można stosować dalej, gdy łącze jest wolne.

#### Miejsce 2 — Architektura B: upload prosto do Mux (Direct Upload + UpChunk), TUS jako fallback

- **Przepływ:** przeglądarka → Edge Function `create-mux-upload` (sprawdza JWT, tworzy wiersz `videos` i Direct Upload z `passthrough = id wiersza`) → UpChunk wysyła plik prosto do Mux → webhook `video.upload.asset_created` zapisuje `mux_asset_id` → `video.asset.ready` jak dziś.
- **Zysk czasu:** jeden transfer zamiast dwóch; 10 GB w ~11–31 min zamiast „niemożliwe" [R].
- **Jakość:** maksymalna — Mux dostaje oryginał.
- **Niezawodność:** chunki ponawiane (5 prób domyślnie, warto 8–10); wykrywanie utraty sieci; sesja uploadu do 7 dni [P]; pauza/wznowienie w ramach otwartej karty. **Słaby punkt: UpChunk nie wznawia po przeładowaniu strony** [P] (obecny TUS w praktyce też nie — sekcja 1). Rozwiązanie opisane w 5.2 (odczyt offsetu + własna pętla) wymaga testu CORS. Dopóki test nie przejdzie, wariant B włączać **tylko dla plików > 5 GB** — tam nie ma dziś żadnej działającej ścieżki, więc nie da się nic pogorszyć.
- **Koszt:** $0 dodatkowej infrastruktury; spada zużycie storage i transferu Lovable. Mux bez zmian.
- **Nakład:** średni — 1 nowa Edge Function, rozszerzenie `mux-webhook`, nowa ścieżka w `useVideoStore`, SQL z sekcji 9, obsługa wierszy bez `storage_path` w odtwarzaczu, embedzie i transkrypcji.
- **Ryzyka:** (1) oryginał nie leży w Supabase → odtwarzanie awaryjne przed „ready", embed „bez Mux" i transkrypcja muszą korzystać z Mux (np. static rendition) albo być wyłączone dla tych wierszy; (2) jeden strumień — przy 300 Mb/s+ może nie wysycić łącza; (3) Mux jest jedynym posiadaczem pliku, a jego „master" to kopia „equivalent in quality", nie gwarantowany oryginał bit w bit [P]; (4) brak udokumentowanego limitu rozmiaru — potwierdzić próbą 20 GB; (5) brak wznawiania po przeładowaniu, dopóki nie zostanie dopisane.
- **Fallback:** przełącznik w tabeli `app_settings` (sekcja 9): `direct_mux` ↔ `supabase_tus`; przy błędzie utworzenia Direct Upload klient automatycznie wraca do TUS (dla plików ≤ 5 GB).

#### Miejsce 3 — Architektura C: Cloudflare R2 multipart (równolegle) + Mux pobiera z R2

- **Przepływ:** Edge Function podpisuje `CreateMultipartUpload` / `UploadPart` / `CompleteMultipartUpload` → przeglądarka wysyła 4 części po 64 MiB równolegle prosto do R2 → Edge Function daje Mux presigned GET ważny do 7 dni → dalej jak dziś.
- **Zysk czasu:** najszybszy surowy upload na szybkim łączu (10 GB przy 300 Mb/s ~9 min [R]); przy 50–100 Mb/s podobnie jak B.
- **Jakość:** maksymalna; **oryginał zostaje u Ciebie**.
- **Niezawodność:** ponawiana jest tylko nieudana część; wznowienie przez `ListParts`; niedokończone uploady sprzątane po 7 dniach [P]; brak ryzyka wygaśnięcia URL dla Mux (7 dni) [P].
- **Koszt:** ~$7–37/mies. za 0,5–2 TB [R]; egress $0 [P].
- **Nakład:** większy — konto Cloudflare, bucket, reguła CORS, token API, 4 sekrety, 3–5 endpointów, własna logika multipart + wznawianie (albo Uppy `@uppy/aws-s3`).
- **Ryzyka:** nowy dostawca; R2 wymaga równych części; presigned URL-e działają tylko na domenie API S3; nadal dwa transfery (drugi serwer–serwer).
- **Fallback:** jak w B — przełącznik metody; TUS zostaje.

#### Miejsce 4 — Uzupełnienia opcjonalne

- **D: Supabase S3 multipart z przeglądarki** — tylko jako eksperyment (niewiadome z 6.2); nie zdejmuje limitu 5 GB.
- **E: tryb „wolne łącze" na WebCodecs + Mediabunny** — dopiero po A–B, wyłącznie opcjonalnie i z regułą z 4.5.
- **F: własny projekt Supabase Pro** — limit do 500 GB i pełny panel, ale ręczna migracja bazy i plików [P]; nie rozwiązuje 6 MB × 1 strumień.

### 7.3 Zestawienie

| | A: szybkie wygrane | B: prosto do Mux | C: R2 + Mux |
|---|---|---|---|
| Maks. plik | 5 GB | brak udokumentowanego limitu (12 h długości) | 5 TiB |
| Transfery pliku | 2 | **1** | 2 (drugi serwer–serwer, bez opłat) |
| Równoległość | nie | nie (duże chunki) | **tak (4–6)** |
| Wznowienie po przeładowaniu strony | dziś nie działa; po poprawce odcisku — tak (po wskazaniu pliku) | **nie w UpChunk** — do dopisania i testu | tak (`ListParts` po stronie funkcji) |
| Strata przy zerwaniu | do 6 MB | do 1 chunka (30 MB+) | do 1 części (64 MiB) |
| Oryginał u Ciebie | tak | nie (tylko w Mux) | **tak** |
| Nowi dostawcy / sekrety | brak | brak | Cloudflare / 4 sekrety |
| Zmiany w bazie | brak | tak (sekcja 9) | tak (sekcja 9) |
| Nakład | bardzo mały | średni | większy |
| Zalecana kolejność | **teraz** | **następny krok** | gdy potrzebny oryginał lub łącze ≥ 300 Mb/s |

### 7.4 Koszt miesięczny przy przykładowym wolumenie [R]

Wolumen: 50 h nowego wideo 1080p/mies. (3 000 min, ok. 300 GB oryginałów), biblioteka 300 h (18 000 min), 5 000 h oglądania (300 000 min).

| Pozycja | `basic` | `plus` |
|---|---|---|
| Kodowanie Mux | $0 | 3 000 × $0,03125 = $93,75 |
| Przechowywanie Mux | 18 000 × $0,003 = $54 (mniej dzięki cold storage) | $54 |
| Dostarczanie Mux | (300 000 − 100 000) × $0,001 = $200 | $200 |
| **Mux razem (przed kredytem $20)** | **~$254** | **~$348** |
| Dziś dodatkowo: `mp4_support` (przygotowanie + przechowywanie MP4) | +$24–144 oraz +$11–65 | +$24–144 oraz +$11–65 |
| + oryginały w R2 (wariant C, 2 TB) | +$30–37 | +$30–37 |
| + oryginały w Lovable (dziś, A) | brak cennika | brak cennika |

Rachunek: stawki pierwszego progu z 5.5 [P]; MP4: 3 000 min × $0,008–$0,048 oraz 18 000 min × $0,0006–$0,0036 [R]. Realnie przechowywanie będzie niższe dzięki cold storage (−40% / −60% dla nieoglądanych), a dostarczanie spada do $0,0007/min przy dużym wolumenie.

Zmiana architektury uploadu **nie zmienia rachunku Mux** — różnica to wyłącznie miejsce trzymania oryginałów. Największa pozycja to dostarczanie, a jedyna łatwa oszczędność to usunięcie nieużywanych MP4.

---

## 8. Jak wdrożyć bezpiecznie

### 8.1 Zasady

1. **Nic nie usuwać.** Obecna ścieżka TUS zostaje w kodzie jako `supabase_tus` i jest domyślna, dopóki nowa nie przejdzie testów.
2. **Przełącznik po stronie bazy** (`app_settings.upload_pipeline`) — powrót do starego mechanizmu bez wdrażania kodu.
3. **Automatyczny fallback w kliencie:** jeśli nie uda się utworzyć uploadu nową metodą (błąd funkcji, brak sekretów), a plik ≤ 5 GB → stara ścieżka.
4. **Pomiar przed i po** w tabeli `upload_metrics` (sekcja 9) — bez tego nie da się wykazać, że „nie jest gorzej".
5. **Wdrażanie stopniowe:** najpierw tylko pliki > 5 GB (dziś i tak niemożliwe, więc nic nie można pogorszyć), potem > 1 GB, na końcu wszystkie.

### 8.2 Co z funkcjami zależnymi od oryginału w Supabase (wariant B)

| Funkcja dziś | Zależy od | Rozwiązanie w wariancie B |
|---|---|---|
| Odtwarzanie przed zakończeniem Mux | publiczny URL pliku | brak dla tych wierszy — pokazać „przetwarzanie" (szacunkowo 1–3 min po uploadzie dla wejścia standardowego [R]) |
| Embed „bez Mux" | signed URL pliku | static rendition MP4 z Mux albo tryb niedostępny dla tych wierszy |
| Transkrypcja | pierwsze 20 MB pliku | static rendition `audio-only` z Mux (cała ścieżka audio zamiast 20 MB) |
| Usuwanie wideo | `storage.remove([storage_path])` | pominąć, gdy `storage_path` jest puste; usunąć asset w Mux |

### 8.3 Lista testów akceptacyjnych

- Pliki: 200 MB, 2 GB, 4,9 GB, 10 GB, 20 GB; MP4 H.264, MOV z telefonu (HEVC), MKV, nagranie ekranu 60 kl./s.
- Scenariusze: zerwanie sieci na 30 s w trakcie; uśpienie laptopa; przeładowanie strony w połowie (wznowienie po ponownym wskazaniu pliku); karta w tle przez 30 min; dwa pliki w kolejce; anulowanie; wygaśnięcie sesji logowania w trakcie.
- Przeglądarki: Chrome, Edge, Firefox, Safari (macOS), Chrome Android, Safari iOS.
- Kryterium „nie gorzej": odsetek udanych uploadów i mediana czasu dla plików ≤ 2 GB nie gorsze niż w pomiarze bazowym.

---

## 9. SQL i sekrety

> **Nie uruchamiaj od razu.** Blok 9.1 jest bezpieczny w każdej chwili (tylko odczyt). Bloki 9.2–9.3 są addytywne i nie psują obecnego kodu. Blok 9.4 uruchom **dopiero razem z wdrożeniem kodu** architektury B/C.

### 9.1 Diagnostyka (tylko odczyt)

```sql
-- Limity i widoczność bucketów
select id, public, file_size_limit,
       pg_size_pretty(file_size_limit) as limit_czytelny
from storage.buckets
order by id;

-- Największe pliki i rozkład rozmiarów (czy cokolwiek > 2 GB kiedykolwiek się zapisało?)
select name,
       pg_size_pretty((metadata->>'size')::bigint) as rozmiar,
       created_at
from storage.objects
where bucket_id = 'videos'
order by (metadata->>'size')::bigint desc nulls last
limit 20;

-- Stan przetwarzania wideo
select processing_status, mux_status, count(*) as ile,
       pg_size_pretty(sum(size)) as lacznie
from public.videos
group by 1, 2
order by 3 desc;

-- Wiersze utknięte w przetwarzaniu dłużej niż 2 h
select id, title, pg_size_pretty(size) as rozmiar, mux_status, processing_status, created_at
from public.videos
where processing_status in ('pending', 'processing')
  and created_at < now() - interval '2 hours'
order by created_at desc;
```

### 9.2 Pomiar uploadów (addytywne, bezpieczne)

```sql
create table if not exists public.upload_metrics (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  user_id          uuid default auth.uid(),
  video_id         uuid references public.videos(id) on delete set null,
  method           text not null,            -- 'supabase_tus' | 'direct_mux' | 'r2_multipart'
  file_size        bigint not null,
  compressed       boolean not null default false,
  compress_seconds numeric,
  upload_seconds   numeric,
  avg_mbps         numeric,
  chunk_bytes      bigint,
  parallelism      integer,
  retries          integer not null default 0,
  resumed          boolean not null default false,
  outcome          text not null,            -- 'success' | 'error' | 'aborted'
  error_message    text,
  user_agent       text
);

alter table public.upload_metrics enable row level security;

create policy "upload_metrics insert (authenticated)"
  on public.upload_metrics for insert to authenticated
  with check (true);

create policy "upload_metrics select (authenticated)"
  on public.upload_metrics for select to authenticated
  using (true);

create index if not exists upload_metrics_created_at_idx
  on public.upload_metrics (created_at desc);
```

Raport porównawczy:

```sql
select method,
       compressed,
       width_bucket(file_size, 0, 21474836480, 10) as przedzial_2gb,
       count(*)                                              as prob,
       round(100.0 * avg((outcome = 'success')::int), 1)     as procent_udanych,
       round(percentile_cont(0.5) within group (order by upload_seconds)::numeric, 0) as mediana_s,
       round(percentile_cont(0.5) within group (order by avg_mbps)::numeric, 1)       as mediana_mbps
from public.upload_metrics
where created_at > now() - interval '30 days'
group by 1, 2, 3
order by 3, 1;
```

### 9.3 Przełącznik metody uploadu (addytywne, bezpieczne)

```sql
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

create policy "app_settings select (authenticated)"
  on public.app_settings for select to authenticated
  using (true);
-- Brak polityk INSERT/UPDATE/DELETE: zmiana tylko przez SQL Editor lub service role.

insert into public.app_settings (key, value)
values ('upload_pipeline', jsonb_build_object(
  'method', 'supabase_tus',            -- 'supabase_tus' | 'direct_mux' | 'r2_multipart'
  'new_method_min_bytes', 5368709120,  -- nową metodą tylko pliki większe niż ten próg
  'compression_default', false
))
on conflict (key) do nothing;

-- Włączenie nowej metody dla plików > 5 GB:
-- update public.app_settings
--   set value = value || '{"method":"direct_mux"}'::jsonb, updated_at = now()
--   where key = 'upload_pipeline';

-- Natychmiastowy powrót do obecnego mechanizmu:
-- update public.app_settings
--   set value = value || '{"method":"supabase_tus"}'::jsonb, updated_at = now()
--   where key = 'upload_pipeline';
```

### 9.4 Kolumny dla architektur B/C (uruchomić razem z wdrożeniem kodu)

```sql
alter table public.videos
  add column if not exists upload_method       text not null default 'supabase_tus',
  add column if not exists mux_upload_id       text,
  add column if not exists original_storage    text not null default 'supabase',
  add column if not exists original_key        text,
  add column if not exists upload_completed_at timestamptz,
  add column if not exists ready_at            timestamptz;

alter table public.videos
  drop constraint if exists videos_upload_method_check,
  add  constraint videos_upload_method_check
       check (upload_method in ('supabase_tus', 'direct_mux', 'r2_multipart'));

alter table public.videos
  drop constraint if exists videos_original_storage_check,
  add  constraint videos_original_storage_check
       check (original_storage in ('supabase', 'r2', 'mux_only'));

create unique index if not exists videos_mux_upload_id_key
  on public.videos (mux_upload_id) where mux_upload_id is not null;

create index if not exists videos_mux_asset_id_idx
  on public.videos (mux_asset_id) where mux_asset_id is not null;

-- UWAGA: tylko dla wariantu B (oryginał wyłącznie w Mux).
-- Stary kod zakłada, że storage_path zawsze istnieje. Istniejące wiersze nie zmieniają się,
-- ale nowe wiersze 'direct_mux' będą miały NULL — kod musi to obsługiwać PRZED włączeniem metody.
alter table public.videos alter column storage_path drop not null;

alter table public.videos
  drop constraint if exists videos_original_location_check,
  add  constraint videos_original_location_check
       check (
         (original_storage = 'supabase' and storage_path is not null)
         or (original_storage = 'r2' and original_key is not null)
         or (original_storage = 'mux_only')
       );
```

Wycofanie bloku 9.4 (gdyby było potrzebne, o ile nie ma jeszcze wierszy bez `storage_path`):

```sql
alter table public.videos drop constraint if exists videos_original_location_check;
alter table public.videos alter column storage_path set not null;  -- zadziała tylko bez wierszy NULL
```

### 9.5 Limit rozmiaru pliku

- Limit bucketa już jest ustawiony na 5 GB przez migracje. **Limit globalny ustawia się w interfejsie Lovable** (Więcej → Storage → Settings → Upload size limit), nie SQL-em [P].
- Podniesienie limitu bucketa ponad 5 GB SQL-em nic nie da na Lovable Cloud — sufit platformy to 5 GB [P].

### 9.6 Sekrety Edge Functions

| Sekret | Stan | Do czego |
|---|---|---|
| `MUX_TOKEN_ID` | już jest | API Mux (A, B, C) |
| `MUX_TOKEN_SECRET` | już jest | API Mux |
| `MUX_WEBHOOK_SECRET` | już jest (opcjonalny w kodzie — powinien być wymagany) | weryfikacja podpisu webhooka |
| `APP_ORIGIN` | **nowy, wariant B** | `cors_origin` Direct Upload — dokładny adres aplikacji, np. `https://twoja-domena.pl` |
| `R2_ACCOUNT_ID` | **nowy, wariant C** | endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` | **nowy, wariant C** | podpisywanie SigV4 |
| `R2_SECRET_ACCESS_KEY` | **nowy, wariant C** | podpisywanie SigV4 |
| `R2_BUCKET` | **nowy, wariant C** | nazwa bucketa |
| `R2_JURISDICTION` | opcjonalny, wariant C | `eu`, jeśli bucket utworzono w jurysdykcji UE |

W webhooku Mux trzeba dodatkowo włączyć zdarzenia `video.upload.asset_created`, `video.upload.errored`, `video.upload.cancelled` (wariant B).

---

## 10. Konkretne wartości konfiguracji (ściąga)

### Etap A — obecny TUS

```
endpoint            https://<ref>.storage.supabase.co/storage/v1/upload/resumable
chunkSize           6 * 1024 * 1024        (stałe; bez adaptacji 12/24 MB)
parallelUploads     1                      (serwer nie wspiera concatenation)
retryDelays         [0, 3000, 5000, 10000, 20000]
signed URL dla Mux  86400 s                (zamiast 3600)
kompresja           domyślnie wyłączona (okno kompresji usunięte z domyślnej ścieżki)
fingerprint         stały: [wersja, bucket, nazwa, rozmiar, lastModified] — bez losowego UUID
storagePath         zapamiętany razem z odciskiem, ten sam przy wznowieniu
po błędzie sieci    NIE kasować obiektu; pokazać „ponów"
Wake Lock           navigator.wakeLock.request('screen') na czas uploadu
```

### Architektura B — UpChunk → Mux Direct Upload (wartości startowe [R])

```
POST /video/v1/uploads
  cors_origin        = APP_ORIGIN
  timeout            = 86400               (maks. 604800)
  new_asset_settings = {
    playback_policies: ["public"],
    video_quality: "plus",                 (jakość > koszt; "basic" = darmowe kodowanie, niższa jakość)
    max_resolution_tier: "1080p",          ("2160p" tylko jeśli 4K jest potrzebne — ok. 3,2x drożej)
    static_renditions: [{ resolution: "audio-only" }],   (tylko jeśli transkrypcja ma brać audio z Mux;
                                                          "highest" tylko jeśli potrzebny plik MP4 — płatne)
    passthrough: "<id wiersza videos>"
  }

UpChunk
  chunkSize          30720 kB              (domyślne; na szybkim łączu 61440)
  dynamicChunkSize   true, maxChunkSize 122880 kB
  attempts           8
  delayBeforeAttempt 2 s
  useLargeFileWorkaround  false            (nigdy dla dużych plików)
```

### Architektura C — R2 multipart (wartości startowe [R])

```
partSize            64 MiB (stałe dla całego uploadu — wymóg R2)
równoległość        4 (desktop), 2 (telefon), maks. 6
podpisywanie        paczkami po 20 części; ważność URL 3600 s, dosyłane na żądanie
retry części        5 prób: 1, 2, 4, 8, 16 s + jitter
wznowienie          localStorage: { uploadId, key, partSize, rozmiar, lastModified } + ListParts
CORS bucketa        AllowedOrigins [APP_ORIGIN], AllowedMethods [PUT],
                    AllowedHeaders [Content-Type], ExposeHeaders [ETag], MaxAgeSeconds 3600
URL dla Mux         presigned GET, 86400–604800 s
sprzątanie          niedokończone multiparty usuwane automatycznie po 7 dniach
```

---

## 11. Czego nie udało się ustalić (luki)

- Brak opublikowanych pomiarów przepustowości Supabase TUS, Mux Direct Upload i R2 z przeglądarki dla plików 5–20 GB. Wszystkie czasy w sekcji 7 to szacunki.
- Zachowanie hostowanego Supabase dla chunków TUS innych niż 6 MB — niepotwierdzone.
- Region projektu Lovable (prawdopodobnie Frankfurt, jeśli wybrano „Europe") — niepotwierdzone; wpływa na `t_o`.
- Stawki Lovable Cloud za GB storage i transferu — niepublikowane.
- Czas przetwarzania Mux dla wejścia niestandardowego (np. 50 Mb/s) — niepublikowany.
- Mux: maksymalny rozmiar pliku, miejsce docelowe bajtów Direct Upload (dostawca/region), prędkość i ponowienia przy pobieraniu z URL, zachowanie po wygaśnięciu URL uploadu, koszt `master_access` — nieudokumentowane.
- Mux: czy nagłówek `Range` z odpowiedzi `308` jest czytelny dla JavaScriptu (CORS) — od tego zależy wznawianie po przeładowaniu w wariancie B; do sprawdzenia testem.
- Równoległość w UpChunk: README jej nie opisuje; wniosek „sekwencyjnie" wynika z protokołu i opisu `pause()`, nie z wprost napisanego zdania.
- Czy endpoint S3 Supabase wystawia `ETag` w CORS — nieudokumentowane.
- Różnica jakości „WebCodecs sprzętowy vs libx264" w przeglądarce — brak rzetelnego pomiaru VMAF.

---

## 12. Źródła

### Supabase / Lovable
- https://supabase.com/docs/guides/storage/uploads/file-limits
- https://supabase.com/docs/guides/storage/uploads/resumable-uploads
- https://github.com/supabase/supabase/blob/master/apps/docs/content/guides/storage/uploads/resumable-uploads.mdx
- https://supabase.com/docs/guides/storage/uploads/standard-uploads
- https://supabase.com/docs/guides/storage/uploads/s3-uploads
- https://supabase.com/docs/guides/storage/s3/authentication
- https://supabase.com/docs/guides/storage/s3/compatibility
- https://supabase.com/docs/guides/troubleshooting/upload-file-size-restrictions-Y4wQLT
- https://supabase.com/docs/guides/storage/pricing
- https://supabase.com/docs/guides/platform/manage-your-usage/egress
- https://supabase.com/docs/guides/platform/regions
- https://supabase.com/docs/guides/functions/limits
- https://supabase.com/docs/guides/functions/background-tasks
- https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl
- https://github.com/supabase/storage/blob/master/src/config.ts
- https://github.com/supabase/storage/blob/master/src/http/routes/tus/index.ts
- https://github.com/supabase/storage/blob/master/src/storage/protocols/s3/s3-handler.ts
- https://github.com/tus/tus-node-server/blob/main/packages/s3-store/README.md
- https://docs.lovable.dev/features/storage
- https://docs.lovable.dev/integrations/cloud
- https://docs.lovable.dev/integrations/supabase
- https://docs.lovable.dev/introduction/plans-and-credits

### Mux
- https://www.mux.com/docs/guides/upload-files-directly
- https://www.mux.com/docs/api-reference/video/direct-uploads/create-direct-upload
- https://www.mux.com/docs/guides/minimize-processing-time
- https://www.mux.com/docs/pricing/video
- https://www.mux.com/docs/guides/upload-video-directly-from-ios-or-ipados
- https://www.mux.com/docs/api-reference/video/assets/create-asset
- https://www.mux.com/docs/guides/use-video-quality-levels
- https://www.mux.com/docs/guides/enable-static-mp4-renditions
- https://www.mux.com/docs/guides/download-for-offline-editing
- https://www.mux.com/docs/guides/uploader-web-core-functionality
- https://github.com/muxinc/upchunk/blob/master/README.md
- https://www.mux.com/blog/how-to-transcode-video-100x-faster-or-a-gordian-knot-cut

### Platformy
- https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
- https://support.google.com/youtube/answer/71673
- https://support.google.com/youtube/answer/71674
- https://support.google.com/youtube/answer/1722171
- https://developers.google.com/workspace/drive/api/guides/manage-uploads
- https://docs.cloud.google.com/storage/docs/performing-resumable-uploads
- https://developer.vimeo.com/api/upload/videos
- https://help.vimeo.com/hc/en-us/articles/12426043233169
- https://developers.cloudflare.com/stream/uploading-videos/resumable-uploads/
- https://developers.cloudflare.com/stream/uploading-videos/direct-creator-uploads/
- https://developers.cloudflare.com/stream/faq/
- https://bunny.net/docs/reference/tus-resumable-uploads
- https://bunny.net/docs/stream/video-specification
- https://bunny.net/docs/stream/encoding
- https://docs.api.video/vod/progressive-upload
- https://docs.api.video/vod/delegated-upload-tokens
- https://github.com/apivideo/api.video-typescript-uploader
- https://developer.frame.io/platform/v4/docs/guides/uploading-to-frame-io/python-sdk-upload-guide
- https://help.frame.io/en/articles/9101026-uploading-your-media
- https://raw.githubusercontent.com/dropbox/dropbox-api-spec/main/files.stone
- https://docs.dropboxapi.com/dropbox-api/docs/performance
- https://docs.wistia.com/reference/getting-started-with-the-upload-api-1.md
- https://support.wistia.com/en/articles/8268259-export-settings

### Object storage
- https://developers.cloudflare.com/r2/objects/multipart-objects/
- https://developers.cloudflare.com/r2/platform/limits/
- https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- https://developers.cloudflare.com/r2/api/s3/api/
- https://developers.cloudflare.com/r2/buckets/cors/
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/r2/reference/data-location/
- https://www.backblaze.com/cloud-storage/pricing
- https://www.backblaze.com/docs/cloud-storage-large-files
- https://aws.amazon.com/s3/pricing/
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html
- https://aws.amazon.com/blogs/compute/uploading-large-objects-to-amazon-s3-using-multipart-upload-and-transfer-acceleration/
- https://dev.to/kangchanghwan/from-a-100-mb-cap-to-5-gb-cloudflare-r2-multipart-upload-with-resume-and-cancel-in-the-browser-1kd2 [W]

### Upload w przeglądarce
- https://github.com/tus/tus-js-client/blob/main/docs/api.md
- https://github.com/tus/tus-js-client/blob/main/docs/faq.md
- https://github.com/tus/tus-js-client/releases
- https://uppy.io/docs/tus/
- https://uppy.io/docs/aws-s3/
- https://uppy.io/docs/golden-retriever/
- https://fasterdata.es.net/network-tuning/tcp-issues-explained/packet-loss/
- https://blog.cloudflare.com/delivering-http-2-upload-speed-improvements/
- https://bugzilla.mozilla.org/show_bug.cgi?id=1852924
- https://docs.aws.amazon.com/cli/latest/topic/s3-config.html
- https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html
- https://github.com/ErugoOSS/Erugo/issues/215 [pojedynczy pomiar użytkownika]
- https://developer.mozilla.org/en-US/docs/Web/API/Background_Fetch_API
- https://developer.chrome.com/blog/background-fetch
- https://developer.chrome.com/blog/timer-throttling-in-chrome-88
- https://developer.chrome.com/docs/web-platform/page-lifecycle-api
- https://developer.chrome.com/docs/capabilities/web-apis/file-system-access
- https://developer.chrome.com/docs/capabilities/web-apis/fetch-streaming-requests
- https://github.com/mdn/browser-compat-data
- https://v8.dev/blog/4gb-wasm-memory
- https://github.com/Daninet/hash-wasm#benchmark

### Kompresja
- https://ffmpegwasm.netlify.app/docs/performance
- https://ffmpegwasm.netlify.app/docs/faq
- https://github.com/ffmpegwasm/ffmpeg.wasm/releases
- https://caniuse.com/webcodecs
- https://developer.mozilla.org/en-US/docs/Web/API/VideoEncoder/configure
- https://mediabunny.dev/
- https://mediabunny.dev/guide/converting-media-files
- https://mediabunny.dev/guide/output-formats
- https://www.remotion.dev/docs/webcodecs/
- https://arxiv.org/abs/1702.07548
- https://webcodecsfundamentals.org/basics/encoder/ [W]
- https://webcodecsfundamentals.org/datasets/codec-analysis-2026/ [W]
- https://www.zebgardner.com/photo-and-video-editing/2026-update-best-upload-settings-for-youtube [W]
- https://www.forasoft.com/learn/video-quality/articles-vqm/encoder-comparison-x264-x265-svt-av1 [W]
- https://dev.to/mengyuxuan/webcodecs-is-10x-faster-than-ffmpegwasm-and-sometimes-worse-37jk [W]
- https://dev.to/maxslashwang/my-browser-video-compressor-choked-on-a-22-gb-avi-heres-why-on8 [W]
- https://dev.to/doublecitizen/ffmpegwasm-in-production-deadlocks-a-2-gb-ceiling-and-a-codec-that-lies-to-users-1lj8 [W]
