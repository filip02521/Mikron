# ZK z maila: wybór maila z Gmaila handlowca i weryfikacja towarów

Stan: plan, 19.11.2026, poprawiony po dwóch pomiarach: 6 maili porównanych z dokumentami (sekcja 10) i 30 zamówień z tygodnia (sekcja 11). Decyzja 9: PDF przez bibliotekę, obrazy przez Gemini. Kroki 1–4 są zbudowane lokalnie (bez commita), reszta to plan. Przycisk „Nowe ZK z maila” na `/zk` jest zablokowany (kłódka) do czasu uruchomienia.

Plan rozbudowuje to, co już działa (`/zk/z-maila`: wklejony mail → klient i pozycje → ZK w kopii testowej Subiekta), zamiast pisać ekran od nowa.

## 1. Praca, którą wykonuje handlowiec (JTBD)

**Rola:** handlowiec i kierownik sprzedaży (`sales`, `sales_manager`). Pośrednio zakupy, bo z ZK powstają prośby o brakujący towar.

**Job:** kiedy klient przysyła zamówienie mailem, chcę zamienić je na ZK w Subiekcie z właściwymi towarami i ilościami, żeby klient dostał to, co zamówił, a ja mógł śledzić realizację w OnTime.

**Kontekst:** biurko, w trakcie dnia, często kilka maili naraz. Mail bywa listą punktów, tabelką, załącznikiem PDF/Excel, zdjęciem kartki, przekazaną wiadomością albo zdaniem „to samo co ostatnio”.

**Dziś (hipoteza z kodu, do potwierdzenia na prawdziwych mailach):**
1. Otwiera mail w Gmailu.
2. W Subiekcie szuka klienta po nazwie albo NIP-ie.
3. Dla każdej linii szuka towaru po nazwie lub symbolu. ⚠ Tu traci czas i pewność: warianty (kolor A2/A3, rozmiar, „4B” vs „3B”), opakowanie vs sztuka, stare nazwy.
4. Wpisuje ilości i zapisuje ZK.
5. Osobno dodaje numer ZK do „ZK czekających” w OnTime.

**Kryteria sukcesu:**

| Zminimalizować… | Jak poznamy |
|---|---|
| liczbę złych towarów, które OnTime wybrał sam | Odsetek pozycji „Pewne” zmienionych przez handlowca przed zapisem i różnice po odczycie ZK. Cel: 0 na zbiorze testowym przed produkcją. |
| czas od otwarcia maila do ZK | Czas od wybrania maila do „Utworzono”. Cel do ustalenia po pomiarze. |
| liczbę pozycji szukanych ręcznie | Odsetek pozycji bez kandydata, które handlowiec wyszukał sam. |
| ryzyko dwóch ZK z jednego maila | Mail użyty do ZK jest oznaczony, a druga próba pyta przed utworzeniem. |

**Siły:**
- *Push:* przepisywanie i szukanie wariantów w Subiekcie.
- *Pull:* mail w jednym kliknięciu, towary podpowiedziane z historii klienta.
- *Nawyk:* robi to w Subiekcie od lat.
- *Obawa:* że OnTime wybierze zły kolor albo rozmiar, a nikt tego nie zauważy. Dlatego cały plan stoi na zasadzie z sekcji 3.

## 2. Co już jest w repo

| Element | Plik | Co robi |
|---|---|---|
| Ekran ZK z maila | `src/app/zk/z-maila/page.tsx`, `src/components/sales/ZkFromMailClient.tsx` | Pole na wklejony mail, grupy „Do wyboru / Do sprawdzenia / Rozpoznane”, wyszukiwarka towaru i klienta, „Utwórz” |
| Czytanie maila | `src/lib/sales/zk-from-mail/parse.ts` | Nadawca (też z przekazanego), NIP, linie z ilością i symbolem, pomija stopki i cytaty |
| Dopasowanie | `src/lib/sales/zk-from-mail/match.ts` | Klient: e-mail z karty → NIP → domena. Towar: dokładny symbol → nazwa (rdzenie słów, kody wariantów) |
| Tworzenie ZK | `src/app/actions/zk-from-mail.ts`, `create.ts` | Walidacja, zapis do Subiekta, odczyt z powrotem i lista różnic. **Tylko `:5082` (kopia testowa)** |
| Gmail | `src/lib/google/gmail.ts`, `gmail-connections.ts`, `/api/google/connect` | Połączenie per osoba (`google_mail_connections`), lista wiadomości, tekst, załączniki PDF. Dziś tylko dla zakupów i zgoda obejmuje wysyłkę |
| AI | `src/lib/customs/customs-ai.ts` | Gemini (`GOOGLE_AI_API_KEY`) z odpowiedzią JSON wg schematu i zapasowym modelem |
| Historia klienta | `src/lib/subiekt/client-equipment.ts` | Faktury FS klienta z pozycjami (karta sprzętu w serwisie) |
| Lista ZK | `/zk`, `sales_zk_watches` | Śledzenie ZK, zakres prośby, listy zębów |

## 3. Zasada dokładności

OnTime **sam wybiera towar tylko wtedy, gdy ma dowód, który nie zależy od zgadywania**. W każdym innym przypadku pokazuje kandydatów z powodami, a wybiera handlowiec. Odsetek trafień nie jest miarą: liczy się odsetek trafień poprawnych, sprawdzony na pozycjach, które klient faktycznie dostał.

### Źródła dowodu dla pozycji

| # | Źródło | Siła | Uwagi |
|---|---|---|---|
| D1 | Kod Mikran (`tw_PLU`, ten sam co EAN w `tw_PodstKodKresk`) z maila | Pewny dla **towaru z kodu**; wariant osobno (niżej) | Klienci piszą go w 72% linii. Na `:5080` parametr `plu` jest pomijany; działa `search=<kod>` i dokładne porównanie z PLU/EAN w wyniku (wyszukiwanie sprawdzone na 34 kodach z maili; dla pozostałych potwierdzone tylko, że kod z maila równa się PLU pozycji na ZK) |
| D1b | Symbol Subiektu z maila, jednoznaczny | Pewny | Już jest. Liczba bez liter pasująca naraz do PLU jednego towaru i symbolu innego (np. 2134) to konflikt, rozstrzyga nazwa z linii |
| D2 | Potwierdzone przypisanie: ta sama fraza od tego klienta była już przypisana do tego towaru i ZK powstało | Pewny | Nowa tabela przypisań; zapis dopiero po utworzeniu ZK, nie po samym kliknięciu |
| D3 | Historia klienta: towar był na jego FS/ZK w ostatnich 24 mies. i pasuje nazwą | Mocny | Podnosi kandydata na górę; sam nie wystarcza do „Pewne” |
| D4 | Nazwa w Subiekcie (rdzenie słów) | Słaby | Tylko kandydaci |
| D5 | Odczyt AI (Gemini) linii z treści i załączników. **Odłożony (decyzja 1)**, zasady na później | Pomocniczy | AI rozbija tekst na pozycje (opis, ilość, jednostka, wariant, symbol, cytat). **Nigdy nie wybiera towaru.** Cytat musi występować w mailu dosłownie, inaczej pozycja jest odrzucona |

### Kontrole na każdej pozycji

- **Kod wskazuje rodzinę, wariant wynika z tekstu.** Kod ze strony sklepu bywa kodem jednego wariantu: 12047 to Deep Dentin A1, a klient pisze A3 i B1, D2; 493 to kamień R2, a klient chce R1, R2, R4. Gdy linia ma tokeny wariantu (odcień A3/B1, „nr 7”, „Kształt: 6”, rozmiar 98x20, symbole 505/506), OnTime szuka rodzeństwa towaru z kodu: ta sama grupa Subiektu (`tw_IdGrupa`), wspólne słowo główne nazwy i token wariantu jako całe słowo. Liczby porównuje bez zer z przodu („6” = „06”) i z numeracją w nawiasie („nr 11 (15)”). Jeden kandydat → pierwszy na liście z powodem „kod 12047 → A1, w mailu A3”, ale nadal „Do sprawdzenia” (reguła niżej: kod i tekst z różnymi wariantami nigdy nie wybierają się same; poluzować może dopiero test wsteczny).
- **Wariant musi się zgadzać.** Inny kod wariantu w nazwie wyklucza kandydata z „Pewne”, nawet przy D2 i D3.
- **„Każdy kolor po 3 szt”, „po 10 z każdego koloru”:** OnTime proponuje wszystkie aktywne warianty z rodziny, z liczbą („5 kolorów × 3 szt.”), a handlowiec potwierdza listę jednym kliknięciem. Nigdy „Pewne” bez potwierdzenia.
- **Kod i tekst wskazują różne warianty** (15 na 60 linii z kodem): nigdy wybór automatyczny i bez domyślnego zaznaczenia. Handlowiec wybrał wariant z tekstu 12 razy, a z kodu 3 razy (sekcja 10). Wiersz pokazuje oba towary obok siebie: „Kod 1878 → Elite HD+ Regular Body · W mailu: Light Body Normal”.
- **Tokeny wariantu** to także słowa kolorów i nazwy odcieni (białe/biały, zielone, violet, opaque), gramatura i pojemność z przeliczeniem jednostek (1 L = 1000 ml).
- **Kilka wariantów z jedną ilością:** ilość równa liczbie wariantów → po 1 szt.; „po N z każdego” → N każdego, a suma ma się zgadzać z ilością w linii. Inaczej pytanie przy wierszu.
- **Kilka wariantów w jednej linii:** w nawiasie („nr.6 - 6szt, nr.12 - 6szt”), w kolejnych liniach („Kształt: 7 x1 / 15 x2”) albo po przecinku („R1 5szt, R2 5szt”). Każdy wariant to osobna pozycja ZK z własną ilością, a cytat wskazuje tę samą linię maila.
- **Jednostka:** mail mówi „op.”, a towar jest w sztukach (albo odwrotnie), albo podaje obie („200 szt (2 op)”). Wtedy ostrzeżenie przy ilości: „W mailu: 200 szt (2 op). Na ZK pójdą 2 op. Sprawdź.”
- **Linia bez ilości:** OnTime wpisuje 1 szt. (tak było na dokumentach w 2 z 2 przypadków) i oznacza wiersz „w mailu bez ilości”.
- **Promocja „5+1 gratis”:** zawsze dwie pozycje: 5 szt. w cenie i 1 szt. za 0,01 zł (decyzja 6). OnTime proponuje taki podział, gdy linia ma „+1 gratis” albo „5+1”.
- **Ilość nietypowa:** ponad 5 razy więcej niż zwykle u tego klienta (D3). Wtedy ostrzeżenie, nie blokada.
- Towar zablokowany albo wycofany nie jest kandydatem. Już jest.
- Dwie linie z tym samym towarem: podpowiedź „połącz”.
- **Zęby** (katalog zębów): kolor, fason i ilości z maila trafiają do uwag ZK (decyzja 3). Lista zębów w OnTime pozostaje wymagana dopiero przy prośbie do zakupów.

### Reguła „Pewne”

Pozycja dostaje „Pewne” tylko w tych przypadkach:
- D1 jednoznaczny;
- D2 dla tego klienta, przy zgodnym wariancie;
- D3 i D4 wskazują ten sam jeden towar, wariant się zgadza, a inny kandydat nie ma porównywalnego wyniku.

Wszystko inne trafia do „Do sprawdzenia” albo „Do wyboru”, z widocznym powodem („kupował 3 razy, ostatnio 12.09”, „symbol z maila”, „taka sama fraza w ZK 812/M/10/2026”).

### Klient

Kolejność już jest: e-mail z karty → NIP → domena. Dochodzą dwie rzeczy:
- **Adres nadawcy z nagłówka Gmaila** zamiast szukania w tekście. Pewniejsze, a przekazany mail dalej czytamy z treści.
- **Przypisanie adresu potwierdzone przy poprzednim ZK** (adres → `kh_Id`), gdy adresu nie ma na karcie klienta. Zapis tylko po utworzeniu ZK.
- **NIP z innymi literami:** w jednej stopce „NIP” było pisane cyrylicznym „Р”. Przed szukaniem litery podobne do łacińskich zamieniamy na łacińskie. NIP bywa też w stopce prawnej („KRS … NIP 527-…”).
- Dwa z sześciu maili przyszły z darmowej skrzynki (gmail.com), więc domena nic nie mówi i liczy się adres na karcie, NIP albo przypisanie z poprzedniego ZK.

## 4. Gmail

**Połączenie:**
- Handlowiec łączy **własną** skrzynkę.
- Zgoda tylko na odczyt (`gmail.readonly`), bez wysyłki. `exchangeGmailCode` dziś wymaga zgody na wysyłkę, więc trzeba dopuścić połączenie tylko do odczytu.
- Karta Gmaila w `/ustawienia` dostępna dla `sales` i `sales_manager`.
- Na `/zk/z-maila` przycisk „Połącz Gmail” z jednym zdaniem: „OnTime tylko czyta maile, które otworzysz. Nic nie wysyła i niczego nie usuwa.”

**Lista maili:**
- Zapytanie: `in:inbox newer_than:14d -from:mikran.pl`, najwyżej 50 wiadomości, z wyszukiwarką (treść przekazywana do Gmaila).
- **Treści maili nie zapisujemy w bazie.** Zapisujemy tylko powiązanie mail → ZK: identyfikator wiadomości Gmail, Message-ID, `dok_Id`, kto i kiedy. To powiązanie chroni przed drugim ZK z tego samego maila.

**Załączniki:**
- W pomiarze zamówienia były w treści (6 z 6). Jedyny PDF to nasza własna pro forma dołączona w odpowiedzi.
- Dlatego załączniki są w pierwszej wersji tylko pokazywane, a odczyt PDF i XLSX przez AI przechodzi do późniejszego kroku, jeśli pojawią się zamówienia w załącznikach.

**Wątek:** mail z zamówieniem bywa łańcuchem (klient → handlowiec → biuro → odpowiedź do klienta). Zamówienie to najgłębsza wiadomość od adresu spoza firmy. Tak już działa `parse.ts` dla wklejonego tekstu, a z Gmaila mamy dodatkowo nagłówki każdej wiadomości.

**Limit linii:** dziś 30, a jeden prawdziwy mail miał 33 linie towaru. Nowy limit to 80 linii.

## 5. Interfejs

Ekran `/zk/z-maila`, tytuł „Nowe ZK z maila”. Kształt list zależy od pomiaru na prawdziwych mailach (sekcja 7, krok 0) i nie powinien być zatwierdzany wcześniej.

### Krok A: wybór maila

- **Nagłówek:** „Nowe ZK z maila” i jedno zdanie: „Wybierz mail z zamówieniem. OnTime odczyta klienta i towary, a ZK powstanie dopiero po Twoim zatwierdzeniu.”
- **Grupa „Wyglądają na zamówienie (N)”:** nadawca ma kartę klienta w Subiekcie i w mailu są ilości albo symbole. Pod nią grupa „Pozostałe”.
- **Wiersz maila w jednej linii:**
  - nazwa klienta z Subiektu, a gdy jej nie ma, adres nadawcy;
  - temat;
  - data;
  - ikona spinacza, gdy jest załącznik;
  - jeden status: „Klient: rozpoznany”, „Nowy adres” albo „Użyty w ZK 812/M/11/2026”.
- **Kliknięcie w wiersz** otwiera krok B. Wiersz ma kursor rączki i strzałkę, więc widać, że jest klikalny.
- **Pod listą:** „Nie ma maila na liście? Wklej treść” prowadzi do dzisiejszego pola na wklejenie, które zostaje jako zapas.
- **Stany:**
  - *Bez połączenia:* „Połącz Gmail”.
  - *Ładowanie:* BrandLoader „Pobieram maile z ostatnich 14 dni…”.
  - *Pusto:* „Brak maili z ostatnich 14 dni. Wyszukaj starszy albo wklej treść.”
  - *Błąd lub wygasła zgoda:* „Połącz ponownie”.

### Krok B: odczyt i sprawdzenie

Na desktopie dwie kolumny. Na telefonie zakładki „Mail” i „ZK”.

**Lewa kolumna, „Mail”:** treść z nagłówkiem (od, temat, data) i załącznikami. Linie, z których powstała pozycja, są podświetlone. Kliknięcie pozycji po prawej przewija do jej cytatu.

**Prawa kolumna, „ZK”, od góry:**
- **Podsumowanie:**
  - przykład: „6 pozycji: 4 pewne, 2 do sprawdzenia”;
  - ta sama liczba i te same słowa co nagłówki grup;
  - przycisk „Utwórz ZK” jest nieaktywny, dopóki „do sprawdzenia” > 0, a obok stoi powód tekstem.
- **Klient:**
  - nazwa, NIP, miejscowość i powód („adres z karty klienta”);
  - „Zmień klienta” otwiera wyszukiwarkę.
- **Grupa „Do sprawdzenia (N)”, potem „Pewne (N)”.** Wiersz pozycji zawiera:
  - cytat z maila (mały, szary);
  - wybrany towar (symbol i nazwa);
  - ilość (pole) z jednostką Subiektu;
  - jeden status („Pewne”, „Do sprawdzenia”, „Brak w Subiekcie”);
  - powód za rozwinięciem („kod 15934 + kolor B1”, „kupował 3×, ostatnio 12.09”);
  - przy konflikcie kodu i nazwy dwa towary obok siebie do wyboru;
  - ostrzeżenia: jednostka, nietypowa ilość, inny wariant.
- **Do sprawdzenia:** kandydaci jako lista do kliknięcia, od najmocniejszego dowodu. Wybór nie przesuwa wiersza między grupami do czasu odświeżenia, tak jak dziś.
- **Akcje wiersza:**
  - „Zmień towar” otwiera wyszukiwarkę;
  - „Usuń z ZK” usuwa pozycję z ZK, a mail zostaje bez zmian.
- **Uwagi na ZK:** pole tekstowe, wypełnione z maila tak jak robi to biuro: numer zamówienia klienta („ZAM/2026/11/01234”, gdy klient prosi o numer na fakturze) i adres dostawy. Adres podpowiadany z uwag poprzednich ZK klienta, gdy mail mówi „na Warszawę” albo „wysyłka do Ostrowa”.
- **Stan:** przy każdej pozycji stan z Subiektu, tylko jako informacja. Całe zamówienie idzie na jedno ZK (decyzja 8).
- **Pakowanie przesyłki:** wszystkie 4 sprawdzone ZK miały na końcu pozycję KOSZTY/1. Na liście pozycji jest gotowy wiersz „Pakowanie przesyłki (KOSZTY/1)”, domyślnie zaznaczony (decyzja 7).
- **Opcja „Dodaj do ZK czekających”** (domyślnie włączona). Pod nią zdanie: „Po utworzeniu ZK pojawi się na liście ZK czekających i zapytamy, co zamawiamy u dostawców.”
- **Główny przycisk „Utwórz ZK w Subiekcie (N poz.)”:**
  - potem odczyt ZK z Subiektu;
  - wynik: „Utworzono ZK 812/M/11/2026” i różnice, jeśli są;
  - dalej „Następny mail” albo „Otwórz w ZK czekających”.

### Sprawdzenie zrozumiałości (przed oddaniem każdego kroku)

Nowa osoba, która zna sprzedaż, ale nie ten ekran, musi z samego widoku wiedzieć:
- czego dotyczy lista (maile z ostatnich 14 dni, nic nie jest wysyłane);
- co znaczy każdy status;
- co zrobi „Utwórz ZK” (zapis do Subiektu, nieodwracalny z OnTime);
- dlaczego przycisk jest nieaktywny;
- co OnTime robi sam po zapisie (dodaje do ZK czekających i pyta o zakres).

Każdy z tych punktów sprawdzić na zrzucie przy 1440 i 375 px na prawdziwych mailach, z najdłuższą nazwą klienta i najdłuższą nazwą towaru.

## 6. Dane i bezpieczeństwo

- Token Gmaila jak dziś: zaszyfrowany, jeden na osobę. Odłączenie usuwa token i unieważnia go w Google.
- Akcje serwera sprawdzają, że użytkownik czyta **swoją** skrzynkę. Kierownik nie czyta maili handlowca.
- Na start nic nie idzie do AI (decyzja 1). Maile czytają reguły w OnTime.
- **Nowe tabele:**
  - `zk_mail_links`: mail → ZK, przeciw duplikatom;
  - `zk_mail_phrase_matches`: fraza klienta → towar (D2) oraz adres → klient, z licznikiem potwierdzeń i datą.
- Repo jest publiczne, więc testy i przykłady używają wymyślonych firm i towarów.

## 7. Kolejność prac (każdy krok działa sam i ma testy)

0. ✅ **Pomiar na prawdziwych mailach** (19.11.2026, sekcja 10). Zostaje do zrobienia: rozszerzyć zbiór o maile z innych skrzynek.

   Pierwotny opis kroku: Filip loguje się na Gmail handlowca w panelu przeglądarki. Odczytuję 20–30 ostatnich maili z zamówieniami, tylko do odczytu, bez zapisu treści. Wynik:
   - formaty (lista, tabela, PDF, zdjęcie, przekazany, „to co ostatnio”);
   - pozycje na mail;
   - odsetek z symbolem;
   - ile było nowych adresów.

   Do tego zbiór testowy, w którym prawdą jest ZK, które z tego maila faktycznie powstało w Subiekcie.
1. ✅ **Połączenie Gmaila dla handlowców** (tylko odczyt), karta w ustawieniach i przycisk na ekranie (19.11.2026, lokalnie; nie sprawdzone na prawdziwej skrzynce).
2. ✅ **Lista maili** z grupami „Wyglądają na zamówienie” / „Pozostałe” i jednym statusem nadawcy („Klient w Subiekcie”, „Nowy adres”, „Przekazany”). Status „Użyty w ZK” dochodzi z krokiem 6, razem z tabelą powiązań. Kliknięcie maila wczytuje go do obecnej analizy (część kroku 5).
3. **Dopasowanie v2:** D1 (kod Mikran przez `search` + porównanie PLU/EAN), rozwinięcie wariantów (nawias, kolejne linie, „każdy kolor”), rodzeństwo w grupie, konflikt kodu i nazwy, NIP z cyrylicą, limit 80 linii. Testy na zanonimizowanych kopiach 6 zmierzonych maili (wymyślone firmy, prawdziwe nazwy towarów z katalogu), z oczekiwanym ZK jako wynikiem. **Zbudowane lokalnie 19.11:** parser linii (`order-line.ts`), tabele z HTML i tekstu (`order-table.ts`), kod z kontrolą nazwy i wariantu (`code-match.ts`), HTML z Gmaila do analizy, powód „do sprawdzenia” pod linią na ekranie. Test na żywym Subiekcie (:5080, odczyt): 9 pozycji z towarem z dokumentu: 3 pewne, 0 błędnych, właściwy towar pierwszy 9/9; 24 linie z pomiaru: 18 pewnych, każde zgodne z nazwą w mailu.
4. **PDF i obrazy** (decyzja 9): tekst z PDF przez bibliotekę, obrazy przez Gemini (zawsze „Do sprawdzenia”), przycisk „Wgraj zdjęcie zamówienia”. **Zbudowane lokalnie 20.11:** PDF czytany przy otwarciu maila (`unpdf`, kolumny po nagłówku, także wielopiętrowym; w PDF tylko wiersze tabeli), zdjęcie i skan czytane po kliknięciu „Odczytaj zdjęcie” albo z dysku, lista załączników ze statusem, „Pokaż zdjęcie” do porównania. 4 prawdziwe PO: 7 pozycji, 5 pewnych — wszystkie trafne. Wycinek przy wierszu zarzucony: położenie linii od Gemini rozjeżdżało się o linię.
5. **Ekran kroku B** (mail obok ZK) i zapis przypisań D2 po utworzeniu ZK.
6. **Po utworzeniu:** powiązanie mail → ZK, ochrona przed duplikatem, dodanie do ZK czekających.
7. **Test wsteczny** na zbiorze z kroku 0. Warunek wejścia na produkcję: każda pozycja oznaczona „Pewne” zgadza się z prawdziwym ZK. Pokrycie raportuję osobno.
8. **Produkcja.** Zgoda Filipa na zapis ZK do `:5080` (dziś zablokowany), odblokowanie przycisku na `/zk`, deploy. Migracje z kroków 5–6 idą z deployem.

## 8. Decyzje Filipa (19.11.2026)

1. **AI na mailach klientów:** na start bez AI. Wszystkie zmierzone zamówienia rozbijają reguły. AI wraca jako osobna decyzja, gdy pojawią się linie, których parser nie rozbije.
2. **Konto Google:** skrzynki są w Google Workspace firmy. Aplikacja OAuth może być „wewnętrzna”, więc zgoda na odczyt nie wymaga weryfikacji w Google. Do sprawdzenia przy kroku 1: typ aplikacji w konsoli Google Cloud.
3. **Zęby na ZK:** czasem kolor i fason są w opisie ZK, a zwykle na kartce dołączanej do wydrukowanego ZK, która idzie do kompletacji. W pierwszej wersji OnTime przenosi z maila kolor, fason i ilości zębów do uwag ZK. Wydruk kartki do kompletacji to możliwy dalszy krok, poza zakresem.
4. **Produkcja (`:5080`):** dopiero po teście wstecznym: każda pozycja „Pewne” zgadza się z prawdziwym ZK na 5 zmierzonych mailach i 15–20 kolejnych.
5. **„To samo co ostatnio”:** pozycje z ostatniego ZK klienta.
6. **Gratisy:** „5+1 gratis” zawsze jako dwie pozycje: 5 szt. w cenie i 1 szt. za 0,01 zł. OnTime proponuje podział, handlowiec potwierdza.
7. **Pakowanie:** wiersz KOSZTY/1 „pakowanie przesyłki” domyślnie zaznaczony.
8. **Braki:** wszystko na jedno ZK, bez rozbijania na ZK „braki”. Stan z Subiektu przy pozycji zostaje jako informacja.

## 9. Poza zakresem

- Odpowiadanie klientowi z OnTime (wymaga zgody na wysyłkę).
- Automatyczne tworzenie ZK bez kliknięcia.
- Maile z innych skrzynek niż własna.

## 10. Pomiar na prawdziwych mailach (19.11.2026)

**Źródło:** 6 zamówień od klientów przekazanych przez biuro obsługi klienta (5–19.11.2026), czytanych w Gmailu tylko do odczytu. Prawdę o pozycjach dały dokumenty z Subiektu: pro forma do maila A, ZK do maili B, C, D i E. Do maila F (z dzisiaj) ZK jeszcze nie ma, więc sprawdziłem tylko, czy jego linie da się znaleźć po nazwie. Nazwy klientów pominięte, bo repo jest publiczne.

| Mail | Format | Linie w mailu | Pozycje na dokumencie | Kod Mikran przy linii |
|---|---|---|---|---|
| A | tytuły ze sklepu „… \| mikran.pl”, warianty w nawiasie | 6 | 10 + pakowanie | 0 z 6 |
| B | tabela z systemu zakupowego klienta, numer zamówienia na fakturę | 33 | 40 + pakowanie, rozbite na ZK (dostępne) i ZK „braki” (3 poz.) | 33 z 33 |
| C | lista z „kod 747”, warianty w kolejnych liniach, przez handlowca do biura | 16 | 19 + pakowanie | 15 z 16 |
| D | 4 linie, 2 bez ilości, jeden kod producenta (6 cyfr) | 4 | 4 + pakowanie | 1 z 4 |
| E | same kody („969 - 10szt”, „4580: 505 - 2szt…”) | 14 | 28 + pakowanie | 11 linii, reszta to warianty |
| F | tabela nazwa · ilość · jednostka, odcienie w nazwie | 10 | ZK jeszcze nie ma | 0 z 10 |

**Wnioski:**
- **Kod Mikran rozstrzyga najwięcej.** Jest w 60 z 83 linii (72%). Wyszukiwanie po nim działa przez `search` z porównaniem PLU/EAN. Zero kolizji z symbolami na 26 pięciocyfrowych kodach (kontrola: 2 na 2 znane kolizje trafione), ale czterocyfrowe kolidują (2134).
- **Warianty to główne źródło pozycji.** 5 maili dało razem 73 linie, a dokumenty mają 101 pozycji towaru. Rozwinięcie wariantów jest więc obowiązkowe, nie dodatkiem.
- **Kod z innym wariantem niż tekst to częsty przypadek, nie wyjątek.** Na 60 linii z kodem kod wskazał dokładnie towar z dokumentu w 40 przypadkach. W 12 kod wskazał rodzeństwo, a dokument ma wariant z tekstu (inny odcień, numer, kolor, opakowanie: kod 1030 to ostrze nr 06, klient chciał nr 11; kod 111 to pudełko fioletowe, klient chciał zielone; kod 2317 to końcówki 1 szt., klient chciał opakowanie 48 szt.). W 8 kod wskazał rodzinę rozpisaną na kilka wariantów. Na 15 sprzeczności kodu z tekstem handlowiec wybrał wariant z tekstu 12 razy, a towar z kodu 3 razy („Light Body”, „Putty Normal”, „9g” zostały według kodu). Dlatego OnTime pokazuje oba towary bez domyślnego wyboru.
- **Kilka odcieni z jedną ilością** („Dentin 20g B1, D2 · 2”, „Paste Opaquer a3,b1,d2 · 3”): we wszystkich 3 przypadkach ilość równa liczbie odcieni dała po 1 szt. każdego. „Po 10 szt. z każdego koloru · 40” dało 4 kolory × 10. Gdy ilość nie zgadza się z żadną z tych reguł, pytamy.
- **Linia bez ilości** dała na dokumencie 1 szt. (2 z 2). OnTime wpisuje 1 i oznacza wiersz „w mailu bez ilości”.
- **Numer zamówienia klienta i adres dostawy idą do uwag ZK** („ZAM/… ul. …, Warszawa”), nie do numeru oryginalnego. Numer oryginalny posłużył do oznaczenia ZK z brakami („braki”).
- **Braki na osobnym ZK:** w mailu B pozycje, których nie było na stanie, poszły na drugie ZK z numerem oryginalnym „braki”. Decyzja 8: OnTime tego nie robi, całe zamówienie idzie na jedno ZK.
- **Adres dostawy z historii:** klient z maila F ma w uwagach poprzednich ZK dwa różne adresy (dwie placówki). „Zamówienie na Warszawę” da się podpowiedzieć z uwag jego wcześniejszych ZK.
- **Linie bez kodu (mail F) da się znaleźć po nazwie** przy porównaniu wymiarów i jednostek: „125mm x 125mm x 0,8mm” → Erkodur kwadrat 0,8 mm, „1L” → „1000ml”, „929/220-0,17” → jeden separator. Wyjątek: e.max CAD LT C14/BL2 ma w Subiekcie kilka serii (CEREC/inLab, PrograMill, Empress), więc rozstrzyga historia zakupów klienta albo handlowiec.
- **Handlowiec zmienia zamówienie przy wystawianiu.** Ilość frezu 6 → 4 (stan), dopisane pakowanie, gratis 5+1 jako osobna pozycja, kalendarz-gratis. Ekran musi pozwalać na te zmiany przed zapisem i nie traktować ich jako błędu dopasowania.
- **Część próśb o braki dzieje się w odpowiedzi** („nie będzie frezu nr 23”, „wykreślić 805”). ZK bywa wystawione przed tą wymianą. Poza zakresem pierwszej wersji.
- **Test wsteczny (krok 7)** może użyć tych maili od razu: dla A–E dokument z Subiektu jest gotową odpowiedzią (101 pozycji towaru).

## 11. Pomiar II: 30 zamówień przekazanych przez biuro obsługi (19.11.2026)

**Źródło:** wszystkie wiadomości przekazane przez biuro obsługi klienta w ostatnim tygodniu: 32 wiadomości, 30 unikalnych (2 zdjęcia przyszły podwójnie). Każde zamówienie porównane z dokumentem z Subiektu (ZK/FS klienta z 7 dni po mailu, dla zamówień z numerem PO — dokument z tym numerem). Skrypt testu wstecznego czytał Subiekt tylko do odczytu; treści maili leżały wyłącznie lokalnie i zostały usunięte po pomiarze. Nazwy klientów pominięte.

| Kanał / format | Maile | Co z tego wynika |
|---|---|---|
| Tekst lub lista w treści | 7 | Obecny parser czyta część linii (szczegóły niżej) |
| Tabela HTML w treści (nazwa · kod · ilość, czasem kolumna „dostawca”) | 4 | W tekście każda komórka ląduje w osobnej linii — trzeba czytać część HTML, nie tekst |
| PDF z systemu zakupowego klienta (PO), treść maila bez pozycji | 4 | Jedna sieć klinik; „numer katalogowy” = kod Mikran (7 z 7 linii) |
| Obrazki w treści (zrzut koszyka z mikran.pl, zrzut strony produktu, zdjęcie produktu) | 1 | Kody widać tylko na obrazku |
| Zdjęcia odręcznych zamówień z WhatsApp, przekazane mailem | 10 | Klient zagraniczny, po angielsku, numery REF producenta, ucięte brzegi |
| Zapytanie ofertowe / prośba o wycenę | 4 | Nie zamówienie: negocjacja, zamienniki, pro forma w odpowiedzi |

**Wyniki na zamówieniach tekstowych, tabelach i PDF (10 maili, 76 linii, 28 dokumentów):**

- **Kod przy linii:** 52 z 76 (68%). Kod wskazał dokładnie towar z dokumentu w 38 przypadkach, rodzinę lub inny wariant w 8, a w 6 nie dał się użyć wprost (3 kody sklepu z numerem opcji, 3 kody wskazujące inny towar).
- **Kod oznacza różne rzeczy u różnych klientów.** Najczęściej kod Mikran (PLU). U jednego klienta 6897/6898 to symbole Subiektu (VOCO A1/A2), a kod Mikran o tym numerze to chusteczki. Kod sklepu z opcją („16011-3” = żywica szara, „676-2” = kamień biały nr 2) nie istnieje w Subiekcie jako całość. Numery REF producenta (6 cyfr Ivoclar, 5xx-xxx-xx Dentaurum, DWS505 Kemdent) bywają symbolem w Subiekcie.
- **Kod niezgodny z nazwą: 4 z 52 (8%).** Wszystkie cztery wykryła prosta kontrola wspólnego słowa w nazwie. W jednym przypadku błędny kod trafił na prawdziwe ZK: przy „Worki do odkurzacza Renfert” (kod 16012) na dokumencie jest dodatkowa żywica ×1 obok worków.
- **Obecny parser:** wykrył 45 z 76 linii (59%), a ilość odczytał dobrze w 13 przypadkach. Główne błędy: kod brany za ilość („275 SZT.” → 275, „200SZT.” → 200), komórki tabeli w osobnych liniach, krótkie symbole („W20”) nieuznane za symbol, „zestaw 3 opakowań” → 3.
- **Wątki:** w jednym mailu zacytowane jest zamówienie z poprzedniego miesiąca z innymi ilościami. Brać trzeba **najnowszą** wiadomość klienta, nie najgłębszą (dziś `parse.ts` bierze najgłębszą przekazaną).
- **Numer zamówienia klienta:** sieć klinik ma go w „nr oryg.” ZK (PO…), inny klient w uwagach. Zapis zależy od klienta — OnTime podpowiada miejsce z poprzednich ZK tego klienta.
- **Dane do faktury inne niż adres wysyłki** (1 mail: płatnik z innym NIP-em niż pracownia). Klient = płatnik z NIP-u, adres wysyłki do uwag.
- **Adres nadawcy nie z karty:** 2 z 10 klientów pisało z adresu, którego nie ma na żadnej karcie (karta klienta znaleziona tylko ręcznie). Bez przypisania adres → klient z poprzedniego ZK (D2) handlowiec wybiera klienta za każdym razem.
- **Handlowiec zmienia zamówienie:** inny kolor niż w PO (łopatki: 4 szare → 4 różne kolory), inny rozmiar (98x16 → 98x18), przeliczenie opakowań na sztuki (2 op. po 20 → 40 szt.), dopisane gratisy (kubek), dwie pozycje kosztów (pakowanie i dostawa), łączenie kilku zamówień eksportowych w jedno ZK. Dokument z Subiektu nie jest więc „prawdą o mailu” — test wsteczny musi mieć kategorię „zmienione przez handlowca” oprócz „błąd dopasowania”.
- **Synonimy nazw:** „rozcieńczalnik” = „Rozpuszczalnik”, „Frez Motyl Pro W20” = „Motyl Wiertło … W20”.

**Zdjęcia (10 unikalnych):** jeden klient zagraniczny (dwie placówki), wszystkie ZK na jednej karcie, 3–14 dni po zdjęciu, razem z pozycjami z innych zamówień. Kod REF ze zdjęcia trafiał w symbol Subiektu, gdy był czytelny. Ręczny odczyt w tym pomiarze pomylił się w 2 ilościach na jednym zdjęciu (15 zamiast 9, 2 zamiast 12) — odczyt zdjęcia nigdy nie może dać „Pewne”.

### Zmiany w planie wynikające z pomiaru II

1. **Kod → kandydaci z czterech źródeł:** PLU/EAN, symbol Subiektu, kod sklepu z opcją (podstawa przed „-N” + wariant), REF producenta jako symbol. Wynik tylko wtedy „Pewne”, gdy towar ma wspólne znaczące słowo z linią maila. Inaczej „Do sprawdzenia” z oboma kandydatami.
2. **Parser od nowa, warstwami:** tabela HTML (komórki), tabela tekstowa o stałej szerokości, lista „nazwa – ilość / xN / N szt”, a dopiero na końcu luźny tekst. Kod przy „SZT.” nie jest ilością; krótkie symbole (W20, M) sprawdzane w Subiekcie.
3. **Najnowsza wiadomość klienta w wątku**, a nie najgłębsza. Wątek „zapytanie ofertowe / prośba o wycenę” oznaczony na liście jako „Zapytanie” i nieproponowany jako zamówienie.
4. **PDF z zamówieniem klienta** (4 z 30): odczyt tekstu z PDF. W projekcie jest tylko `pdf-lib` (bez wyciągania tekstu), odprawy czytają PDF przez Gemini → decyzja 9.
5. **Obrazy i zdjęcia** (11 z 30, w tym 10 przez WhatsApp): bez AI ich nie przeczytamy → decyzja 9. Zdjęcia z WhatsApp nie trafią do skrzynki handlowca jako mail klienta, więc potrzebne jest też „Wgraj zdjęcie zamówienia” na tym samym ekranie.
6. **Synonimy i historia:** słownik zamienników nazw z potwierdzonych przypisań (D2) i historia klienta (D3) dla linii bez wariantu (EVE Acryl, Eveflex do metalu — 2 linie rozstrzygnięte tylko przez dotychczasowe zakupy).
7. **Test wsteczny jako narzędzie w repo** (`scripts/zk-mail-backtest.ts`): wejście w pliku lokalnym (gitignore), wynik z kategoriami „ten sam towar / wariant / zmienione przez handlowca / błąd”.

### Decyzja 9 (Filip, 19.11.2026)

Pomiar II zmienił obraz z decyzji 1: 15 z 30 zamówień ma pozycje tylko w PDF albo na obrazku.

- **PDF:** tekst wyciąga biblioteka (np. `unpdf`), bez AI. Tabela PO z kolumnami (nazwa, numer katalogowy, ilość, j.m.) idzie przez ten sam parser warstwowy co tabele z maila.
- **Obrazy** (zrzuty koszyka, strony produktu, zdjęcia odręcznych zamówień): Gemini z odpowiedzią wg schematu, jak w odprawach. Każda pozycja z obrazka jest zawsze „Do sprawdzenia”, z miniaturą wycinka obrazu obok wiersza.
- **Zdjęcia spoza Gmaila:** na ekranie dochodzi „Wgraj zdjęcie zamówienia” (ten sam odczyt co dla obrazka w mailu).
- Decyzja 1 zostaje dla tekstu: treść maila nie idzie do AI.

## 12. Czy podejście wystarczy na wszystkie maile handlowców (20.11.2026)

**Wniosek:** kierunek jest dobry (handlowiec zatwierdza każde ZK, „Pewne” nigdy nie wskazuje złego towaru), ale na pełną różnorodność maili nie jesteśmy gotowi. Przed dalszym budowaniem ekranu mierzymy na dużej próbie.

**Skala:** w Subiekcie powstaje co najmniej 200 ZK dziennie (API zwraca najwyżej 200 na stronę i tyle było każdego dnia 12–18.11), wystawia je 10–14 osób po 20–40 ZK. Pomiar II to 30 zamówień z tygodnia od jednej osoby, ok. 3% ZK z tygodnia.

**Ryzyka:**

1. **Przeuczenie.** Reguły parsera i dopasowania stroiłem na tych samych mailach, na których je sprawdzam (kilkanaście reguł w dwa dni). Na nowych mailach wynik będzie gorszy i dziś nie wiemy o ile.
2. **Nieobsłużone rodzaje maili:** zmiana zamówienia („zamiast X proszę Y”, „dorzućcie…”), „to samo co ostatnio”, odpowiedź w długim wątku, zapytanie o cenę lub dostępność (4 z 30 w pomiarze II), reklamacja, Excel, kilka załączników naraz.
3. **Koszt klikania.** Każde „Do sprawdzenia” to decyzja w wierszu, zdjęcia są w 100% „Do sprawdzenia”. Doświadczony handlowiec wpisuje symbole w Subiekcie z pamięci — narzędzie musi być od tego szybsze. Czasu dzisiejszego wpisywania nie zmierzyliśmy.
4. **Brak uczenia.** Wybór handlowca nie zostaje: ta sama linia u tego samego klienta jutro znów jest „Do sprawdzenia”.

**Kolejność (decyzja Filipa 20.11: najpierw test wsteczny; AI tam, gdzie pomiar pokaże, że ma sens):**

1. **Test wsteczny w repo** (`scripts/zk-mail-backtest.ts`): korpus prawdziwych maili w folderze lokalnym poza repo (`~/ontime-zk-korpus`, decyzja Filipa), prawda z Subiektu (ZK/FS klienta z dni po mailu, dokument z numerem PO, gdy jest). Korpus dzielony na część do strojenia i kontrolną — reguł nie stroimy na kontrolnej. Wynik per pozycja: „Pewne” trafne / „Pewne” błędne / właściwy towar pierwszy / w pierwszej piątce / brak; per rodzaj maila i źródło (treść, tabela, PDF, zdjęcie).
2. **Pilot w cieniu:** po wdrożeniu kroków 1–4 (za kłódką) u 2–3 handlowców OnTime w tle analizuje maile z ich skrzynki (tylko odczyt) i po fakcie porównuje z ZK, które zrobili ręcznie. Zero pracy dla nich; ten sam skrypt testu wstecznego z korpusem z ich skrzynek.
3. **Próg wejścia i miary:** 0 błędnych „Pewne”; odsetek pozycji bez żadnego ruchu; kliknięcia na zamówienie; czas względem wpisania do Subiekta. Rodzaj maila, w którym narzędzie nie oszczędza czasu, dostaje komunikat „ten mail szybciej wpiszesz ręcznie”.
4. **Uczenie przed kolejnymi regułami:** historia klienta (towary, które już kupował, na górę; kod zgodny z historią może dać „Pewne”) i zapamiętane przypisania „tekst klienta → towar” po utworzeniu ZK (D2).
5. **Ekran z mniejszą liczbą decyzji:** „Pewne” zwinięte; w niepewnej pozycji najlepszy kandydat wpisany od razu tylko tam, gdzie pomiar pokaże wysoką trafność pierwszej propozycji; rozpoznanie rodzaju maila przed pozycjami (zamówienie / zapytanie / zmiana / „to samo co ostatnio” → „Skopiuj ostatnie ZK klienta” / reklamacja).
6. **AI do rozbijania tekstu na linie** (nie do wyboru towaru, każda linia dosłownie w mailu) — włączamy, jeśli test wsteczny pokaże linie, których reguły nie rozbijają, w liczbie, która ma znaczenie.

Kroki 5–6 z sekcji 7 (ekran „mail obok ZK”, powiązania mail → ZK) czekają na wyniki testu wstecznego i pilota.

### Test wsteczny — jak go uruchomić (zbudowane 20.11.2026)

- **Korpus** (folder poza repo, decyzja Filipa: `~/ontime-zk-korpus`):
  - `eml/*.eml` — pojedyncze maile: w Gmailu otwórz mail → ⋮ → „Pobierz wiadomość”;
  - `mbox/*.mbox` — wiele maili naraz: oznacz je w Gmailu etykietą (np. „zk-korpus”), Google Takeout → Poczta → tylko ta etykieta;
  - skrzynki handlowców po wdrożeniu: `npx tsx --env-file=.env.local scripts/zk-mail-corpus-gmail.ts --uzytkownik <e-mail>` (na serwerze, gdzie baza ma połączenia Gmaila; tylko odczyt).
- **Pomiar:** `npx tsx --env-file=.env.local scripts/zk-mail-backtest.ts` (`--zdjecia` = także zdjęcia przez Gemini, płatne). Raport `raporty/<data>.md` i `.json` w folderze korpusu.
- **Poprawki prawdy:** `etykiety.json` w folderze korpusu — `{"<id maila>": {"pomin": "zapytanie ofertowe"}}`, `{"khId": 123}` gdy klienta nie da się rozpoznać, `{"dokumenty": ["ZK 12/M/11/2026"]}` gdy automat wybrał zły dokument.
- **Zasada:** reguły stroimy wyłącznie na mailach z części „strojenie”; część „kontrola” (co trzeci mail, stały podział) pokazuje, jak narzędzie zadziała na nowych mailach.

### Pomiar III — pierwszy test wsteczny (20.11.2026)

**Korpus:** 33 wiadomości przekazane przez biuro obsługi (eksport Takeout, `~/ontime-zk-korpus`). Pominięte z powodem (`etykiety.json`): 3 zapytania ofertowe / prośby o wycenę, 3 duplikaty, 1 klient bez karty (adres prywatny), 2 zdjęcia z 18–19.11 bez realizacji w danych. Klienta trzeba było wskazać ręcznie w 18 mailach.

**Wynik po poprawkach z tego pomiaru** (bez zdjęć; prawda = ZK klienta z okna, „Pewne” błędne = towaru nie ma w żadnym ZK klienta z tych dni):

| Zakres | Pozycje | „Pewne” trafne | „Pewne” błędne | Właściwy pierwszy | W pierwszej piątce | Kliknięć na pozycję |
|---|---|---|---|---|---|---|
| strojenie | 72 | 19 | 0 | 86% | 90% | 1,0 |
| kontrola | 127 | 48 | 0 | 71% | 76% | 1,3 |
| treść maila | 183 | 53 | 0 | 75% | 79% | 1,2 |
| PDF | 16 | 14 | 0 | 94% | 100% | 0,4 |

Pokrycie pozycji ZK: 46% → 75% po poprawkach. **Zdjęcia:** 3 z 9 przeczytane (dalej limit Google AI — 429 „exceeded your current quota”): 36 pozycji, właściwy pierwszy 58%, w piątce 75%, żadna nie „Pewne”. Reszta po odnowieniu limitu (odczyty zapisują się w `cache/zdjecia`, kolejne pomiary bez wywołań AI).

**Co pomiar znalazł i co poprawiono:**

1. **Cytat ze starszym zamówieniem w HTML z Outlooka** (nadawca jako link w nagłówku „Od:”) nie był rozpoznany — do analizy weszło zamówienie z sierpnia, 13 pozycji dostałoby „Pewne” (towary z ZK z 27.08, nie z października). Poprawione: granica cytatu szukana w tekście bez znaczników. *Znalezione na mailu z części kontrolnej* — to ogólny błąd struktury, nie reguła pod ten mail, ale część kontrolna nie jest już całkiem ślepa.
2. **Przekazana nasza odpowiedź** („jasne, dziś wyjedzie”) — zamówienie klienta było 4 cytaty niżej, parser brał zdanie z naszej odpowiedzi. Poprawione: w wątku odpowiedzi czytamy najnowszą wiadomość od klienta z pozycją z ilością („proszę wykreślić te 805” to zmiana, nie zamówienie).
3. **Pogrubienie z Gmaila w tekście** („\*969\* - 10szt”) psuło rozpoznanie kodu. Poprawione.
4. **NIP Mikranu ze stopki naszej odpowiedzi** brany jako NIP klienta (podpowiadał kartę Mikran). Poprawione.
5. **Krótkie kody w nazwie** („Frez Motyl Pro W20”, w Subiekcie „Motyl Wiertło … W20”) — szukanie „kod + słowo z nazwy”. Poprawione (7 pozycji).
6. **Numer zamówienia w osobnej linii** („ZAM/2026/10/01771”) brany jako towar. Poprawione.

**Najważniejsze otwarte przyczyny (część strojenie):**

- **Rozpoznanie klienta** — 18 z 33 maili wymagało ręcznego wskazania: przekazane wątki bez nagłówka klienta (zdjęcia z WhatsApp, odpowiedzi biura), ten sam NIP na kilku kartach (sieci), domena bez karty. To osobna praca, ważniejsza niż kolejne reguły pozycji: historia „adres / domena → karta” z utworzonych ZK (D2) i wybór karty sieci po adresie dostawy.
- **Zawinięte linie w mailu tekstowym** („Vertex Orthoplast płyny koloryzujace 250ml 904 340” rozbite na 3 linie).
- **Warianty z przecinkiem w symbolu** („20/0,3 BF+”) — właściwy w piątce, nie pierwszy.
- **Zmiana zamówienia w wątku** („wykreślić 805”) — dziś ignorowana; rodzaj maila „zmiana” do obsłużenia osobno.
- **Zdjęcia:** numery katalogowe po „No:” / „REF” i odczyt wariantów (A3,5 / C4) — do pomiaru po odnowieniu limitu AI; prawda dla zdjęć ma szum (zamówienia z kilku zdjęć łączone w jedno ZK po 2–3 tygodniach).

**Część kontrolna** (127 pozycji, 28 poza propozycjami) nie była przeglądana pozycja po pozycji — zostaje miarą, jak narzędzie zachowa się na nowych mailach.

### Rozpoznanie klienta (20.11.2026, po Pomiarze III)

Test wsteczny liczy teraz też klienta: „pewny trafny / **pewny błędny** (musi być 0 — ZK na złego klienta) / właściwy pierwszy w podpowiedziach / dalej / brak”, względem karty z etykiety albo potwierdzonej towarami w ZK.

| 23 maile z ustaloną kartą | Przed | Po |
|---|---|---|
| Pewny trafny | 10 | 10 |
| Pewny błędny | 0 | 0 |
| Właściwy pierwszy w podpowiedziach | 3 | 12 |
| Dalej w podpowiedziach | 1 | 0 |
| Brak | 9 | 1 (zdjęcie bez słowa tekstu) |

**Reguły (match.ts, `matchZkClient`):**

1. Kilka kart z tym samym adresem albo NIP-em: pierwsza karta z najświeższym dokumentem sprzedaży (FS/ZK z ostatniego roku), karty „nie pisz tu” na końcu. „Pewne” tylko wtedy, gdy dokumenty z ostatniego roku ma dokładnie jedna nieoznaczona karta.
2. Domena bez karty („zebodentlab.pl” przy karcie „ZĘBODENT”): podpowiedzi po nazwie z domeny, coraz krótszej — nigdy „Pewne”.
3. Brak adresu klienta (zdjęcia z komunikatora przekazane przez biuro): podpowiedzi po nazwie z treści nad podpisem („order to Fjordent”, „Laboratorium Wymyślone Sp. z o.o.”), kraj po angielsku tłumaczony na polski jak na kartach („GREECE” → „Grecja”) — nigdy „Pewne”.
4. Na ekranie przy każdej karcie: skrót z kartoteki (gdy inny niż pełna nazwa) i „ostatni dokument DD.MM.RRRR” albo „bez dokumentów od roku”; pierwsza podpowiedź ma wyróżniony przycisk „Wybierz”. Zdanie nad listą mówi, skąd podpowiedź („Adresu nie ma na żadnej karcie — podpowiedzi z tej samej domeny …”).

Reguła 3 (kraj) dotyczy też zdjęć z części kontrolnej — to ten sam klient eksportowy, więc wynik kontroli dla klienta nie jest niezależny. Następny krok uczenia: zapamiętywanie „adres / domena → karta” z utworzonych ZK (D2), wtedy drugi mail od tego samego adresu jest „Pewny”.

### Zawinięte linie (20.11.2026)

**Przyczyna:** wersja tekstowa maila z Gmaila jest łamana co ok. 76 znaków, a przy zamówieniu z listy linków do sklepu („nazwa (link) wariant kod”, każda pozycja w osobnym bloku HTML) linie zlewały pozycje: „… 548 x5 Vertex” / „Orthoplast płyny …”. **Poprawka:** gdy mail ma HTML bez tabeli zamówienia, treść czytamy z HTML blok po bloku (`htmlToBlockText`); wklejony tekst bez zmian. Link do produktu w sklepie (`mikran.pl/pl/id13592/…`) daje kod Mikran tylko wtedy, gdy w linii nie ma innego numeru — link bywa rodziną produktu, a klient dopisuje kod wariantu (pierwsza wersja reguły dała 1 „Pewne” błędne: link MO 0 przy „MO1 113592”; znalezione w części kontrolnej i poprawione).

| Miara | Przed | Po |
|---|---|---|
| „Pewne” błędne | 0 | 0 |
| Pokrycie pozycji ZK | 75% | 81% |
| Właściwy pierwszy — strojenie / kontrola | 86% / 71% | 85% / 78% |
| W pierwszej piątce — razem | 81% | 85% |
| „Pewne” trafne | 67 | 81 |
| Kliknięć na pozycję | 1,2 | 1,0 |

### Warianty z przecinkiem i plusem (20.11.2026)

**Przyczyna:** podział linii na słowa rozcinał przecinek dziesiętny („20/0,3” → „20/0” i „3”), więc wymiar ściernicy nie odróżniał 20/0,2 od 20/0,3; wariant z plusem („BF+”) nie był brany pod uwagę, choć w Subiekcie „20/0,2+BF” i „20/0,2BF” to osobne towary; końcowe sortowanie po wspólnych słowach nadpisywało kolejność z kodów („22/0,3 BF biała” przed „20/0,3 BF”). **Poprawki:** przecinek dziesiętny zostaje w słowie; „BF+”/„+BF”/„HD+” to krótki kod wariantu; zgodność krótkich kodów (wymiar, plus, „W20”) waży więcej niż zwykłe słowa także w końcowej kolejności. Testy z mutacjami (każda reguła wyłączona → test pada).

| Miara | Przed | Po |
|---|---|---|
| „Pewne” błędne | 0 | 0 |
| Właściwy pierwszy — strojenie / kontrola / razem | 85% / 78% / 80% | 87% / 78% / 82% |
| W pierwszej piątce — razem | 85% | 86% |

## 13. Tryb cienia: OnTime uczy się na ZK handlowców (plan, 20.11.2026)

**Cel:** handlowiec z długim stażem korzysta z narzędzia, bo jest szybsze od ręcznego wpisania do Subiekta, nie myli się w tym, co oznacza jako „Pewne”, i trafia w klienta. Do tego potrzebne są dane z jego skrzynki i jego ZK, nie 33 przekazane maile. Dlatego przed wejściem na produkcję OnTime przez kilka tygodni pracuje „w cieniu”: sam analizuje maile handlowców, porównuje wynik z ZK, które handlowiec wystawił ręcznie, i uczy się na różnicach. Handlowiec niczego nie robi i niczego nie widzi.

**Fakty, na których to stoi (sprawdzone 20.11):** ZK w Subiekcie ma `dok_Wystawil` i `dok_PersonelId` (kto wystawił) — da się porównać mail handlowca z jego ZK. ZK ma tylko datę, bez godziny — czasu ręcznej pracy nie zmierzymy z Subiekta, mierzymy go w pilocie. Zadanie `zd-eta-sync` działa 08:00–18:00 co 2 h — cykl cienia dopinamy do niego z kontrolą „czy już pora” (zasada: nowe zadania okresowe jadą na istniejących).

### Pętla (co 2 h, w dzień)

1. **Analiza nowych maili.** Dla każdego handlowca z połączonym Gmailem: maile z grupy „Wyglądają na zamówienie” z ostatnich 2 dni, jeszcze nieanalizowane. Ten sam kod co ekran (`parseMailWithDocuments` + `matchZkMail`, PDF lokalnie; zdjęcia tylko przy płatnym limicie AI). Zapis w `zk_mail_shadow`: id wiadomości, handlowiec, data, przewidziany klient z podpowiedziami, pozycje z kandydatami, wersja kodu. **Bez treści maila** — tylko wyciągnięte linie (tekst linii, kody, ilości) i adres nadawcy; usuwane po 90 dniach.
2. **Parowanie z ZK.** Do 14 dni po mailu: ZK wystawione przez tego samego handlowca (`dok_PersonelId` ↔ jego konto w OnTime) na kartę klienta z maila — po numerze zamówienia klienta, inaczej najwcześniejsze ZK po mailu (te same reguły co test wsteczny, żeby wyniki były porównywalne). Zamówienia ze sklepu internetowego i od innych osób pomijamy.
3. **Porównanie.** Każda pozycja i klient oceniane jak w teście wstecznym („Pewne” trafne / błędne / właściwy pierwszy / w piątce / poza, ilość, kliknięcia). Wynik w kolumnie `result` wiersza `zk_mail_shadow` (osobna tabela pozycji okazała się zbędna).
4. **Uczenie — tylko z pewnych par** (ten sam handlowiec, ta sama karta, co najmniej jedna pozycja zgodna kodem lub nazwą):
   - **Adres i domena → karta klienta.** Po 2 potwierdzeniach (ZK na tę kartę po mailu z tego adresu) adres daje „Pewne” z powodem „ZK z tego adresu: 3, zawsze na tę kartę”. Jedno ZK na inną kartę po mailu z tego adresu → z powrotem tylko podpowiedź.
   - **Tekst klienta → towar, osobno dla każdego klienta.** Linia maila, która jednoznacznie odpowiada pozycji ZK (jedna kandydatka z tą samą ilością albo zgodną nazwą), zapisuje skojarzenie z licznikiem potwierdzeń i sprzeczności. Skojarzenie stawia towar na pierwszym miejscu od razu, a „Pewne” daje dopiero po 2 potwierdzeniach i przy zerze sprzeczności.
   - **Słownik ogólny.** Skojarzenia potwierdzone u co najmniej 2 klientów stają się synonimami dla wszystkich (np. inna nazwa tego samego towaru).
   - **Historia zakupów klienta** (z Subiektu, bez uczenia): towary z ZK klienta z ostatnich 12 miesięcy na górę listy; przy rodzinie bez podanego koloru — wariant, który klient zwykle bierze.
   - **Z czego się nie uczymy:** pary niepewne, pozycje, w których handlowiec zmienił i towar, i ilość (to decyzja handlowca, nie błąd odczytu), maile z kilkoma ZK bez numeru zamówienia, zdjęcia (odczyt AI).
5. **Raport.** Ekran w panelu admina, liczby tydzień po tygodniu i dla każdego handlowca: „Pewne” błędne, „Pewne” trafne, właściwy pierwszy, poza propozycjami, kliknięcia na zamówienie, rozpoznanie klienta; najczęstsze przyczyny; lista „Pewne” błędnych do obejrzenia. Każde „Pewne” błędne od razu wyłącza źródło tej pewności (np. skojarzenie) i wysyła powiadomienie do Filipa.

### Bezpieczeństwo uczenia

- Nauczone skojarzenie nigdy nie daje „Pewne” z jednej obserwacji ani mimo sprzeczności.
- Każdy wynik ma wersję kodu — po każdej zmianie parsera widać przed/po na tych samych mailach; dodatkowo test wsteczny na korpusie lokalnym przed każdym wdrożeniem.
- Część kontrolna = każdy nowy tydzień cienia: reguły stroimy na poprzednich tygodniach, ocena na następnym.
- Tylko odczyt Gmaila; połączenie skrzynki to decyzja handlowca (karta w ustawieniach mówi, co OnTime robi z pocztą); w bazie bez treści maili; dostęp do raportu tylko admin.

### Szybkość — warunek, żeby doświadczony handlowiec chciał

- **Wynik gotowy przed otwarciem.** Cień i tak analizuje maile, więc po kliknięciu maila na liście analiza jest już zrobiona — zero czekania.
- **Zatwierdzanie zamiast wybierania.** „Pewne” zwinięte; najlepszy kandydat wpisany od razu tam, gdzie cień pokaże trafność pierwszej propozycji powyżej progu; klawiatura (Enter = zatwierdź, strzałki = następna pozycja); „Utwórz ZK” jednym kliknięciem.
- **Pomiar.** Punkt odniesienia: 10 typowych zamówień przepisanych ręcznie do Subiektu ze stoperem u 2 handlowców. W pilocie OnTime mierzy czas od otwarcia maila do „Utwórz ZK” i liczbę kliknięć. Rodzaj maila, w którym narzędzie jest wolniejsze, dostaje komunikat „ten mail szybciej wpiszesz ręcznie”.

### Próg wejścia na produkcję (ostatnie 4 tygodnie cienia, każdy pilotowy handlowiec osobno)

| Miara | Dziś (korpus 33 maili) | Próg |
|---|---|---|
| „Pewne” błędne — pozycje i klient | 0 | 0 |
| „Pewne” trafne (bez żadnego ruchu) | 40% pozycji | ≥ 60% |
| Właściwy towar pierwszy | 82% | ≥ 90% |
| Kliknięcia na pozycję | 1,0 | ≤ 0,5 |
| Klient: pewny trafny / pierwszy w podpowiedziach | 48% / 48% | ≥ 80% / reszta |
| Czas na zamówienie (pilot) | — | mediana krótsza niż ręcznie |

### Kolejność

1. **Wdrożenie kroków 1–4 za kłódką** (połączenie Gmaila do odczytu, analiza, PDF, zdjęcia) + poprawka Gemini, osobnym PR.
2. **Tabele cienia i cykl przy `zd-eta-sync`** (migracja 217: `zk_mail_shadow`, `zk_mail_client_links`, `zk_mail_line_aliases`), parowanie po `dok_PersonelId`.
3. **Ekran raportu w panelu admina** i powiadomienie przy „Pewne” błędnym.
4. **2–3 handlowców łączy Gmail** (ich zgoda; aplikacja Google w trybie „wewnętrzna”).
5. **2–4 tygodnie cienia:** cotygodniowy przegląd przyczyn i poprawki; uczenie działa samo.
6. **Pilot z ekranem** u tych handlowców, gdy próg jest spełniony; zapis ZK do `:5080` dopiero za zgodą Filipa (decyzja 4).

**Skala:** 2–3 handlowców wystawia 60–120 ZK dziennie; nawet jeśli z maila jest tylko część, po 2–4 tygodniach cień ma kilkaset zamówień — kilkanaście razy więcej niż dzisiejszy korpus.

**Czego to nie załatwi:** zdjęcia zostają „Do sprawdzenia” (odczyt AI bywa błędny); zmiany zamówienia w wątku i zamówienia łączone w jedno ZK wymagają osobnej obsługi; stuprocentowego automatu nie będzie — celem jest, żeby handlowiec głównie zatwierdzał.

### Stan wdrożenia trybu cienia (20.11.2026, krok 2 z kolejności)

Zrobione w kodzie, niewłączone:

- **Tabele** — migracja `217_zk_mail_shadow.sql`. Wiersz cienia trzyma nadawcę, temat, numery zamówień z treści, wyciągnięte pozycje z kandydatami i wersję analizy (`analyzeVersion` w `analyze.ts`). Treści maila nie trzyma. Po 90 dniach wiersz jest usuwany.
- **Cykl** (`shadow-cycle.ts`, na żywo `shadow-live.ts`) jedzie na `zd-eta-sync`, gdy po terminach ZD zostaje co najmniej 60 s; kończy 40 s przed limitem funkcji. Wynik trafia do szczegółów przebiegu `zd_eta_sync` (`zkMailShadow`). Nowego zadania w monitoringu cronów nie ma, więc nie ma też alarmu „brak przebiegu”.
- **Włączenie** — tylko skrzynki Gmail z `ZK_MAIL_SHADOW_GMAILS` (po przecinku). Bez tej zmiennej cykl niczego nie czyta. Takiej osobie karta Gmaila w ustawieniach mówi, że OnTime co 2 godziny sam czyta nowe maile z zamówieniami i zapisuje nadawcę, temat i pozycje na 90 dni. Pozostali widzą dotychczasowy opis.
- **Parowanie** — `dok_PersonelId` w ZK to `uz_Id` użytkownika Subiekta (sprawdzone na 8 ZK z 17–20.11). Konto OnTime → `uz_Id` daje `resolveSubiektIssuerId`, jak przy wystawianiu ZD. Brane są ZK tego handlowca na karty z analizy, od dnia przed mailem do 14 dni po.
- **Nauka** — tylko z jednego zamówienia (numer zamówienia albo jedno ZK w oknie), z ZK (nie z FS), przy co najmniej jednej zgodnej pozycji. Nauka działa na ekranie i w cieniu przez te same zależności (`zkLiveMatchDeps`). Klucz linii to kod klienta albo symbol (z wariantem), a bez nich nazwa lub rdzenie słów.
- **Symulacja na korpusie** (`scripts/zk-mail-backtest.ts --nauka`, maile w kolejności dat): wynik taki sam jak bez nauki. W 15 ocenionych mailach prawie nic się nie powtarza: nauka znalazła się dla 5 z 16 zapytań o klienta i 2 z 203 o pozycję. Kontrola pozytywna (`--nauka --powtorz`, te same maile drugi raz): właściwy towar pierwszy 82% → 84%, klient pewny trafny 11 → 13, „Pewne” błędne 0. „Pewne” trafne pozycji się nie zmienia, bo jedno potwierdzenie nie daje pewności. O tym, ile nauka da na prawdziwym strumieniu zamówień, powie dopiero cień u handlowców.

**Raport (krok 3, 20.11.2026):** `/admin/zk-z-maila` (menu admina → Katalog i poczta → „ZK z maila: nauka”). Na górze zdanie stanu: cień wyłączony, „Pewne” błędne do obejrzenia, zbiera dane z ostatnim przebiegiem albo próg spełniony. Pod nim tabela handlowców z progami z ostatnich 4 tygodni (stan „Gotowy” od 40 zamówień, przy każdym spełnionym progu), lista „Pewne” błędnych z pozycją i wyborem OnTime, tydzień po tygodniu, najczęstsze przyczyny ręcznej poprawki i liczby nauki. Każde „Pewne” błędne daje sprzeczność skojarzeniu albo karcie z nauki (jeśli to one dały pewność) i wysyła do PostHoga zdarzenie `zk_mail_shadow_sure_wrong` (liczby, bez treści maila). Powiadomienie dla Filipa to alert na to zdarzenie, ustawiany raz w PostHogu.

Do zrobienia: alert w PostHogu na `zk_mail_shadow_sure_wrong`, zgoda i połączenie skrzynek pilotażowych (krok 4).

### Przegląd cienia przed produkcją (20.11.2026)

Prześledzona cała droga danych: cron na serwerze, Gmail, Subiekt, baza, nauka, ekran. Poprawione:

1. **Wyszukiwarka na Subiekcie live.** Cień szukał towarów i klientów na hoście ekranu (`SUBIEKT_API_ZK_BASE_URL`), który kod dopuszcza tylko na kopii testowej `:5082`, a ZK handlowców czytał z live `:5080`. Na produkcji cień by się nie włączył (bez hosta ZK) albo dopasowywał na nieaktualnym katalogu. Teraz wszystkie odczyty cienia idą do `SUBIEKT_API_BASE_URL` (tylko GET), jak w teście wstecznym. Ekran zostaje na hoście ZK.
2. **Filtr maili.** Twarde „wygląda na zamówienie” odkładało na zawsze 5 z 27 zamówień korpusu: 4 zdjęcia (cień i tak ich nie czyta) i 1 przekazane zamówienie z literówką w temacie. Cień pomija już tylko newslettery, a resztę odsiewa parser („bez pozycji”). Filtr listy na ekranie zna literówkę „zaówienie”.
3. **Błąd jednego maila zatrzymywał skrzynkę** przy każdym przebiegu (mail niezapisany, pętla przerwana). Teraz błąd dotyczy tylko tego maila.
4. **Okno parowania.** ZK z dnia przed mailem to poprzednie zamówienie, więc okno zaczyna się w dniu maila. Bez numeru zamówienia liczy się tylko ZK z 3 dni po mailu (wcześniej 14 dni, a nauka wymagała jednego ZK w oknie, więc u stałych klientów nie uczyła się wcale). Z numerem zamówienia cień czeka 14 dni.
5. **Jedno ZK = jedno potwierdzenie.** Duplikaty maili i odpowiedzi w wątku sparowane z tym samym ZK nie dają drugiego potwierdzenia (inaczej „Pewne” z jednego zamówienia).
6. **Klient nierozpoznany** (tu nauka adresu jest najcenniejsza) był zawsze „bez ZK”. Teraz cień bierze ZK tego handlowca z 3 dni po mailu, jeśli dokładnie jedno ma najwięcej towarów z propozycji (minimum 2 i co najmniej połowa pozycji), i z niego uczy się adresu.
7. **Pojemność.** Lista 200 najnowszych maili z 2 dni, 40 na skrzynkę w przebiegu (wcześniej 60 i 15).
8. **Ekran raportu:** karta „Pominięte maile” z powodami; handlowiec bez użytkownika w Subiekcie (adres konta nie pasuje do imienia i nazwiska) daje ostrzeżenie w zdaniu stanu z nazwiskiem.

Czego nie da się sprawdzić bez produkcji: ile czasu zostaje po `zd-eta-sync` (ekran pokaże „pominięty: brak czasu po terminach ZD”), czy konta pilotów pasują do użytkowników Subiekta (ekran pokaże), migracja 217, `ZK_MAIL_SHADOW_GMAILS`, połączenie Gmaila u pilotów.
