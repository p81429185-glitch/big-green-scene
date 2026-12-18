# Embed playera — testy logiki, kodu i przypadków granicznych

> Zakres: generator snippetu (`src/lib/embed/generatePlayerCode.ts`), runtime (`src/lib/embed/playerRuntime.ts`), dialog (`src/components/dashboard/EmbedDialog.tsx`), bramka domeny (`supabase/functions/get-embed-url/index.ts`, `supabase/config.toml`).
> Bez przeglądarki: przegląd kodu, vitest + jsdom, analiza źródeł hls.js 1.5.7. Testy UX w Chrome robi równolegle drugi agent.
> Stan na 2026-12-17. Kod produkcyjny nie był zmieniany, nic nie zostało zacommitowane.

---

## 1. Wynik w skrócie

- **Brak błędów krytycznych.** Główne ścieżki (Chrome + hls.js, Safari/iOS natywnie, film bez Mux, bramka domeny 200/403) działają w testach jsdom zgodnie z planem F0/F1.1.
- **4 znaleziska o wadze wysokiej**, 10 średnich, 21 niskich (tabela w sekcji 3).
- Nowy plik testów: `src/lib/embed/generatePlayerCode.edge.test.ts` — **175 testów**: 145 potwierdza poprawne zachowanie, 30 to testy znanych błędów (`it.fails`).
- Snippet nie pozwala wstrzyknąć kodu żadnym z 19 pól wejściowych (416 sprawdzonych kombinacji ładunków), a runtime jest czystym ES5.

**Cztery rzeczy do naprawy w pierwszej kolejności:**

| ID | Co się dzieje | Skutek dla widza / klienta |
|---|---|---|
| L1 | Po fatalnym błędzie mediów `recoverMediaError()` nie wznawia pobierania (hls.js 1.5.7 + `autoStartLoad:false`) | Wieczny spinner, bez komunikatu i bez „Spróbuj ponownie" |
| L2 | Dotknięcie miejsca, w którym jest ukryty przycisk, uruchamia ten przycisk | Na telefonie tap „żeby pokazać kontrolki" pauzuje, wycisza albo przewija o 15 s (scenariusz T-12) |
| L3 | „Kopiuj kod" zawsze pokazuje sukces, także gdy zapis ograniczenia domeny albo schowek zawiodły | Klient wkleja kod przekonany, że ochrona działa; w Safari schowek może zostać pusty |
| L6 | Tabelę `video_embed_settings` może zmieniać każdy, kto ma klucz anon (jest w snippecie) | Obca osoba wyłącza ograniczenie domeny albo psuje embed klienta |

L2 i schowek w Safari (część L3) wynikają z zachowania przeglądarek, którego jsdom nie odtwarza. Wymagają potwierdzenia na urządzeniu — patrz sekcja 8.

---

## 2. Wyniki komend

| Komenda | Wynik |
|---|---|
| `npm test` (vitest run) | **3 pliki, 223 testy zaliczone, 0 niezaliczonych**, ok. 19 s. Uruchomione 2 razy z tym samym wynikiem |
| — w tym testy istniejące | 48 (1 + 47 w `generatePlayerCode.test.ts`) |
| — w tym nowe | 175 w `generatePlayerCode.edge.test.ts`: 145 zwykłych + 30 `it.fails` |
| `npx tsc --noEmit -p tsconfig.app.json` | kod wyjścia 0, bez błędów |
| `npm run build` | kod wyjścia 0, 2645 modułów, 20,6 s. Ostrzeżenie o chunku 1738,79 kB (514,23 kB gzip) istniało wcześniej |
| `npx eslint src/lib/embed/generatePlayerCode.edge.test.ts` | 0 problemów |

Dodatkowe pomiary:
- Snippet (Mux, bez bramki): 19 666 B, **6 907 B po gzip**. Cel z planu to ≤ 10 KB.
- Runtime: 10 970 znaków, 194 linie, parsuje się jako ES5 (acorn, `ecmaVersion: 5`).
- `npx eslint .` zgłasza 68 problemów w całym repo; 5 z nich jest w `EmbedDialog.tsx` (4× `any`, 1× pusty `catch`), reszta poza zakresem.

**Jak czytać `it.fails`:** asercja opisuje zachowanie oczekiwane. Dziś nie jest spełniona, więc Vitest pokazuje test jako zaliczony. Po naprawie błędu test zacznie failować — wtedy trzeba zamienić `bug(` na `it(`. Każdy taki test ma w nazwie ID znaleziska, np. `[L1]`. Przed oznaczeniem uruchomiłem wszystkie 30 jako zwykłe testy i sprawdziłem, że każdy pada na właściwej asercji, a nie na błędzie atrapy.

---

## 3. Tabela znalezisk

Kolumna „Potw." mówi, jak znalezisko zostało potwierdzone:
**T** = test w jsdom, **Ź** = źródła hls.js 1.5.7, **K** = analiza kodu i specyfikacji (do potwierdzenia w przeglądarce).
„(wcześniej)" oznacza, że zachowanie istniało przed Fazą 0.

### Waga wysoka

| ID | Plik:linia | Scenariusz | Oczekiwane → faktyczne | Poprawka | Potw. |
|---|---|---|---|---|---|
| **L1** | `playerRuntime.ts:119` | Film gra przez hls.js. Pojawia się fatalny `MEDIA_ERROR` (np. błąd dekodera na Androidzie, `bufferAppendError`) | Odtwarzanie wraca po chwili → `recoverMediaError()` odpina i podpina media, co zatrzymuje ładowanie. W hls.js 1.5.7 wznawia je tylko `autoStartLoad:true`, a snippet ustawia `false`. Zostaje spinner na zawsze | Po `h.recoverMediaError()` dodać `if(loading)h.startLoad(ct\|\|-1)` (szczegóły 4.1) | T + Ź |
| **L2** | `playerRuntime.ts:225-229`, `generatePlayerCode.ts:167,169` | Telefon, film gra, kontrolki ukryte. Tap w dół kadru albo w miejsce przycisków ±15 s | Tap tylko pokazuje kontrolki (T-12) → `pointerdown` od razu dodaje klasę `bgs-on`, czyli `pointer-events:auto`. Przeglądarka mobilna wyznacza cel `click` dopiero po oderwaniu palca, więc klik trafia w świeżo odkryty przycisk: pauza, wyciszenie, fullscreen, ±15 s | Zablokować pierwszy `click` po dotyku, który odkrył kontrolki (szczegóły 4.2) | T (logika) + K |
| **L3** | `EmbedDialog.tsx:167-205` (wcześniej) | a) Zapis do `video_embed_settings` zwraca błąd. b) `clipboard.writeText` odrzuca (Safari po `await`, brak uprawnień) | Komunikat o błędzie → w obu przypadkach toast „Kod skopiowany do schowka". W a) snippet ma bramkę, ale w bazie nie ma ograniczenia, więc film gra wszędzie | Sprawdzać `error` z Supabase i przerwać; `await` na schowku w `try/catch`; schowek przed zapytaniami (szczegóły 4.3) | T |
| **L6** | `supabase/migrations/20260223130705_…sql:14-24`, `get-embed-url/index.ts:15,42` (wcześniej) | Ktoś bierze z kodu strony klucz anon i `video_id`, po czym wysyła `PATCH /rest/v1/video_embed_settings?video_id=eq.…` | Zapis tylko dla zalogowanych → polityki RLS mają `USING (true)` bez `TO authenticated`, więc obowiązują też rolę anon. Można wyłączyć ograniczenie albo wpisać obcą domenę i zepsuć embed klienta. Osobno: funkcja honoruje `skip_domain_check` z body (znane, R-05) | Migracja: polityki `TO authenticated`; usunąć `skip_domain_check` z funkcji (snippet go nie wysyła) | K (migracja; bez prób na produkcyjnej bazie) |

### Waga średnia

| ID | Plik:linia | Scenariusz | Oczekiwane → faktyczne | Poprawka | Potw. |
|---|---|---|---|---|---|
| **L4** | `playerRuntime.ts:87-97` | jsDelivr nie odpowiada (połączenie wisi, nie ma błędu). Widz klika play | Po kilku sekundach MP4 albo komunikat (T-19) → spinner bez końca. Fallback działa tylko przy zdarzeniu `error` | Limit czasu 8–10 s w `lib()`, po nim `cb(0)` | T |
| **L5** | `EmbedDialog.tsx:117-165, 445-447`, `generatePlayerCode.ts:140,220` | W dialogu przeciągam suwak koloru albo wpisuję szerokość | Podgląd nie przeładowuje strumienia przy każdym znaku (T-22) → każda zmiana daje nowe losowe `id`, nowy `srcDoc` i pełne przeładowanie iframe. Rozgrzewka rusza od nowa: manifest Mux, a przy ograniczeniu domeny także wywołanie edge function. Dotyczy nawet pola „wysokość", które nie wpływa na kod | Stałe `uid` na czas życia dialogu; debounce 300 ms na `srcDoc`; usunąć `embedHeight` z zależności | T |
| **L7** | `EmbedDialog.tsx:80-81, 195-202` (wcześniej) | Film ma zapisane ograniczenie do domeny A. Otwieram dialog i klikam „Kopiuj kod" | Dialog pokazuje zapisane ograniczenie → zawsze startuje z odznaczonym polem. Kopiowanie zapisuje `restrict_domain=false`, więc wcześniej wklejony embed przestaje być chroniony. Skopiowanie kodu dla domeny B zastępuje domenę A i embed na A przestaje działać | Wczytywać ustawienia przy otwarciu; nie zmieniać bazy przy samym kopiowaniu bez potwierdzenia; dopisywać domeny do listy | T |
| **L9** | `generatePlayerCode.ts:150, 251` | Safari / iOS ≤ 14, stare WebView (Chrome < 88) | Player widoczny → kontener ma tylko `aspect-ratio`, a wszystkie dzieci są `position:absolute`. Bez obsługi `aspect-ratio` wysokość wynosi 0 px i playera nie widać | `@supports not (aspect-ratio:1/1){#id::before{content:"";display:block;padding-top:56.25%}}` (procent z proporcji) | T (CSS) + K |
| **L10** | `playerRuntime.ts:92` | Podmiana pliku na CDN albo po drodze | Skrypt z CDN zweryfikowany → hls.js jest ładowany bez `integrity`. Wykonuje się na stronach klientów i w podglądzie w panelu | `t.integrity="sha384-…";t.crossOrigin="anonymous";` (wartość w 4.5) | T |
| **L11** | `playerRuntime.ts:88-96, 131` | Strona hosta ma loader AMD/RequireJS (np. Magento 2, Moodle) | HLS działa → `hls.min.js` to UMD: przy `define.amd` rejestruje moduł i nie ustawia `window.Hls`. Snippet zawsze spada do pełnego pliku MP4, a RequireJS zgłasza błąd „Mismatched anonymous define()" | Na czas ładowania ukryć `window.define` albo w Fazie 2 hostować własny build IIFE | T + Ź |
| **L16** | `generatePlayerCode.ts:125-138` | Użytkownik wkleja adres z paska: `https://www.example.pl/` | Działa też na `example.pl` → zapisywane jest `www.example.pl`; strona bez www i inne subdomeny dostają 403 | W `normalizeDomain` usuwać wiodące `www.` | T |
| **L29** | `EmbedDialog.tsx:114-115, 172, 195` | Zaznaczam „Ogranicz do domeny", zostawiam puste pole, kopiuję | Ostrzeżenie → kopiowany jest kod bez bramki z komunikatem o sukcesie; baza bez zmian | Traktować puste pole jak nieprawidłową domenę | T |
| **L30** | `EmbedDialog.tsx:474-480` (wcześniej) | a) Zapisane ograniczenie + zmiana dowolnej opcji. b) Przycisk fullscreen w podglądzie | a) Podgląd działa → iframe ma origin panelu, bramka odpowiada 403 i podgląd pokazuje „Ten film nie jest dostępny na tej stronie". b) Brak `allowfullscreen`, przycisk nic nie robi. c) `allow-scripts` razem z `allow-same-origin` daje skryptowi z CDN dostęp do `localStorage` panelu, w tym sesji Supabase | a) w podglądzie generować kod z `skipDomainCheck:true` i dopiskiem; b) dodać `allowFullScreen`; c) usunąć `allow-same-origin` (po zmianie a) | T (atrybuty) + K |
| **L35** | `playerRuntime.ts:151-158` | Strona klienta z embedem z ograniczeniem domeny, duży ruch | Bramka tylko dla zainteresowanych → wywołanie edge function (2 zapytania do bazy + podpisanie URL) przy każdym wyświetleniu playera blisko ekranu, także bez kliknięcia | Odpytywać bramkę przy `pointerenter`/kliknięciu albo trzymać wynik w `sessionStorage` na czas ważności URL | T (przebieg) + K (koszt) |

### Waga niska

| ID | Plik:linia | Scenariusz | Oczekiwane → faktyczne | Poprawka | Potw. |
|---|---|---|---|---|---|
| L8 | `playerRuntime.ts:147` | Bramka zwraca 400, 401, 404 albo 429 | Komunikat ogólny → „Ten film nie jest dostępny na tej stronie", co myli przy diagnozie i wyłącza auto-ponowienie po `online` | `fail(r.s===403?T.d:T.e,1)` | T |
| L12 | `playerRuntime.ts:173` | Widz ustawia 1.5x przed startem albo dochodzi do zmiany źródła (fallback MP4, recover) | Prędkość zostaje → ustawienie `src` resetuje `playbackRate` do `defaultPlaybackRate` (1). Etykieta nadal pokazuje 1.5x | W `rate()` dodać `e.defaultPlaybackRate=r;` | T (symulacja kroku ze specyfikacji) |
| L13 | `playerRuntime.ts:236, 242, 244` | Strona SPA / Turbo / pjax usuwa kontener z DOM | Player sprząta → brak `destroy`: instancja Hls, nasłuch `online` i interwał dual-audio zostają na zawsze | Sprawdzać `w.isConnected` w interwale albo `MutationObserver`; wtedy `hls.destroy()` i odpięcie nasłuchów | T |
| L14 | `playerRuntime.ts:186` | Dual audio, `audio.play()` odrzucone (np. iOS poza gestem) | Informacja dla widza → wideo gra bez dźwięku, bez komunikatu | Przy `NotAllowedError` pokazać stan wyciszenia i wznowić przy następnym tapie | T |
| L15 | `playerRuntime.ts:161` | Dwa embedy na stronie, play w obu | Drugi pauzuje pierwszy → grają jednocześnie. Plan (T-17) tego nie wymaga | Zdarzenie `bgs-play` na `document`; pozostałe playery pauzują | T |
| L17 | `generatePlayerCode.ts:136-137` | Wpis „pl", „com" albo „1234" | Błąd walidacji → „pl" dopuszcza wszystkie domeny .pl; „1234" zapisuje się jako `0.0.4.210` | Wymagać kropki (wyjątek: `localhost`), odrzucać same cyfry | T |
| L18 | `playerRuntime.ts:201-203` | Prawy przycisk myszy na pasku postępu (macOS/Linux: menu kontekstowe połyka `pointerup`) | Nic → zaczyna się przeciąganie; pasek zamarza, a kontrolki nie znikają do następnego kliknięcia w pasek | `if(e.button)return;` oraz `lostpointercapture` → `end` | T (logika) + K |
| L19 | `generatePlayerCode.ts:99-102` | Kolor brandu `url(//obcy.host/p)` | Odrzucony → przechodzi filtr i trafia do `background`. Strona klienta wysyła żądanie do obcego hosta. To nie jest wykonanie kodu | Dopuścić tylko `#hex`, `rgb/rgba/hsl/hsla(...)` z cyframi i nazwy kolorów | T |
| L20 | `generatePlayerCode.ts:193` | Snippet wklejony do szablonu Twig / Jinja / Nunjucks / HubL | Działa → reguła `@media (pointer:coarse){#id` zawiera `{#`, czyli otwarcie komentarza szablonu | Dodać spację: `{ #id …` | T |
| L21 | `generatePlayerCode.ts:117, 225, 233` | `aspect_ratio` = „constructor" / „toString" / „__proto__"; playback ID z samotnym surogatem | Fallback 16:9 → `TypeError` / `URIError`, dialog się wywraca | `Object.hasOwn(ASPECT_RATIOS, key)`; walidacja playback ID `/^[\w-]+$/` | T |
| L22 | `generatePlayerCode.ts:236-237`, `EmbedDialog.tsx:290` | Szerokość 100 px w trybie stałym; pole „wysokość" | Informacja → szerokość < 120 po cichu zmienia się w 640; pole wysokości nic nie robi | Podpowiedź przy polu; usunąć pole wysokości albo pokazywać wyliczoną wartość | T |
| L23 | `playerRuntime.ts:209-215` | a) „480p", gdy najniższy poziom to 540p. b) Jakość 720p, potem błąd i „Spróbuj ponownie" | a) Wybór najbliższego poziomu → nic się nie dzieje. b) Etykieta „Auto" → zostaje „720p", choć nowa instancja jest w trybie auto | a) przy braku poziomu brać najniższy; b) w `attach()` ustawić `qbt.textContent="Auto"`. Docelowo F1.7 | T |
| L24 | `playerRuntime.ts:75, 117` | Błąd manifestu, potem „Spróbuj ponownie" | Druga próba też ma auto-ponowienie → licznik `nr` nie jest zerowany | W `retry()` dodać `nr=0;mr=0;` | T |
| L25 | `playerRuntime.ts:55` | Film ≥ 1 h | `1:01:40` → `61:40` | Format `h:mm:ss` powyżej 3600 s | T |
| L26 | `playerRuntime.ts:218` | Strona hosta ma własny element w fullscreen; klik w przycisk playera | Player wchodzi w fullscreen → zamyka cudzy fullscreen | Wychodzić tylko gdy `fullscreenElement===w` | T |
| L27 | `generatePlayerCode.ts:356` | Popover, miniatura, „Responsywny" | CLS = 0 (T-21) → `<img>` bez wymiarów i proporcji | Dodać `width`/`height` albo `aspect-ratio` w stylu | T |
| L28 | `VideoPlayer.tsx:728-740` | Kopiuję kod dowolnego filmu | Tytuł w `aria-label` i `alt` → `EmbedDialog` ma prop `title`, ale strona go nie przekazuje; `alt=""` | Dodać `title={video.title}` | T |
| L31 | `EmbedDialog.tsx:74-77, 300-337` (wcześniej) | Zmiana „Fallback (iframe)", „Starszy kod embed", „oEmbed URL", „Metadane SEO" | Wpływ na kod → żadnego. Zakładka LLM daje ten sam kod co Inline | Usunąć albo oznaczyć „wkrótce" | T |
| L32 | `EmbedDialog.tsx:119-158, 203` (wcześniej) | Zakładka Email albo Transkrypcja, „Kopiuj kod" | Przycisk nieaktywny → kopiuje pusty tekst z komunikatem o sukcesie i zmienia ustawienia domeny w bazie | Wyłączyć przycisk, gdy `embedCode` jest pusty | T |
| L33 | `generatePlayerCode.ts:251` | Strona hosta z `dir="rtl"` | Pasek liczony od lewej → wypełnienie rośnie od prawej, a seek liczony jest od lewej | `direction:ltr` w stylu kontenera | T (brak deklaracji) + K |
| L34 | `get-embed-url/index.ts:3-7` | Każde wywołanie bramki | Preflight w cache → brak `Access-Control-Max-Age`, więc każde wywołanie to OPTIONS + POST | Dodać `"Access-Control-Max-Age": "86400"` | K |

---

## 4. Szczegóły i gotowe poprawki dla najważniejszych znalezisk

### 4.1 L1 — `recoverMediaError()` bez wznowienia ładowania

Źródła hls.js 1.5.7 (`dist/hls.js`, pobrane z jsDelivr do scratchpada):

- linie 28662–28669: `recoverMediaError()` robi tylko `detachMedia()` i `attachMedia(media)`;
- linia 9579: `onMediaDetaching` kończy się `this.stopLoad()`;
- linia 9556: `onMediaAttached` woła `startLoad` tylko pod warunkiem `config.autoStartLoad`.

Snippet ustawia `autoStartLoad:false`, więc po odzyskiwaniu kontroler strumienia zostaje w stanie STOPPED. Runtime woła wtedy tylko `tp()` (czyli `video.play()`), a flaga `loading` jest już 1, więc `go()` nie wywoła `startLoad` drugi raz. Od wersji 1.6 biblioteka sama woła `startLoad(time)` (sprawdzone w 1.6.15 z `node_modules`), ale snippet przypina 1.5.7.

Poprawka w `playerRuntime.ts:119`:

```js
else if(x.type===H.ErrorTypes.MEDIA_ERROR&&mr<2){mr++;var ct=v.currentTime;h.recoverMediaError();if(loading)h.startLoad(ct||-1);if(want)tp();}
```

Dodatkowe wywołanie jest nieszkodliwe także w hls.js ≥ 1.6. Test: `[L1] po recoverMediaError() ładowanie fragmentów jest wznawiane`.

### 4.2 L2 — dotyk uruchamia ukryty przycisk

Kolejność zdarzeń przy tapnięciu w dół kadru, gdy film gra, a kontrolki są ukryte:

1. `pointerdown` trafia w `<video>`, bo pasek ma jeszcze `pointer-events:none`.
2. Handler na kontenerze (faza capture, linia 228) woła `show()`. Klasa `bgs-on` włącza `pointer-events:auto` na pasku i przyciskach ±15 s.
3. Po oderwaniu palca przeglądarka robi nowy hit-test i wysyła `click` do elementu, który jest tam teraz, czyli do przycisku.

Handler kliknięcia w `<video>` ma zabezpieczenie (`visDown`), ale przyciski go nie mają. Test odtwarza kroki 1–3 na poziomie zdarzeń. Krok 3 zależy od przeglądarki (to znany problem „click-through" przy pokazywaniu nakładki w `touchstart`), więc wymaga potwierdzenia na telefonie albo w emulacji dotyku.

Propozycja — zablokować jeden `click` po dotyku, który odkrył kontrolki:

```js
// w handlerze pointerdown (capture), przed show():
blk=touch&&!vis;
// nowy nasłuch, też w fazie capture:
on(w,"click",function(e){if(!blk)return;blk=0;if(e.target!==v&&e.target!==bp&&!(er&&er.contains(e.target))){e.stopPropagation();e.preventDefault();}},true);
```

Trzeba dodać `blk=0` do deklaracji zmiennych. Duży przycisk play i nakładka błędu są wyłączone z blokady, bo są widoczne przed dotykiem.

### 4.3 L3 — fałszywy sukces przy kopiowaniu

`supabase-js` nie rzuca wyjątku przy błędzie, tylko zwraca `{ error }`. Obecny `try/catch` niczego więc nie łapie. `navigator.clipboard.writeText` nie jest awaitowane.

```ts
const { error } = await supabase
  .from("video_embed_settings")
  .upsert({ video_id: videoId, restrict_domain: true, allowed_domains: [normalizedDomain] }, { onConflict: "video_id" });
if (error) {
  toast.error("Nie udało się zapisać ograniczenia domeny. Kod nie został skopiowany.");
  return;
}
try {
  await navigator.clipboard.writeText(embedCode);
  toast.success("Kod skopiowany do schowka");
} catch {
  toast.error("Nie udało się skopiować. Użyj „Pokaż kod” i skopiuj ręcznie.");
}
```

`upsert` usuwa też wyścig „select, potem insert" przy podwójnym kliknięciu. Dla Safari bezpieczniej jest zapisać schowek przed zapytaniami do bazy albo użyć `ClipboardItem` z obietnicą — Safari odrzuca zapis do schowka wywołany po `await` poza gestem użytkownika. Tego nie mogłem sprawdzić bez przeglądarki.

### 4.4 L6 — otwarte polityki RLS

```sql
DROP POLICY "Authenticated users can read embed settings"   ON public.video_embed_settings;
DROP POLICY "Authenticated users can insert embed settings" ON public.video_embed_settings;
DROP POLICY "Authenticated users can update embed settings" ON public.video_embed_settings;

CREATE POLICY "embed_settings_select" ON public.video_embed_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "embed_settings_insert" ON public.video_embed_settings FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "embed_settings_update" ON public.video_embed_settings FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
```

Edge function używa klucza service role, więc zmiana jej nie dotyczy. Wniosek opiera się na treści migracji; nie wysyłałem żądań do produkcyjnej bazy. Nawet po tej poprawce ograniczenie domeny pozostaje pozorne dla filmów z Mux, bo publiczny manifest jest jawnie w snippecie (F3.1).

### 4.5 L10 — SRI dla hls.js

Skrót policzony z pliku pobranego dziś z `https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js` (412 351 B). jsDelivr wysyła `Access-Control-Allow-Origin: *`, więc `crossorigin="anonymous"` zadziała.

```js
t.integrity="sha384-1B+J55elPxu+trIhW7QThjZg3evX8C5P6zjB82Xnn46RKPAXpL+vkanRSjCidsJv";t.crossOrigin="anonymous";
```

Przed wdrożeniem warto policzyć skrót niezależnie drugi raz. Skutek uboczny: jeśli strona hosta ma już ten sam skrypt bez `crossorigin`, przeglądarka pobierze go ponownie.

### 4.6 L4 — limit czasu dla hls.js

```js
function lib(cb){
var done=0,to;
function fin(ok){if(done)return;done=1;clearTimeout(to);cb(ok);}
if(window.Hls){cb(1);return;}
to=setTimeout(function(){fin(0);},10000);
// …dalej jak dziś, z fin(…) zamiast cb(…)
}
```

Przy okazji: po błędzie skryptu każde ponowienie dokłada nowy `<script>`, a stary zostaje w `<head>` (linia 91). Warto usuwać tag z `_bgsErr`.

### 4.7 L5 — podgląd przeładowywany przy każdej zmianie

- `generatePlayerCode` losuje `id` przy każdym wywołaniu. Dialog powinien wygenerować `uid` raz (`useMemo` zależne od `videoId`) i przekazywać je w opcjach.
- `embedHeight` jest w zależnościach `useMemo`, choć nie wpływa na wynik.
- `srcDoc` powinien dostawać wartość z opóźnieniem (`useDeferredValue` albo `setTimeout` 300 ms), bo `input type="color"` emituje zmianę przy każdym ruchu kursora.

---

## 5. Zgodność z przeglądarkami (snippet nie przechodzi przez transpilację)

Składnia: **czysty ES5** — brak `let`/`const`, strzałek, szablonów, `?.`, `??`, spread, klas. Potwierdzone parserem acorn na 4 wariantach snippetu.

| Element | Wymaga | Zachowanie bez wsparcia |
|---|---|---|
| CSS `aspect-ratio` | Safari/iOS 15, Chrome 88, Firefox 89 | **Player ma 0 px wysokości (L9)** |
| CSS `min()` dla 9:16 | Safari 11.1, Chrome 79 | Jest fallback `width:100%` — OK |
| `:fullscreen` | Safari 16.4 | Jest osobna reguła `:-webkit-full-screen` — OK |
| Flex `gap`, `accent-color` | Safari 14.1 / 15.4 | Tylko kosmetyka |
| Poster WebP z `image.mux.com` | iOS 14, Safari 14 na macOS 11+ | Czarny kadr z przyciskiem play; odtwarzanie działa |
| Pointer Events | iOS 13 | Tap nie pokazuje kontrolek, pasek nie daje się przeciągać; play/pauza działają |
| `IntersectionObserver` | iOS 12.2 | Jest fallback: rozgrzewka od razu po `load` |
| `ResizeObserver` | iOS 13.4 | Jest fallback: `window.resize` |
| `fetch`, `Promise`, `URL`, `classList.toggle(x, bool)`, `document.currentScript` | iOS 10.3+ | Bez fallbacku; nie dotyczy wspieranych przeglądarek |
| `navigator.connection` | tylko Chromium | Sprawdzane przed użyciem — OK |
| Element fullscreen API | brak na iPhonie | Fallback `video.webkitEnterFullscreen()` — OK |

Wniosek:
- **iOS 15 i nowsze, aktualny Chrome / Firefox / Edge / Samsung Internet:** bez zastrzeżeń po stronie użytych API.
- **iOS 14:** player niewidoczny, dopóki nie będzie poprawki L9. Reszta działa.
- **iOS 13:** jak iOS 14, dodatkowo brak postera dla filmów z Mux.

Wykrywanie platformy (regex na `userAgent`) sprawdziłem testami: iPhone Safari i Chrome na iOS idą ścieżką natywną bez hls.js; Chrome na Androidzie używa hls.js, nawet jeśli zgłasza natywny HLS.

---

## 6. Bezpieczeństwo snippetu

**Sprawdzone i w porządku:**
- 19 pól wejściowych × 11 ładunków × 2 tryby = 416 snippetów (bez jednej pary: samotny surogat w playback ID wywraca generator wyjątkiem, to L21). Ładunki: `</script>`, cudzysłowy, `-->`, `<!--`, `javascript:`, `</style>`, U+2028/2029, NUL, samotny surogat, wstrzyknięcie do JSON, `{{…}}`, 50 000 znaków. Po sparsowaniu zawsze: 1 element główny, 1 `<script>`, 1 `<style>`, brak atrybutów `on*`, brak `javascript:` w `src`/`href`, skrypt się parsuje, wynik jest czystym ASCII.
- Wartości trafiają do JS wyłącznie przez `toScriptJson` (escapuje `<`, `>`, `&` i wszystko spoza ASCII), a do HTML przez `escapeHtml`.
- `safeUrl` odrzuca `javascript:`, `vbscript:`, `data:text/html`, `blob:`, `file:` i warianty z białymi znakami.
- `uid` spoza wzorca `^[a-zA-Z][\w-]*$` jest zastępowane losowym, więc nie da się wstrzyknąć nic przez `id` ani selektory CSS.
- Do snippetu wycieka tylko to, co potrzebne. Bez bramki: brak klucza anon i `video_id`. Z bramką: brak publicznej ścieżki MP4.

**Zastrzeżenia:**
- L6, L10, L19 (tabela).
- Przy „Ogranicz do domeny" manifest Mux i poster są jawnie w kodzie strony. Ochrona jest pozorna do czasu F3.1 (znane).
- Podgląd w dialogu: `allow-scripts` + `allow-same-origin` (L30).

**CSP strony hosta** — snippet wymaga:
`script-src` z `'unsafe-inline'` albo nonce/hash dla skryptu inline oraz `https://cdn.jsdelivr.net` (przy `'strict-dynamic'` wystarczy nonce na skrypcie inline, bo hls.js jest wstawiany przez `createElement`); `style-src 'unsafe-inline'`; `connect-src` dla `*.mux.com` i Supabase; `media-src blob:` plus Supabase; `img-src https://image.mux.com`; `worker-src blob:`. Przy CSP `script-src 'self'` snippet nie ruszy w ogóle — zostaje statyczny poster z przyciskiem, który nic nie robi (R-18, do rozwiązania wariantem iframe z F2.3). To samo dotyczy wstawienia przez `innerHTML` / `dangerouslySetInnerHTML`.

---

## 7. Sprawdzone i OK

**Generator**
- Proporcje: 16:9, 9:16, 1:1, 4:3. Wartości nieobsługiwane i błędne (`4:5`, `21:9`, pusty, `0:0`, `16/9`, ze spacjami, z wstrzykniętym CSS, pełnej szerokości cyfry) wracają do 16:9 i nigdy nie trafiają do CSS. Uwaga: `4:5` i `21:9` nie są obsługiwane, ale aplikacja nie pozwala ich wybrać.
- Szerokość stała: zaokrąglenie, limit 7680, wartości nienumeryczne i `1e999` → 640.
- `sizes` postera dla pionu nie przekracza 600 px; pusty tytuł daje `alt=""`.
- `mux_status` inny niż dokładnie `ready` wyłącza HLS.
- Brak znaków nowej linii poza `<script>`; skrypt działa po usunięciu albo zamianie nowych linii.
- Brak `{{`, `{%`, `${`, `<%` (Liquid, Vue, Handlebars, EJS).
- Ścieżki w Storage są sanityzowane przy uploadzie (`[a-zA-Z0-9_.-]`), więc brak kodowania URL w `directUrl` nie jest problemem dla nowych plików.

**`normalizeDomain`**
- Schematy, porty, ścieżki, wielkie litery, userinfo, kropka na końcu, `*.`, białe znaki, IPv4.
- IDN → punycode, czyli dokładnie to, co przeglądarka wysyła w `Origin`.
- Odrzucane: kilka domen naraz, spacje, `*`, IPv6, `file://`, zły port, etykiety z `_` lub `-` na brzegu, etykieta > 63 znaków, host > 253 znaków.

**Bramka `get-embed-url` a snippet**
- Metoda POST, `Content-Type: application/json`, `apikey`, `Authorization: Bearer <anon>`, body tylko z `video_id`.
- Wszystkie trzy nagłówki są w `Access-Control-Allow-Headers`; `Allow-Origin: *`; OPTIONS obsłużone przed czytaniem body.
- `config.toml` ma `[functions.get-embed-url] verify_jwt = false`. Zadziała po ponownym wdrożeniu funkcji. Do tego czasu snippet też działa, bo wysyła `Authorization` z kluczem anon w formacie JWT.
- Warunek domeny: przepuszcza domenę i subdomeny, blokuje `evilexample.pl`, `example.pl.evil.com`, `Origin: null` i pusty.
- Kody: 200 z `url` → start; 403 → komunikat o domenie od razu; 5xx, odpowiedź nie-JSON, błąd sieci → komunikat ogólny.

**Runtime — ładowanie**
- Po wejściu na stronę: zero żądań (brak hls.js, preconnect, fetch, `src`).
- IntersectionObserver z marginesem 200 px; `isIntersecting=false` nic nie rusza.
- Rozgrzewka czeka na `window.load` albo 3 s; `pointerenter` i `touchstart` też rozgrzewają.
- Brak IntersectionObserver / ResizeObserver / `navigator.connection` — działają ścieżki zapasowe.
- Film bez Mux nie pobiera hls.js (R-08).
- `autoStartLoad:false`; `startLoad()` wołane dokładnie raz, dopiero po kliknięciu.

**Runtime — wyścigi**
- Klik przed rozgrzewką, przed załadowaniem hls.js, przed manifestem, przed odpowiedzią bramki: `play()` w geście, spinner, start po gotowości.
- Podwójne kliknięcie = start i anulowanie, bez wiszącego spinnera. 20 szybkich kliknięć nie tworzy drugiej instancji.
- `NotAllowedError` → wraca przycisk play; `AbortError` ignorowany.
- Pauza wymuszona przez przeglądarkę aktualizuje UI.
- Po `ended` kolejne kliknięcie odtwarza od nowa bez drugiego `startLoad`.
- Spóźnione odpowiedzi bramki i zdarzenia starej instancji Hls są ignorowane.

**Runtime — wiele embedów i ponowne wstrzyknięcie**
- 3 embedy: jeden `<script>` hls.js, trzy niezależne instancje, start jednego nie rusza pozostałych (T-17).
- Embed dodany później używa istniejącego `window.Hls`; własne `window.Hls` hosta jest używane bez dokładania skryptu.
- Ponowne wykonanie skryptu nie inicjalizuje playera drugi raz.
- Ten sam snippet wklejony dwukrotnie (zduplikowane `id`) — oba działają.
- `currentScript` poza kontenerem (optymalizator przeniósł skrypt) → fallback po `id`.
- Brak kontenera → ciche zakończenie.

**Runtime — błędy**
- Błędy niefatalne ignorowane.
- Manifest: jedno ponowienie po 1 s, potem MP4.
- Sieć w trakcie oglądania: ponowienia po 1, 2 i 3 s, potem MP4 od tej samej pozycji; `playing` zeruje licznik.
- CDN zablokowany → MP4 (T-19); bez MP4 → komunikat i działające „Spróbuj ponownie".
- `Hls.isSupported() === false` → MP4.
- `online` wznawia tylko wtedy, gdy błąd przerwał oglądanie; odmowa domeny nie jest ponawiana.
- Wygasły podpisany URL (R-06): komunikat, „Spróbuj ponownie" pobiera nowy URL i wraca do pozycji.
- Natywny HLS na iOS z bramką: po błędzie fallback na podpisany MP4.

**Runtime — kontrolki**
- Auto-ukrywanie po 3 s w trakcie odtwarzania; na pauzie zostają; otwarte menu i przeciąganie wstrzymują ukrywanie.
- Tap w kadr przy ukrytych kontrolkach tylko je pokazuje; drugi tap pauzuje. Mysz pauzuje od razu.
- Kliknięcie w kadr przy otwartym menu tylko je zamyka.
- Pasek postępu: podgląd w trakcie, jeden seek przy puszczeniu, przycięcie do 0–100%, `pointercancel` nie przewija, nieaktywny przy nieznanej długości, `preventDefault` na `pointerdown`.
- ±15 s przycinane do zakresu filmu.
- Progi szerokości 480 / 320 / 236 px.
- Menu jakości wybiera najlepszy poziom ≤ progu, także dla pionu.
- Prędkość, wyciszenie, suwak głośności.
- Fullscreen: `requestFullscreen` → przy odrzuceniu fallback; `webkitRequestFullscreen`; iPhone → `webkitEnterFullscreen`; wyjątek połykany; drugi klik wychodzi.

**Runtime — dual audio**
- Wideo zawsze wyciszone; audio `preload=none` do rozgrzewki.
- Odblokowanie `<audio>` w tym samym geście co pierwsze kliknięcie, raz.
- Start na `playing`, pauza na `waiting` / `pause` / `ended`, synchronizacja po `seeked`, wspólna prędkość, korekta dryfu co 5 s przy różnicy > 0,3 s.
- Głośność i wyciszenie sterują `<audio>`.

**EmbedDialog**
- Podgląd zawiera dokładnie ten kod, który trafia do schowka.
- Domena jest normalizowana, w bazie ląduje sam host; istniejący wiersz jest aktualizowany, nowy wstawiany.
- Nieprawidłowa domena blokuje kopiowanie i nie dotyka bazy.
- Propsy `audio_track_path`, `aspect_ratio`, `mux_status`, `title` poprawnie trafiają do generatora.

---

## 8. Czego nie dało się sprawdzić bez przeglądarki

| Temat | Co trzeba zrobić |
|---|---|
| L2 — cel `click` po dotyku | Chrome z emulacją dotyku albo telefon: film gra, odczekać 4 s, tapnąć w dolne 40 px kadru i w miejsce przycisków ±15 s (T-12) |
| L3 — schowek w Safari | Safari na macOS: „Kopiuj kod", wkleić do edytora |
| L1 — przebieg na prawdziwym MSE | Potwierdzone w źródłach hls.js; w przeglądarce można wywołać z konsoli `recoverMediaError()` na instancji i sprawdzić, czy odtwarzanie wraca |
| L9 — wysokość 0 px | Safari 14 / iOS 14 (BrowserStack) albo wyłączenie `aspect-ratio` w DevTools |
| L12 — reset prędkości | Ustawić 1.5x przed kliknięciem play, porównać etykietę z faktyczną prędkością |
| Odblokowanie audio i wideo gestem na iOS | iPhone: R-14 oraz play przy „Ogranicz do domeny" na wolnej sieci |
| Renderowanie CSS (układ paska, 9:16, fullscreen) | Zakres agenta UX |

Nie uruchamiałem `docs/embed/test-page/generate.mjs`, żeby nie podmienić plików strony testowej drugiemu agentowi.

---

## 9. Nowy plik testów

`src/lib/embed/generatePlayerCode.edge.test.ts`

- Runtime jest naprawdę wykonywany: kod wycięty z wygenerowanego snippetu trafia do `new Function`, a środowisko to jsdom z atrapami `HTMLMediaElement` (stan + zdarzenia `play`/`pause`/`waiting`), `window.Hls`, `fetch`, `IntersectionObserver`, `ResizeObserver` i fałszywymi timerami.
- Atrapa `recoverMediaError()` odwzorowuje zachowanie hls.js 1.5.7 opisane w 4.1.
- Testy dialogu renderują prawdziwy `EmbedDialog` z atrapą klienta Supabase, `sonner` i `useBrandSettings`.
- Test zgodności ES5 używa `acorn`, który jest w `node_modules` jako zależność pośrednia (jsdom). Jeśli kiedyś zniknie, trzeba go dodać do `devDependencies`.
- Kilka testów czyta pliki źródłowe (`index.ts` funkcji, `config.toml`, migrację, `VideoPlayer.tsx`), żeby pilnować kontraktu między snippetem a backendem.

Grupy testów:

| Grupa | Zwykłe | `it.fails` |
|---|---|---|
| Składnia i zgodność przeglądarek | 7 | 4 (L9, L10, L20, L33) |
| Bezpieczeństwo i wstrzyknięcia | 28 | 3 (L19, L21, L27) |
| Proporcje i rozmiar | 9 | 1 (L21) |
| `normalizeDomain` | 5 | 0 |
| Bramka ↔ snippet ↔ dialog | 7 | 2 (L16, L17) |
| Runtime: fasada i rozgrzewka | 9 | 0 |
| Runtime: wyścigi kliknięć | 8 | 0 |
| Runtime: bramka domeny | 11 | 1 (L8) |
| Runtime: hls.js i `window.Hls` | 12 | 1 (L4) |
| Runtime: błędy HLS | 10 | 2 (L1, L24) |
| Runtime: kontrolki i dotyk | 13 | 3 (L2 ×2, L18) |
| Runtime: jakość, prędkość, fullscreen | 6 | 4 (L12, L23 ×2, L26) |
| Runtime: dual audio | 6 | 0 |
| Runtime: sprzątanie | 2 | 1 (L13) |
| EmbedDialog | 12 | 8 (L3 ×2, L5 ×2, L7, L28, L29, L32) |
| **Razem** | **145** | **30** |
