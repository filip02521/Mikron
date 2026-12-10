@AGENTS.md

# Projekt w skrócie

OnTime — wewnętrzny system dostaw i zakupów (dostawcy, zamówienia ZD/ZK, magazyn, odprawy) połączony z Subiektem przez REST API. Next.js 16 (App Router) + React 19, Tailwind 4, PostgreSQL przez `pg`, testy Vitest i Playwright.

- `src/app/<moduł>/` — ekrany (np. `zamowienia`, `zakupy`, `dostawy`, `zk`, `moje`, `tablica`, `admin`); `src/app/api/` — trasy, w tym `cron/*`.
- `src/lib/` — logika domenowa (`subiekt`, `orders`, `sales`, `customs`, `stock-watch`, `db`, `auth`).
- `supabase/migrations/` + `db/migrations/` — migracje SQL (patrz niżej, AGENTS.md).

# Sprawdzenie zmiany

- `npx tsc --noEmit`, `npm run lint`, `npm test` (Vitest) — zawsze przed oddaniem.
- `npm run audit:design` — po zmianie UI; `npm run audit:db-access` i `npm run audit:server-action-redirect` — po zmianie akcji lub tras.
- `npm run test:e2e` (Playwright) — przy zmianie przepływu ekranu.
- Ekran sprawdzaj w przeglądarce jako rola, która go używa (konto handlowca, zakupów, admina — nie podgląd admina), na lokalnym dev pod własną nazwą `<zadanie>.localhost`. Logowanie bez czytania hasła: `npm run dev:login -- <rola> http://<zadanie>.localhost:<port>` czyta `.env.test-<rola>.local` (role: `account` = handlowiec, `zakupy`, `admin`) i wypisuje jednorazowy link ważny 5 minut — otwórz go w przeglądarce. Gdy logowanie jako rola się nie udało, napisz w raporcie, że sprawdzenia w przeglądarce nie było i dlaczego; test renderu go nie zastępuje.
- Każdy ekran, okno i przycisk przed oddaniem czytaj oczami nowego użytkownika, który zna branżę, ale nie ten ekran. Z samego widoku ma wiedzieć, co przedstawia ekran, co jest klikalne i co zrobi każdy przycisk (etykieta mówi skutek: „Utwórz ZD”, nie „OK”). Bez zbędnego tekstu: gdy ekran potrzebuje akapitu instrukcji, popraw strukturę albo etykietę. Jeśli na któreś z tych pytań widok nie odpowiada, to błąd do poprawienia, nie uwaga do raportu.

# Dokumentacja — przeczytaj, gdy zadanie dotyczy tematu

- `DESIGN.md` — każda zmiana UI.
- `DESIGN-serwis.md` — każda zmiana w `/serwis` (własny świat panelu serwisu: paleta, pas zamiast menu, rubryki i pieczątki; reszta jak w `DESIGN.md`).
- `docs/integrations/subiekt.md`, `subiekt-errors.md` — wszystko, co woła Subiekt.
- `docs/zamowienia-jeden-silnik.md` — logika zamówień do dostawców (Kreator, Braki, Automat).
- `docs/database-local-postgres.md` — lokalna baza i migracje.
- `docs/server-deploy.md`, `cron-windows-server.md`, `production-urls.md` — deploy, crony, adresy produkcji.
- `docs/plans/` — plany w toku (np. `ciemny-tryb.md`, `odprawa-celna.md`).

# Dokumenty od dostawców — najpierw Dysk Google, potem Gmail

- Faktury, potwierdzenia zamówień, dokumenty dostawy i inne pliki od dostawców szukaj najpierw na Dysku Google (konektor Drive, `search_files`). Do Gmaila sięgaj dopiero, gdy na Dysku ich nie ma — i powiedz wtedy, skąd jest plik.
- Załączniki z poczty trafiają na Dysk automatycznie pod nazwą `RRRR-MM-DD Dostawca – ZD nn-M-mm-rrrr – nazwa pliku`; w opisie pliku jest nadawca, temat, numer ZD i link do maila.
- Zapytanie: `title contains 'Dostawca'` albo `fullText contains 'numer'`, sortowanie `modifiedTime desc` (pole `name` nie działa).
- Brak pliku na Dysku nie znaczy, że dokumentu nie ma — część faktur idzie na inne skrzynki.

# Pliki Claude na Dysku — przeczytaj przed pracą z pocztą i dostawcami

Dział dostaw ma na Dysku Google (folder „Dział dostaw – dane wspólne”) zestaw plików prowadzonych przez Claude. Szukaj ich po nazwie (`title contains 'Claude –'`), nie po zapamiętanym ID.

- Przed szkicem maila, zleceniem odbioru, zapytaniem albo podpisaniem dokumentu przeczytaj „Claude – dane stałe i kontakty (Dział dostaw)”: reguły 0–11, wpis danego dostawcy lub spedytora, wzory. Plik jest długi (ok. 80 tys. znaków) — reguły czytaj w całości, resztę wyszukuj po nazwie firmy.
- Sprawdź, czy sprawa ma wiersz w arkuszu „Claude – sprawy w toku (Dział dostaw)”.
- Nowe ustalenia (kontakt, tryb zamawiania, zasada, stan sprawy) dopisz na koniec pracy do „Claude – zmiany do wprowadzenia (Dział dostaw)” — pod właściwy nagłówek, z datą i źródłem. Do pliku głównego i arkusza trafiają zbiorczo, dopiero na polecenie „wprowadź”.
- SDS, cenniki, katalogi, deklaracje: najpierw arkusz „Claude – rejestr dokumentów (Dział dostaw)”.
- Z reguł pliku najłatwiej pominąć: 3–5 ostatnich wysłanych maili tego samego typu jako wzór (reguła 0), sprawdzenie szkiców przed utworzeniem nowego, porównanie potwierdzenia zamówienia z PDF ZD przed akceptacją lub podpisem.
- W podsumowaniu napisz, co z tych plików wykorzystano i co do nich dopisano.

# Linki do maili (Gmail MCP)

- Link do maila buduj z szesnastkowego ID wiadomości (pole `id`, np. `1a1c4b3676b29982`): `https://mail.google.com/mail/u/0/#all/<id>`.
- Nie podawaj linków z pola `viewUrl` konektora (`…?authuser=…#all/thread-f:…|msg-f:…`) — nie otwierają się.
- Bierz ID konkretnej wiadomości, nie wątku — ID wątku bywa inne i może wskazywać usunięty szkic.
- Obok linku podaj nadawcę, temat i datę, żeby mail dało się znaleźć ręcznie.
- Szkice: zamiast linku napisz, że szkic jest w „Wersjach roboczych”, i podaj adresata oraz temat.

# Szkice maili (Gmail MCP)

- Załączaj dokumenty, których dotyczy mail i które da się pobrać (faktura, packing list, deklaracja zgodności, potwierdzenie przelewu, plik zamówienia) — bez pytania. W podsumowaniu wypisz, co załączono i czego nie udało się załączyć.
- Zero śmieciowych załączników: żadnych obrazków z podpisów ani pustych plików z cytowanego wątku (patrz niżej).
- Nie używaj `replyToMessageId`. Odpowiedź w wątku dokleja cytat oryginału z obrazkami z podpisów (`~WRD*.jpg`, `image00*.png`), z których Gmail robi puste załączniki. `update_draft` cytatu nie usuwa — serwer dokleja go z powrotem.
- Zamiast tego nowy szkic z tematem `Re: <temat wątku>` i numerem zamówienia/sprawy w treści.
- `update_draft` usuwa pliki ze szkicu — przy zmianie szkicu z załącznikami utwórz nowy z tymi samymi plikami i usuń stary.
- Plik do załączenia musi leżeć w katalogu projektu albo w scratchpadzie — pobrany załącznik z `tool-results` najpierw tam skopiuj pod czytelną nazwą.
- Przed oddaniem szkicu sprawdź `get_draft` w formacie `RAW` (zwykły widok nie pokazuje załączników szkicu): części `Content-Disposition: attachment` to tylko dokumenty dodane celowo.
