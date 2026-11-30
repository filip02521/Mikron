import type { NavIconKey } from "@/components/icons/NavIcon";
import { isSalesManager } from "@/lib/auth-roles";
import {
  INFORMACJA_FLOW_DIRECT,
  INFORMACJA_FLOW_STOCK_OUT,
} from "@/lib/orders/informacja-flow-copy";
import type { UserRole } from "@/types/database";

export type SalesOnboardingStep = {
  id: string;
  navKey?: NavIconKey;
  /** Etykieta zakładki w menu — spójna z nav.ts, nie surowy URL. */
  navLabel?: string;
  href?: string;
  title: string;
  lead: string;
  bullets: string[];
  tip?: string;
};

/** Kroki touru widoczne wyłącznie dla roli sales_manager. */
export const MANAGER_ONLY_ONBOARDING_STEP_IDS = ["zespol"] as const;

export type ManagerOnlyOnboardingStepId =
  (typeof MANAGER_ONLY_ONBOARDING_STEP_IDS)[number];

export function isManagerOnlyOnboardingStep(
  stepId: string
): stepId is ManagerOnlyOnboardingStepId {
  return (MANAGER_ONLY_ONBOARDING_STEP_IDS as readonly string[]).includes(stepId);
}

export function getSalesOnboardingSteps(role: UserRole): SalesOnboardingStep[] {
  const isManager = isSalesManager(role);
  const informacjaDirect = INFORMACJA_FLOW_DIRECT.label;
  const informacjaStockOut = INFORMACJA_FLOW_STOCK_OUT.label;

  const steps: SalesOnboardingStep[] = [
    {
      id: "welcome",
      title: "Witaj w OnTime",
      lead:
        "OnTime łączy Cię z działem zakupów i magazynem. Składasz prośby, śledzisz statusy i komunikujesz się z zespołem - bez codziennej obiegówki mailowej.",
      bullets: [
        "Główne zakładki: Moje zamówienia, Nowa prośba, ZK czekające, Notatnik, Harmonogram i Tablica. Urlopy znajdziesz w sekcji Zespół.",
        ...(isManager
          ? [
              "Jako kierownik zobaczysz też krok Podgląd zespołu - bez logowania na konta innych handlowców.",
            ]
          : []),
        "Status spraw zawsze w aplikacji. E-mail dostaniesz przy ważnych zdarzeniach - np. gdy towar jest na magazynie lub gotowy do odbioru.",
        "Wprowadzenie przejdzie po głównych zakładkach z przykładowymi danymi. Menu będzie chwilowo wyłączone - używaj panelu „Dalej” po prawej (na telefonie - u dołu).",
        "Wprowadzenie uruchamia się samo tylko raz. Po zakończeniu zobaczysz swoje dane i pełną nawigację.",
      ],
    },
    {
      id: "moje",
      navKey: "myOrders",
      navLabel: "Moje zamówienia",
      href: "/moje",
      title: "Moje zamówienia",
      lead:
        "Tu sprawdzasz status próśb - co czeka u dostawcy, co możesz odebrać z magazynu i co wymaga Twojej reakcji. Dzwonek „Pilne sprawy” u góry zbiera wszystko, co wymaga Twojej reakcji.",
      bullets: [
        "Jeden wiersz = jedna prośba u jednego dostawcy. Nagłówek mówi, co się dzieje.",
        "Przy wierszu widać klienta końcowego - łatwiej rozróżnisz sprawy różnych gabinetów.",
        "Sekcja „Sprawdzamy dostępność” (fiolet) to informacja o towarze bez zamówienia u dostawcy. Dostaniesz e-mail, gdy towar będzie na magazynie.",
        "Zielony przycisk oznacza Twoją akcję: potwierdź odbiór z magazynu albo zamknij powiadomienie o dostępności.",
        "Na dole strony jest archiwum zakończonych spraw.",
      ],
      tip: "Sprawy do Twojej reakcji są u góry w sekcji „Do potwierdzenia” - kliknięcie w „Pilnych sprawach” przewinie Cię tam.",
    },
    {
      id: "prosba",
      navKey: "newRequest",
      navLabel: "Nowa prośba",
      href: "/prosba",
      title: "Nowa prośba",
      lead:
        "Tu zgłaszasz potrzebę do zakupów: zamówienie u dostawcy albo informację o towarze. To nie to samo co pytanie na Tablicy.",
      bullets: [
        "Na górze wybierz rodzaj: Zamówienie u dostawcy albo Informacja o towarze.",
        `Przy informacji: „${informacjaDirect}” (e-mail do Ciebie + wpis w „Moje zamówienia”) albo „${informacjaStockOut}” (tylko sygnał dla zakupów - bez wpisu u Ciebie).`,
        "Wpisz produkt w jednym polu (nazwa lub symbol) i kod Mikran obok. Więcej pozycji dodajesz przyciskiem „Dodaj kolejny produkt”.",
        "Opcjonalnie wskaż klienta końcowego - wpisz kilka liter i wybierz z listy Subiekta albo wpisz nazwę ręcznie.",
        "Dostawcę nie wybierasz - system dopasuje go po symbolu lub kodzie. Zakupy doprecyzują, gdy trzeba.",
        "Po wysłaniu status zobaczysz w „Moje zamówienia”. Każdy dostawca ma osobny wiersz.",
        "Skrót: z karty ZK możesz wysłać prośbę - klient i produkty uzupełnią się same.",
      ],
      tip: "Im czytelniejszy opis produktu (i klient), tym rzadziej zakupy będą dopytywać.",
    },
    {
      id: "plan",
      navKey: "plan",
      navLabel: "Harmonogram",
      href: "/plan",
      title: "Harmonogram",
      lead:
        "Terminy u dostawców - pomoże zaplanować prośbę i powiedzieć klientowi, kiedy realnie można zamówić.",
      bullets: [
        "„Dostawcy z otwartymi prośbami” - te same osoby i firmy, u których masz aktywne sprawy w „Moje zamówienia”. Rozwiń wiersz, aby zobaczyć szczegóły.",
        "Wyszukiwarka u góry - każdy inny aktywny dostawca z bazy firmy.",
        "Kalendarz „Kiedy dział zakupów zamawia” (pn.-pt.) pokazuje dni składania zamówień u dostawcy - to nie jest data dostawy towaru na magazyn.",
        "Warto zajrzeć przed rozmową z klientem o terminie zamówienia.",
      ],
    },
    {
      id: "tablica",
      navKey: "board",
      navLabel: "Tablica",
      href: "/tablica",
      title: "Tablica",
      lead:
        "Wspólne pytania i odpowiedzi z działem zakupów. Ogłoszenia od zakupów znajdziesz w Moje zamówienia.",
      bullets: [
        "Zadajesz ogólne pytanie do zakupów - wątek widzi cały dział handlowy.",
        "W wątku widać autora, datę i odpowiedź zakupów - po odpowiedzi pojawia się oznaczenie „Odpowiedziano”.",
        "Zamówienie towaru zgłaszasz w „Nowa prośba”, nie tutaj. Status śledzisz w „Moje zamówienia”.",
        "Ogłoszenia od zakupów (komunikaty jednokierunkowe) są na liście w Moje zamówienia, pod Startem dnia.",
        "Liczba przy Tablicy w menu przypomina o nowych odpowiedziach na pytania.",
      ],
      tip: "Przewiń listę - zobaczysz przykładowe pytania z odpowiedzią i formularz „Zadaj pytanie”.",
    },
    {
      id: "notatnik",
      navKey: "clientZk",
      navLabel: "ZK czekające",
      href: "/zk",
      title: "ZK czekające",
      lead:
        "Tu śledzisz zamówienia klientów (ZK) z Subiekta - na co czekasz, co dotarło na magazyn i skąd wysyłasz prośbę do zakupów. Prywatny Notatnik z przypomnieniami znajdziesz osobno w menu po lewej.",
      bullets: [
        "Grupa „Do zrobienia” u góry listy - ZK, przy których masz coś zrobić: zamknąć, odebrać z regału, zgłosić prośbę, przypomnienie. Reszta czeka w „Czeka na towar” z terminem dostawy.",
        "Zakładka „ZK” - wpisz numer ZK. System wczyta klienta i pozycje z Subiekta.",
        "Przy ZK jest „Zgłoś prośbę” - formularz wypełni się sam klientem i pozycjami.",
        "W liście pozycji chipy pokazują etap: „Na regale” (auto-zaznaczenie), „Odebrane z regału” (Moje), „Zakończone” (ręczny checkbox po odbiorze).",
        "Stan „Nowy na regale” to towar, który właśnie dotarł na regał. Po obejrzeniu zmienia się na „Czeka na odbiór” i zostaje do potwierdzenia odbioru w Moje zamówienia.",
        "„Notatnik” (prywatne przypomnienia) to osobna pozycja w menu - bez wysyłki do zakupów.",
        "Liczba przy „ZK czekające” w menu oznacza zaległe przypomnienia ZK (oddzielnie licznik Notatnika).",
      ],
      tip: "Co oznacza każdy stan ZK, wyjaśnia przycisk „Co znaczą statusy?” nad listą. Szczegóły też w Pomoc →.",
    },
    {
      id: "notatnik-notes",
      navKey: "notepad",
      navLabel: "Notatnik",
      href: "/notatnik",
      title: "Notatnik",
      lead:
        "Prywatne przypomnienia i notatki - tylko dla Ciebie. Nie trafiają do działu zakupów ani na Tablicę.",
      bullets: [
        "„Do zrobienia dziś” pokazuje notatki z przypomnieniem na dziś.",
        "Zakładka Notatki - dodajesz, przypinasz i ustawiasz datę follow-up.",
        "Archiwum - zarchiwizowane notatki możesz przywrócić lub usunąć.",
        "Licznik przy „Notatnik” w menu oznacza zaległe przypomnienia notatek (oddzielnie od ZK).",
      ],
      tip: "ZK z Subiekta są w osobnej zakładce „ZK czekające” - tam wysyłasz prośby do zakupów.",
    },
  ];

  if (isManager) {
    steps.push({
      id: "zespol",
      navKey: "team",
      navLabel: "Podgląd zespołu",
      href: "/zespol",
      title: "Podgląd zespołu",
      lead:
        "Jako kierownik widzisz prośby zespołu, ZK handlowców i możesz złożyć prośbę w ich imieniu.",
      bullets: [
        "Podgląd grup (Sklep / Biuro) bez logowania na konta innych osób.",
        "Widać m.in. ile ZK czeka na towar i kto ma zaległe przypomnienia.",
        "Skróty do kart handlowców i przypisań grup.",
        "W formularzu prośby wybierasz na początku handlowca, dla którego składasz zgłoszenie.",
      ],
      tip: "Poniżej zobaczysz przykładowy układ zespołu. Po zakończeniu touru lista będzie rzeczywista.",
    });
  }

  steps.push({
    id: "finish",
    title: "Gotowe - możesz zaczynać",
    lead:
      "To wszystko na start. Najczęściej zaczyna się od „Moje zamówienia” albo od pierwszej prośby do zakupów.",
    bullets: [
      "Menu po lewej (na telefonie - dolny pasek) prowadzi zawsze do tych samych zakładek.",
      "Statusy spraw sprawdzaj w aplikacji na bieżąco. E-mail to uzupełnienie przy ważnych zdarzeniach (dostępność, odbiór).",
      "Gdy coś będzie niejasne - zapytaj kierownika lub dział zakupów.",
    ],
  });

  return steps;
}

export function salesOnboardingStepCount(role: UserRole): number {
  return getSalesOnboardingSteps(role).length;
}
