# Analiza wyszukiwania ofert

Dokument opisuje stan kodu w repozytorium i wyniki uruchomienia testów regresyjnych
na kontrolowanych, realistycznie nazwanych ofertach. Nie opisuje zachowania
konkretnej, bieżącej zawartości produkcyjnej bazy.

## Przepływ od pola wyszukiwania do bazy

1. **UI** — `apps/web/src/components/SearchModal.tsx`, komponent `SearchModal`,
   przechowuje frazę w stanie lokalnym. Zmiana tekstu nie odpytuje API i nie ma
   debounce: wyszukiwanie jest zatwierdzane przez Enter albo „Pokaż wyniki”.
   `submit` przekazuje `search.trim()` przez `onApply`.
2. **Stan i adres URL** — `apps/web/src/App.tsx`, komponent `App`,
   `applySearchFilters` ustawia frazę i resetuje stronę. Parametr `q` jest
   dodawany do `URLSearchParams` tylko dla niepustej frazy po `trim()`.
   Efekt synchronizuje filtry przez `history.replaceState`, a `useQuery` używa
   tych parametrów jako klucza cache i wysyła
   `GET /api/offers?...&q=...`. Nie ma filtrowania tekstowego ofert w UI;
   `deduplicateOffers` usuwa duplikaty otrzymanych wyników.
3. **Kontrakt API** — `packages/shared/src/index.ts`,
   `OfferFiltersSchema` waliduje `q`, obcina białe znaki i zamienia pustą
   frazę/same spacje na brak filtra. Schemat przyjmuje również sklep,
   kategorię, cenę, datę, sortowanie, kategorię szybką, stronę i rozmiar strony.
   `apps/api/src/app.ts`, trasa `GET /api/offers`, odrzuca błędne parametry
   kodem 400, a poprawione filtry przekazuje do funkcji `readOffers`.
   `apps/api/src/index.ts` wiąże tę funkcję z
   `listSourceOffers(database.db, filters)`.
   Pozostałe parametry kontraktu to `store` i `category` (pojedyncze lub
   wielokrotne), `maxPrice`, `minDiscount` (0–100), `activeOn`, `excludeAppOnly`,
   `sort` (`relevance`, `discount`, `price`, `pricePerUnit`, `validTo`),
   `quickCategory` (`student`, `healthy`, `dairy`, `bakery`, `meat`), `page`
   (domyślnie 1) i `pageSize` (domyślnie 24, zakres 1–100). UI wysyła
   `activeOn`, `page`, `pageSize` (domyślnie 48) i `sort` również bez frazy;
   gdy `activeOn` nie ma w zapytaniu API, `listSourceOffers` wybiera datę
   warszawską. Obecna implementacja `minDiscount` dodaje do SQL warunek
   `false`, więc użycie tego parametru zwraca pusty zbiór niezależnie od
   frazy.
4. **SQL i ranking** — `packages/shared/src/db/index.ts`,
   `listSourceOffers`, składa warunki SQL dla rodzaju oferty, sklepu,
   kategorii, ceny, daty i pozostałych filtrów. Dla wyszukiwania buduje tekst
   z nazwy, `sourceName`, marki, kategorii, warunków, nazwy asortymentu oraz
   wybranych pól `productDetails`. SQL sprowadza tekst do małych liter,
   mapuje polskie znaki i dla zwykłej frazy szuka każdego słowa jako prefiksu
   rdzenia przy granicy tokenu. Warunki dla słów w SQL są połączone przez OR;
   wyniki są następnie przekazywane do `filterAndRankOffers` z
   `packages/shared/src/search.ts`.
5. **Filtrowanie i sortowanie po SQL** — `filterAndRankOffers` punktuje pola
   oferty i wymaga, by każde słowo zapytania wystąpiło w przeszukiwanych
   polach. `classifyNonFoodOffer` klasyfikuje m.in. karmy, kosmetyki, chemię
   gospodarczą i produkty niespożywcze. Dla rozpoznanego zapytania
   spożywczego takie oferty są odrzucane (chyba że filtr kategorii jawnie
   dopuszcza non-food); jawne zapytania niespożywcze nie są odrzucane.
   Trafność ustalana jest po stronie JS przed stronicowaniem. Przy
   `sort=price` i `sort=validTo` pierwszeństwo ma odpowiednio cena lub data,
   a trafność rozstrzyga remis; pozostałe wartości sortowania w ścieżce
   wyszukiwania sortują po punktacji trafności.

`apps/web/src/App.tsx` ustawia domyślnie sortowanie trafnością, gdy wczytuje
URL z frazą. Zatem w typowej ścieżce UI ranking jest widoczny; w API sam schemat
domyślnie ustawia `sort=discount`. Niezależnie od ścieżki UI, dopuszczone
wartości `discount` i `pricePerUnit` w ścieżce wyszukiwania nie mają osobnych
reguł sortujących — trafiają do gałęzi sortowania trafnością.

## Dopasowanie, ograniczenia i indeksy

- To **nie jest wyłącznie `ILIKE '%q%'`**. Zwykłe wyszukiwanie używa
  `translate(lower(...))` oraz regexu z granicą początku tokenu, a wynik
  doprecyzowuje tokenizator i scoring w TypeScript. `LIKE` z escapowaniem jest
  używany m.in. dla zapytań zawierających `%`, `_` lub `\`; szybkie kategorie
  również mają wyszukiwanie `LIKE '%słowo%'`.
- `foldPolishText` w `packages/shared/src/search.ts` ignoruje wielkość liter
  i mapuje polskie znaki do ASCII. `stemPolishWord` usuwa końcówki z
  ograniczonej listy, to nie jest pełna lematyzacja. Dopasowanie rdzeni
  rozpoznaje wiele form liczby i przypadków, ale nie każdą odmianę.
- Są granice tokenów i scoring słów, lecz brak semantycznego rozumienia, czy
  słowo opisuje produkt, składnik, wariant czy zastosowanie. Stąd „ryż”
  znajduje również „mleko ryżowe”, a „pomidor” sos/chipsy pomidorowe.
  Klasyfikator non-food chroni m.in. przed karmą, ale nie odróżnia różnych
  rodzajów żywności.
- Jest ranking (m.in. premia za trafienie w początek nazwy, dopasowanie
  kolejnych tokenów i trafienie w nazwę źródłową), ale nie ma rozstrzygania
  intencji produktu ani dedykowanej reguły semantycznej dla zapytania.
  Różnice składników/produktów mogą więc przeważyć nad oczekiwaną trafnością.
- Nie ma mechanizmu korekty literówek. `jogrt` nie jest podobne do `jogurt`
  w regułach tokenów. Ucięte `czekolad` działa w tym przykładzie dzięki
  regule rdzenia, nie dzięki ogólnemu wyszukiwaniu rozmytemu.
- Gdy fraza zawiera znak specjalny, ścieżka TypeScript wymaga literalnego,
  nieznormalizowanego podciągu w pojedynczym polu. Z tego powodu fraza
  `mleko 3,2%` nie dopasowuje nazwy `Mleko UHT 3.2%`: zmienia się separator,
  a `UHT` przerywa ciąg. Zwykła normalizacja liczb i tolerancja takiego zapisu
  nie są w tej ścieżce stosowane.
- Dla fraz wielowyrazowych SQL dopuszcza dowolne słowo kandydujące (OR),
  ale późniejszy ranking wymaga wszystkich tokenów; kolejność tokenów nie
  jest warunkiem dopasowania. Punktacja premiuje ciągły ciąg tokenów. Krótkie
  przyimki, np. `z`, również pozostają tokenami wymaganymi przez wyszukiwarkę.
- Wyszukiwana lista kandydatów jest pobierana i rankowana przed paginacją
  w JS. Przy dużej liczbie trafień może to być kosztowniejsze niż paginacja
  wykonywana w całości w SQL.
- `packages/shared/src/db/schema.ts` deklaruje indeks `offer_candidates_store_dates`,
  nie indeks tekstowy. Migracja `0003_offer_search_trgm.sql` opcjonalnie
  tworzy `pg_trgm` i indeks GIN znormalizowanego tekstu wielu pól; migracja
  `0004_offer_name_trgm.sql` dodaje GIN dla `lower(name)` oraz
  `lower(payload->>'sourceName')`. Obie migracje pomijają tworzenie rozszerzenia,
  gdy `pg_trgm` jest niedostępne. Samo istnienie indeksu nie dowodzi, że
  planner używa go dla danego regexu/zapytania; plan wykonania nie jest
  obecnie testowany.

## Istniejące testy przed dodaniem zestawu przypadków

- `packages/shared/src/search.test.ts` testuje normalizację, stemmer,
  punktację i klasyfikację non-food bez bazy.
- `packages/shared/src/db/database.test.ts` uruchamia zapytania na PGlite,
  m.in. dla literalnych znaków wildcard, trimowania, wielkości liter,
  rankingu i stronicowania.
- `packages/shared/src/db/search-regression.test.ts` używa
  `search-phrases.fixture.ts` i rzeczywistego `listSourceOffers`; wcześniejsze
  przypadki obejmują m.in. odmianę, polskie znaki, puste zapytania, `%`, `_`,
  `\` oraz karmę dla zwierząt.
- `apps/api/src/app.test.ts` sprawdza walidację i przekazanie `q`, ale
  wyszukiwanie w teście endpointu jest mockiem z `toLowerCase().includes()`;
  nie weryfikuje zachowania zapytania bazodanowego.
- `apps/web/tests/App.test.ts` i `apps/web/tests/search-filters.test.tsx`
  sprawdzają URL, modal i przekazanie filtrów. Nie testują rankingowania ani
  tekstowego filtrowania wyników po stronie klienta.

## Przypadki testowe i wynik obecnej implementacji

Testy niżej uruchomiono w PGlite z migracjami projektu, zapisując fixture
do `offer_candidates` przez `saveSourceOffers` i odpytując rzeczywiste
`listSourceOffers` z rankingiem `filterAndRankOffers`. W testach PASS/FAIL
oznacza zgodność wyniku implementacji z oczekiwanym zestawem w tym fixture.
Nazwy to dane testowe, a nie twierdzenie o aktualnych gazetkach sklepów.
Przy pustej frazie kolejność wyników nie jest częścią oczekiwania.

| ID  | Fraza testowa       | Przykładowe oferty w bazie (trafne + pułapki)                        | Oczekiwany wynik                         | Wynik obecny                             | Notatka                                                                                |
| --- | ------------------- | -------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------- |
| S01 | `ryż`               | Ryż biały; karma dla psa z ryżem; mleko ryżowe                       | Ryż biały; odrzucić karmę i mleko ryżowe | **FAIL** — Ryż biały, Mleko ryżowe       | Karma odrzucona, ale składnik w nazwie napoju nadal daje trafienie.                    |
| S02 | `kurczak`           | Filet z kurczaka; karma dla kota z kurczakiem; przyprawa do kurczaka | Filet; odrzucić karmę i przyprawę        | **FAIL** — Przyprawa, Filet              | Karma odrzucona; wyszukiwanie nie odróżnia mięsa od przyprawy.                         |
| S03 | `mleko`             | Mleko UHT; mleczko do czyszczenia; czekolada mleczna                 | Tylko mleko UHT                          | **PASS** — Mleko UHT                     | Pozostałe nazwy nie przechodzą dopasowania tokenów w tym przykładzie.                  |
| S04 | `masło`             | Masło ekstra; masło orzechowe; bułka maślana                         | Tylko masło ekstra                       | **FAIL** — Masło orzechowe, Masło ekstra | Oba produkty spożywcze zawierają dopasowywany token „masło”.                           |
| S05 | `jajka`             | Jajka ściółkowe; jajko niespodzianka Kinder                          | Jajka; odrzucić jajko niespodziankę      | **FAIL** — Jajka, Jajko niespodzianka    | Słodycz nie jest rozpoznawana jako osobny kontekst wykluczający.                       |
| S06 | `pomidor`           | Pomidor malinowy; sos pomidorowy; chipsy pomidorowe                  | Tylko świeży pomidor                     | **FAIL** — Pomidor, Chipsy, Sos          | Rdzeń dopasowuje nazwy pochodne, bez rozróżnienia produktu i przetworu.                |
| S07 | `ryz`               | Ryż biały; karma dla psa z ryżem; mleko ryżowe                       | Ryż biały; odrzucić karmę i mleko ryżowe | **FAIL** — Ryż biały, Mleko ryżowe       | Normalizacja działa, ale pozostaje pułapka kontekstu jak w S01.                        |
| S08 | `zolty ser`         | Ser żółty Gouda                                                      | Ser żółty Gouda                          | **PASS** — Ser żółty Gouda               | Brak polskich znaków i inna kolejność są obsłużone.                                    |
| S09 | `maka`              | Mąka pszenna typ 500                                                 | Mąka pszenna                             | **PASS** — Mąka pszenna                  | Mapowanie „a/ą” i rdzeń dopasowują nazwę.                                              |
| S10 | `MLEKO`             | Mleko UHT                                                            | Mleko UHT                                | **PASS** — Mleko UHT                     | Dopasowanie nie zależy od wielkości liter.                                             |
| S11 | `jabłko`            | Jabłka Gala                                                          | Jabłka Gala                              | **PASS** — Jabłka Gala                   | Prosta reguła rdzenia obsługuje liczbę mnogą.                                          |
| S12 | `pomidory`          | Pomidor malinowy                                                     | Pomidor malinowy                         | **PASS** — Pomidor malinowy              | Prosta reguła rdzenia obsługuje liczbę pojedynczą.                                     |
| S13 | `pierś z kurczaka`  | Piersi z kurczaka                                                    | Piersi z kurczaka                        | **PASS** — Piersi z kurczaka             | Dopasowanie rdzeni obejmuje tę odmianę oraz przyimek.                                  |
| S14 | `kawy`              | Kawa mielona Arabica                                                 | Kawa mielona                             | **PASS** — Kawa mielona                  | Końcówka liczby/przypadku jest obsłużona dla tego wyrazu.                              |
| S15 | `ser żółty`         | Ser żółty Gouda; żółty ser Edamski                                   | Oba sery                                 | **PASS** — Oba sery                      | Kolejność słów nie jest wymagana przez dopasowanie; kolejność wyników jest punktowana. |
| S16 | `filet kurczak`     | Filet z piersi kurczaka                                              | Filet z piersi kurczaka                  | **PASS** — Filet z piersi kurczaka       | Oba wymagane tokeny są w nazwie mimo dodatkowych słów.                                 |
| S17 | `mleko bez laktozy` | Mleko bez laktozy                                                    | Mleko bez laktozy                        | **PASS** — Mleko bez laktozy             | Wszystkie tokeny frazy znajdują się w nazwie.                                          |
| S18 | `mleko 3,2%`        | Mleko UHT 3.2%                                                       | Mleko UHT 3.2%                           | **FAIL** — brak wyników                  | Ścieżka literalna dla `%` nie normalizuje separatora ani rozdzielającego tekstu.       |
| S19 | `mleko 3.2%`        | Mleko UHT 3,2%                                                       | Mleko UHT 3,2%                           | **FAIL** — brak wyników                  | Ten sam problem ścieżki literalnej, w przeciwnym kierunku.                             |
| S20 | `coca cola`         | Coca-Cola Original Taste                                             | Coca-Cola Original Taste                 | **PASS** — Coca-Cola Original Taste      | Łącznik jest separatorem tokenów.                                                      |
| S21 | `winiary`           | Majonez dekoracyjny, marka Winiary                                   | Majonez dekoracyjny                      | **PASS** — Majonez dekoracyjny           | Pole marki jest przeszukiwane, choć nie występuje w nazwie.                            |
| S22 | `jogrt`             | Jogurt naturalny                                                     | Jogurt naturalny                         | **FAIL** — brak wyników                  | Brak korekty literówek lub podobieństwa znakowego.                                     |
| S23 | `czekolad`          | Czekolada mleczna                                                    | Czekolada mleczna                        | **PASS** — Czekolada mleczna             | Ucięta forma działa przez usuwanie końcówki `-a`.                                      |
| S24 | `kawa`              | Ciastka z kawałkami czekolady                                        | Brak wyników                             | **PASS** — brak wyników                  | Granice tokenów zapobiegają fałszywemu trafieniu wewnątrz `kawałkami`.                 |
| S25 | `%`                 | Kawa 100% Arabica; Kawa 1000 Arabica                                 | Tylko Kawa 100% Arabica                  | **PASS** — Kawa 100% Arabica             | `%` jest traktowane literalnie, nie jak wildcard.                                      |
| S26 | `_`                 | Produkt A_B; Produkt AxB                                             | Tylko Produkt A_B                        | **PASS** — Produkt A_B                   | `_` jest traktowane literalnie, nie jak wildcard.                                      |
| S27 | _(pusta fraza)_     | Ryż biały; karma dla psa z ryżem                                     | Obie oferty, bo brak filtra              | **PASS** — obie oferty                   | Schemat API normalizuje pustą frazę do braku filtra.                                   |
| S28 | `   `               | Ryż biały; karma dla psa z ryżem                                     | Obie oferty, bo brak filtra              | **PASS** — obie oferty                   | Białe znaki są obcięte przed wyszukiwaniem.                                            |
| S29 | `pączek z kosmosu`  | Ryż biały; mleko UHT                                                 | Brak wyników                             | **PASS** — brak wyników                  | Nie ma oferty spełniającej wszystkie tokeny frazy.                                     |

Wynik fixture: **20 PASS, 9 FAIL**. Nieudane przypadki są obecnie
udokumentowanym baseline’em i mają odpowiadające im `test.todo` w
`packages/shared/src/db/search-regression.test.ts`; testy baseline przypinają
rzeczywiste wyniki, więc CI pozostaje zielone. Po poprawie wyszukiwania można
odblokować testy akceptacyjne, zastępując baseline asercjami dla oczekiwanych
wyników.

## Priorytety dalszych prac

1. Dodać klasyfikację intencji/kategorii produktu, żeby odróżniać produkt
   główny od składnika, wariantu i zastosowania; zacząć od przypadków S01–S07.
2. Uzgodnić obsługę zapytań z jednostkami i znakami specjalnymi, normalizując
   liczby przed ścieżką literalną; naprawić S18–S19 bez przywracania wildcardów.
3. Dodać bezpieczną obsługę literówek (np. trigram/fuzzy fallback) z
   ograniczeniem fałszywych trafień; zacząć od S22.
4. Zweryfikować indeksy tekstowe na rzeczywistym PostgreSQL przez
   `EXPLAIN (ANALYZE, BUFFERS)` dla zapytań regex/LIKE; sprawdzić, czy
   przetwarzanie wszystkich kandydatów przed paginacją wymaga optymalizacji.
5. Rozszerzać fixture o realne nazwy i kategorie z gazetek, zachowując
   uruchamiane testy akceptacyjne dla naprawionych regresji.
