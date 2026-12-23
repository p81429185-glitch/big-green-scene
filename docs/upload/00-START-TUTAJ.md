# Szybszy upload filmów: podsumowanie

> Plik łączy oba raporty agentów Fable 5.2. Szczegóły są w:
> - [`01-research-rynek-i-kod.md`](01-research-rynek-i-kod.md) — analiza naszego kodu i research przez Fortress, GitHub i fora
> - [`02-deep-research.md`](02-deep-research.md) — deep research: jak robią to YouTube, Vimeo, Mux, Cloudflare; fizyka uploadu; koszty; **gotowe SQL-e w sekcji 9**
>
> Stan na 2026-12-18. Kod uploadu nie był zmieniany. Czasy są szacunkami, bo testowego uploadu na produkcję nie robiliśmy.

---

## 1. Co naprawdę spowalnia (5 przyczyn)

| # | Przyczyna | Skąd wiemy |
|---|---|---|
| 1 | **Ściana „~2 GB” to ustawienie Lovable, nie nasz kod.** Lovable Cloud przyjmuje domyślnie pliki do 2 GB, a maksymalnie 5 GB. Kod i bucket mają 5 GB. | dokumentacja Lovable (oba raporty) |
| 2 | **Kompresja w aplikacji nie działa w ogóle.** Adres silnika ffmpeg (`useVideoCompression.ts:58`) zwraca **404**. Po kliknięciu „Kompresuj” aplikacja po cichu wysyła oryginał, więc kompresujesz ręcznie poza aplikacją. | sprawdzone curl-em, 3 razy niezależnie |
| 3 | **Kompresja szkodzi jakości i zwykle nie oszczędza czasu.** Mux i tak przekodowuje, więc to podwójna strata jakości. Bitrate 5 Mb/s dla 1080p jest niższy niż zalecają YouTube (8–12), Vimeo (10–20) i Mux (7). Mux liczy opłatę za minuty, a nie za GB. | raport 02, sekcja 4 |
| 4 | **Wznawianie uploadu jest zepsute.** Identyfikator wznawiania zawiera losowy UUID (`useVideoStore.ts:327–328, 501`), a po błędzie wysłane dane są kasowane (`:593`). Przerwa w sieci dłuższa niż ok. 37 s albo odświeżenie strony to start od zera. To najpewniej źródło „crashy” przy dużych plikach. | oba raporty, potwierdzone w kodzie |
| 5 | **Upload jest strukturalnie wolny.** Kawałki po 6 MB i jeden strumień dają ok. 800 żądań na plik 5 GB. Serwer TUS Supabase nie umie wysyłać równolegle. Używamy zwykłego adresu projektu zamiast zalecanego `<ref>.storage.supabase.co`. | raport 01, punkty 7–8 |

Pamięć przeglądarki raczej nie jest problemem, bo plik jest czytany kawałkami (`file.slice`).

---

## 2. Plan: nic się nie pogorszy, każdy krok ma wyjście awaryjne

### Etap 0 — od razu, bez kodu (Ty, ok. 5 minut)
1. **Lovable → More → Storage → Settings → „Upload size limit” → ustaw 5 GB.**
2. **Przestań kompresować pliki do 5 GB.** Wysyłaj oryginał: będzie lepsza jakość i zero czasu na kompresję.
3. Zrób speedtest (prędkość **wysyłania**) i podeślij mi wynik. Od niego zależy, ile da reszta.

> Same te dwa kroki likwidują najdłuższą część procesu, czyli kompresję.

### Etap A — szybkie poprawki obecnego uploadu (0,5–1 dnia pracy, bez SQL)
- adres `<ref>.storage.supabase.co` dla uploadu (zalecenie Supabase);
- poprawny rozmiar kawałków i usunięcie błędnego „adaptacyjnego” przełączania;
- **prawdziwe wznawianie** po przerwie w sieci i po odświeżeniu strony, przycisk „Ponów”, bez kasowania wysłanych danych;
- ostrzeżenie przed zamknięciem karty w trakcie uploadu i blokada usypiania ekranu (Wake Lock);
- link dla Mux ważny 24 h zamiast 1 h (żeby Mux zdążył pobrać duży plik);
- usunięcie martwej kompresji z UI, albo zostawienie jej jako wyłączonej opcji.

**Efekt:** szacunkowo 10–45% szybciej na łączu 50 Mb/s i 2–4× szybciej na 300 Mb/s, a do tego koniec „crashy” przy długich uploadach.

### Etap B — pliki powyżej 5 GB: upload prosto do Mux (2–4 dni, za przełącznikiem)
- Przeglądarka wysyła plik **bezpośrednio do Mux** (Mux Direct Upload + UpChunk). Jest jeden transfer zamiast dwóch, nie ma limitu 5 GB, a sesja wznawiania trwa do 7 dni.
- Na start **tylko dla plików powyżej 5 GB**. Mniejsze idą dalej obecną drogą. Gdy coś nie działa, aplikacja automatycznie wraca do obecnego uploadu.
- **Minus:** oryginał nie leży w Supabase, więc odtwarzanie awaryjne, embed „bez Mux” i transkrypcja wymagają dopasowania (6 miejsc w kodzie, wypisane w raporcie 01).

### Alternatywa C — Cloudflare R2 (tylko przy bardzo szybkim łączu)
Równoległy upload po 4 części i oryginał zostaje u nas. Najszybsza opcja przy łączu od 300 Mb/s, kosztuje ok. 7–37 $ miesięcznie, wymaga konta Cloudflare. **Na razie nie polecam.** Wrócimy do niej, jeśli speedtest pokaże bardzo szybkie łącze.

---

## 3. Ile to da (szacunek, czas od wybrania pliku do „gotowe”)

| Plik | Wariant | 50 Mb/s | 100 Mb/s | 300 Mb/s |
|---|---|---|---|---|
| 2 GB | dziś (bez Twojej kompresji) | ~11 min | ~8 min | ~6 min |
| 2 GB | po etapie A / B | ~8 min | ~5 min | ~4 min |
| 10 GB | dziś | **niemożliwe** | **niemożliwe** | **niemożliwe** |
| 10 GB | etap B | ~31 min | ~18 min | ~11 min |

**Uczciwie:** przy łączu 50–100 Mb/s wąskim gardłem jest samo łącze. Największy zysk to **wyrzucenie kompresji** i **niezawodne wznawianie**, a nie magiczne przyspieszenie transferu.

---

## 4. Przy okazji: oszczędność pieniędzy
- `submit-to-mux` zamawia u Mux pliki MP4 (`mp4_support: "capped-1080p"`). Ta opcja jest przestarzała i płatna, a aplikacja nigdzie tych MP4 nie używa. Można ją wyłączyć.
- Usunięcie filmu w aplikacji nie kasuje go w Mux, więc przechowywanie jest dalej naliczane.
- Jakość kodowania Mux (`basic` / `plus`) to ustawienie Twojego konta Mux. Jeśli jakość jest priorytetem, polecamy `plus`.

---

## 5. Czego potrzebuję od Ciebie
1. Jaki jest teraz limit w Lovable (Storage → Settings)? Ustaw go na 5 GB.
2. Speedtest, czyli prędkość **wysyłania**.
3. Typowy film: rozmiar, długość, rozdzielczość, i czym go teraz kompresujesz.
4. Wynik **SQL diagnostycznego**: raport 02, sekcja 9.1. Tylko czyta dane, niczego nie zmienia. Wklej go w SQL Editor w Lovable i odeślij mi wynik.
5. Decyzja: robimy **etap A** teraz? Etap B zrobimy po pomiarach.

Pozostałe SQL-e (tabela pomiarów, przełącznik metody uploadu, kolumny dla etapu B) są gotowe w raporcie 02, w sekcjach 9.2–9.4. **Wklejamy je dopiero wtedy, gdy wdrażamy dany etap.**
