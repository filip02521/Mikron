import type { UserRole, Workspace } from "@/types/database";
import { MAIL_CENTER_MODULE_SLUG } from "@/lib/admin-module-slugs";
import { isSalesManager, canAccessPath } from "@/lib/auth-roles";
import type { ProcurementWorkspace } from "@/lib/auth/procurement-workspace";
import { salesManagerNavTeamDescriptions } from "@/lib/sales/team-ui";
import { isMonthlySummaryAvailable } from "@/lib/data/monthly-stats-shared";
import { isSupplierHubPath, supplierHubPaths } from "@/lib/supplier-hub";
import { ROLE_LABELS } from "@/lib/users/labels";

export type NavIconKey =
  | "dailyPanel"
  | "verification"
  | "warehouse"
  | "magazynGadki"
  | "history"
  | "suppliers"
  | "schedule"
  | "vacation"
  | "groupOrder"
  | "admin"
  | "bugReport"
  | "catalog"
  | "myOrders"
  | "newRequest"
  | "plan"
  | "notepad"
  | "clientZk"
  | "board"
  | "team"
  | "teamAccounts"
  | "teamGroups"
  | "teeth"
  | "chartTrend"
  | "phone"
  | "truck"
  | "zdCreator"
  | "stockWatch"
  | "customs"
  | "mail"
  // Każda pozycja menu ma własną ikonę (ilustracja 3D w menu) — bez wspólnej paczki / koperty dla kilku pozycji.
  | "automat"
  | "assistant"
  | "priceList"
  | "teethVerification"
  | "teethShortage"
  | "teethProducts"
  | "shipments"
  | "mailLearning"
  | "serviceOrders"
  | "serviceParts"
  | "serviceLoaners"
  | "serviceModels";

export type NavTone = "indigo" | "amber" | "orange" | "emerald" | "sky" | "slate" | "violet";

export type NavTier = "primary" | "compact";

export type NavMobileSlot = "primary" | "overflow";

export type NavItem = {
  href: string;
  label: string;
  /** Krótsza etykieta w dolnej nawigacji mobilnej. */
  mobileLabel?: string;
  description?: string;
  badge?: number;
  icon: NavIconKey;
  tone: NavTone;
  /** Opcjonalny ton dla kafelka ikony — gdy różny od `tone`. */
  iconTone?: NavTone;
  tier?: NavTier;
  /** Delikatne wyróżnienie punktu startowego (Panel / Moje). */
  highlight?: boolean;
  /** Wcięty sub-item pod poprzednią pozycją (np. Panel zębów pod Panel dzienny). */
  indent?: boolean;
  mobileSlot?: NavMobileSlot;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
  /** Czy sekcja może być zwijana/rozwijana w sidebarze. */
  collapsible?: boolean;
  /** Domyślnie zwinięta (tylko gdy collapsible). */
  defaultCollapsed?: boolean;
};

export const NAV_SECTION_TODAY = "Dziś";
/** Zakupy / admin: przygotowanie i złożenie zamówień (Kreator ZD, grupowe, historia). */
export const NAV_SECTION_ORDERING = "Zamawianie";
/** Zakupy / admin: dostawcy, przyjęcie i import (karty, poczta, cenniki, magazyny, odprawy, kurierzy). */
export const NAV_SECTION_SUPPLIERS_IMPORT = "Dostawcy i import";
/** Admin: ludzie i dostęp (hub, konta, handlowcy, grupy, zgłoszenia). */
export const NAV_SECTION_ADMIN = "Administracja";
export const NAV_SECTION_TEAM = "Zespół";
export const NAV_SECTION_SUPPLIERS = "Dostawcy";
export const NAV_SECTION_TOOLS = "Archiwum i narzędzia";
/** Sekcja narzędzi w menu działu zębów — opcjonalne (np. podsumowanie miesiąca). */
export const NAV_SECTION_TEETH_TOOLS = "Narzędzia";
export const NAV_SECTION_SYSTEM = "System";
/** Admin: katalog produktów i monitoring wysyłek (moduł poczty także dla non-admin). */
export const NAV_SECTION_ADMIN_TOOLS = "Katalog i poczta";
export const NAV_SECTION_DAILY = "Codziennie";
export const NAV_SECTION_ZK = "ZK i terminy";
export const NAV_SECTION_INFO = "Informacje";
export const NAV_SECTION_REALIZATION = "Realizacja";
export const NAV_SECTION_HELP = "Pomoc";
export const NAV_SECTION_CARRIERS = "Kurierzy";
export const NAV_SECTION_EXTRAS = "Dodatkowe opcje";

/**
 * Sidebar „Administracja” (/admin) = hub system + konta + handlowcy.
 * Inne ścieżki /admin/* (dostawcy, urlopy, zgłoszenia…) mają własne pozycje menu.
 */
function isAdminSidebarRootActive(pathname: string): boolean {
  return (
    pathname === "/admin"
  );
}

function navHrefPath(href: string): string {
  return href.split("?")[0]!;
}

const DEPARTMENT_BOARD_PROCUREMENT_PATH = "/zakupy/tablica";

const SALES_DUE_REMINDER_NAV_PATHS = new Set(["/notatnik", "/zk"]);
const PROCUREMENT_BOARD_ATTENTION_PATHS = new Set([DEPARTMENT_BOARD_PROCUREMENT_PATH]);

const MONTHLY_SUMMARY_NAV_ITEM: NavItem = {
  href: "/podsumowanie-miesieczne",
  label: "Podsumowanie miesiąca",
  mobileLabel: "Miesiąc",
  description: "Statystyki za miniony miesiąc - handlowcy, dostawy, zakupy",
  icon: "chartTrend",
  tone: "violet",
  tier: "compact",
  highlight: true,
  mobileSlot: "overflow",
};

function monthlySummaryNavItem(): NavItem | null {
  return isMonthlySummaryAvailable() ? MONTHLY_SUMMARY_NAV_ITEM : null;
}

/** Notatnik, ZK lub tablica z otwartymi pytaniami — subtelne podświetlenie w menu. */
export function navItemHasDueReminders(item: NavItem): boolean {
  const path = navHrefPath(item.href);
  if (SALES_DUE_REMINDER_NAV_PATHS.has(path) || PROCUREMENT_BOARD_ATTENTION_PATHS.has(path)) {
    return (item.badge ?? 0) > 0;
  }
  return false;
}

/** Ton wizualny w menu — amber w spoczynku przy przypomnieniach; aktywna strona zachowuje ton pozycji. */
export function navItemDisplayTone(item: NavItem, active: boolean): NavTone {
  if (!active && navItemHasDueReminders(item)) return "amber";
  return item.tone;
}

/**
 * Czy punkt menu jest aktywny.
 * Nie podświetla krótszego href (np. /zespol), gdy pathname pasuje do dokładniejszego siblinga (/zespol/handlowcy).
 * Gdy href zawiera query string (np. /zakupy/dostawcy?tor=zeby), sprawdza też activeSearch.
 */
export function isNavItemActive(
  pathname: string,
  href: string,
  siblingHrefs: string[] = [],
  activeSearch?: string,
): boolean {
  const hrefPath = navHrefPath(href);
  const hrefQuery = href.includes("?") ? href.split("?")[1] ?? "" : null;

  if (hrefPath === "/admin") {
    return isAdminSidebarRootActive(pathname);
  }
  if (hrefPath.startsWith("/lokalizacje/") && pathname.startsWith("/lokalizacje/")) {
    return true;
  }
  // Karty dostawców to wejście do hubu: terminy, urlopy i nieaktywni są jego zakładkami.
  if (hrefPath.endsWith("/dostawcy") && isSupplierHubPath(pathname) && !pathname.startsWith(hrefPath)) {
    return true;
  }

  const pathMatches =
    pathname === hrefPath ||
    (pathname.startsWith(`${hrefPath}/`) &&
      !siblingHrefs.some(
        (other) =>
          other !== href &&
          navHrefPath(other).startsWith(`${hrefPath}/`) &&
          (pathname === navHrefPath(other) || pathname.startsWith(`${navHrefPath(other)}/`))
      ));

  if (!pathMatches) return false;

  const currentQuery = activeSearch !== undefined ? activeSearch.replace(/^\?/, "") : null;

  if (hrefQuery !== null) {
    if (currentQuery === null) return true;
    return currentQuery === hrefQuery;
  }

  const siblingsWithQuery = siblingHrefs.filter(
    (other) => other !== href && navHrefPath(other) === hrefPath && other.includes("?")
  );
  if (siblingsWithQuery.length > 0 && currentQuery !== null) {
    return !siblingsWithQuery.some((s) => s.split("?")[1] === currentQuery);
  }

  return true;
}

const OPERATIONS_NOTATKI_PATH = "/notatki";
/** Magazyn — jawny dział w URL (zakupy/admin domyślnie bez parametru). */
const OPERATIONS_NOTATKI_MAGAZYN = "/notatki?dzial=magazyn";

const TEETH_SUPPLIERS_PATH = "/zakupy/dostawcy?tor=zeby";

export type NavBadges = {
  nowe?: number;
  weryfikacja?: number;
  realizacja?: number;
  salesMoje?: number;
  salesZkDue?: number;
  salesNotesDue?: number;
  salesTablica?: number;
  /** Ankiety do wypełnienia — osobno, bo `salesTablica` nadpisuje na żywo licznik odpowiedzi tablicy. */
  salesSurveys?: number;
  operationsNotatki?: number;
  departmentBoardQuestions?: number;
  serviceOverdueLoaners?: number;
  /** Tablica spraw (Asystent): moje Do zrobienia + moja półka „Do przejrzenia”. */
  supplierMail?: number;
  /** Odprawy: prośby DHL bez odpowiedzi + sprawy innych agencji / spedytorów czekające na nas. */
  customsDhl?: number;
  /** Zgłoszenia ROL do przeglądu albo wysyłki (sekcja w Asystencie). */
  rolReports?: number;
  adminBugReports?: number;
  teethQueue?: number;
  teethVerification?: number;
  teethReceivePending?: number;
};

function teethTodayNavItems(
  badges: Pick<NavBadges, "teethQueue" | "teethVerification" | "teethReceivePending">
): NavItem[] {
  return [
    {
      href: "/zeby/kolejka",
      label: "Do zamówienia",
      mobileLabel: "Zamów",
      description: "Prośby handlowców - zamów u dostawcy i oznacz",
      icon: "teeth",
      tone: "indigo",
      tier: "primary",
      highlight: true,
      mobileSlot: "primary",
      badge: badges.teethQueue,
    },
    {
      href: "/zeby/weryfikacja",
      label: "Weryfikacja",
      mobileLabel: "Weryfikacja",
      description: "Listy zębów ze zdjęć - sprawdź i zatwierdź",
      icon: "teethVerification",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.teethVerification,
    },
    {
      href: "/zeby/przyjecie",
      label: "Przyjęcie",
      mobileLabel: "Przyjęcie",
      description: "Co dotarło od dostawcy - wpisz ilości i braki",
      icon: "warehouse",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.teethReceivePending,
    },
    {
      href: "/zeby/historia",
      label: "Historia",
      mobileLabel: "Historia",
      description: "Zamówione u dostawcy - daty dostaw i korekty",
      icon: "history",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
    },
  ];
}

/** Braki + karty — odniesienia do dostawców, poza dziennym pipeline’em. */
function teethSuppliersNavItems(): NavItem[] {
  return [
    {
      href: "/zeby/braki",
      label: "Braki",
      mobileLabel: "Braki",
      description: "Niedostępne warianty u dostawcy - ostrzeżenie przy prośbie",
      icon: "teethShortage",
      tone: "slate",
      tier: "compact",
      mobileSlot: "overflow",
    },
    {
      href: TEETH_SUPPLIERS_PATH,
      label: "Karty dostawców",
      description: "Cykl zębów, kontakt i dane dostawcy",
      icon: "suppliers",
      tone: "slate",
      tier: "compact",
      mobileSlot: "overflow",
    },
  ];
}

function teethTeamNavItems(badges: {
  operationsNotatki?: number;
}): NavItem[] {
  return [
    {
      href: OPERATIONS_NOTATKI_PATH,
      label: "Notatki",
      mobileLabel: "Notatki",
      description: "Notatki zespołu zakupów",
      icon: "notepad",
      tone: "indigo",
      tier: "compact",
      mobileSlot: "overflow",
      badge: badges.operationsNotatki,
    },
  ];
}

/** Rzadsze narzędzia (np. podsumowanie miesiąca w pierwszych dniach). */
function teethExtrasNavItems(): NavItem[] {
  const monthly = monthlySummaryNavItem();
  return monthly ? [monthly] : [];
}

/**
 * Menu obszaru zębów — bez tablicy, urlopów działu i kurierów
 * (te zostają w Dostawach / Magazynie).
 *
 * Separatory sekcji:
 * 1. Dziś — pipeline dnia (kolejka → weryfikacja → przyjęcie → historia)
 * 2. Dostawcy — braki i karty (odniesienia do labsów)
 * 3. Zespół — notatki
 * 4. Narzędzia — tylko gdy jest podsumowanie miesiąca
 */
export function teethNavGroups(badges: NavBadges = {}): NavGroup[] {
  const groups: NavGroup[] = [
    { title: NAV_SECTION_TODAY, items: teethTodayNavItems(badges) },
    { title: NAV_SECTION_SUPPLIERS, items: teethSuppliersNavItems() },
    { title: NAV_SECTION_TEAM, items: teethTeamNavItems(badges) },
  ];
  const extras = teethExtrasNavItems();
  if (extras.length > 0) {
    groups.push({ title: NAV_SECTION_TEETH_TOOLS, items: extras });
  }
  groups.push({
    title: NAV_SECTION_SYSTEM,
    items: [adminMailCenterNavItem],
    collapsible: true,
    defaultCollapsed: true,
  });
  return groups;
}

/**
 * „Codziennie”: to, co dział otwiera prawie każdego dnia (wejścia z produkcji, XI 2026: panel 443, Kreator 298,
 * tablica 73, notatki 33, weryfikacja 25 na 30 dni). Przyjęcie towaru to praca magazynu — jest w „Dostawcy i import”.
 */
function operationsDailyItems(
  role: UserRole,
  badges: Pick<NavBadges, "nowe" | "weryfikacja" | "operationsNotatki" | "departmentBoardQuestions">
): NavItem[] {
  const items: NavItem[] = [
    {
      href: "/podsumowanie",
      label: "Panel dzienny",
      mobileLabel: "Panel",
      description: "Kolejka dnia",
      icon: "dailyPanel",
      tone: "indigo",
      tier: "primary",
      highlight: true,
      mobileSlot: "primary",
      badge: badges.nowe,
    },
  ];
  if (role === "admin" || role === "zakupy") {
    items.push({
      href: "/zakupy/szacunek",
      label: "Kreator ZD",
      mobileLabel: "Kreator",
      description: "Lista do zamówienia z grupy",
      icon: "zdCreator",
      tone: "violet",
      tier: "primary",
      mobileSlot: "overflow",
    });
  }
  items.push(
    {
      href: DEPARTMENT_BOARD_PROCUREMENT_PATH,
      label: "Tablica",
      mobileLabel: "Tablica",
      description: "Ogłoszenia i pytania handlowców",
      icon: "board",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.departmentBoardQuestions,
    },
    {
      href: "/weryfikacja",
      label: "Weryfikacja",
      mobileLabel: "Weryfik.",
      description: "Brakujące dane prośby",
      icon: "verification",
      tone: "amber",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.weryfikacja,
    },
    {
      href: OPERATIONS_NOTATKI_PATH,
      label: "Notatki",
      mobileLabel: "Notatki",
      description: "Notatki zespołu zakupów",
      icon: "notepad",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "overflow",
      badge: badges.operationsNotatki,
    }
  );
  return items;
}

/** Przyjęcie towaru — praca magazynu; zakupy zaglądają tu rzadko, więc stoi w „Dostawcy i import”. */
const receivingNavItem = (badges: Pick<NavBadges, "realizacja">): NavItem => ({
  href: "/kolejka",
  label: "Przyjęcie towaru",
  mobileLabel: "Magazyn",
  description: "Przyjęcie i dziennik dostaw",
  icon: "warehouse",
  tone: "emerald",
  tier: "compact",
  // Dolny pasek na telefonie bez zmian (Panel, Tablica, Weryfikacja, Magazyn) — mobileSlot nie zależy od grupy.
  mobileSlot: "primary",
  badge: badges.realizacja,
});

/** Zamawianie: historia, braki i automat (admin + zakupy) i formularz grupowy — Kreator ZD jest w „Codziennie”. */
function operationsOrderingItems(role: UserRole): NavItem[] {
  const items: NavItem[] = [
    {
      href: "/historia",
      label: "Historia zamówień",
      mobileLabel: "Historia",
      description: "Archiwum zamówień",
      icon: "history",
      tone: "slate",
      tier: "compact",
      mobileSlot: "overflow",
    },
  ];
  if (role === "admin" || role === "zakupy") {
    items.push({
      href: "/zakupy/braki",
      label: "Braki i zamówienia",
      mobileLabel: "Braki",
      description: "Rotacja, alerty i propozycje",
      icon: "stockWatch",
      tone: "orange",
      tier: "primary",
      mobileSlot: "overflow",
    });
    items.push({
      href: "/zakupy/automat",
      label: "Automat ZD",
      description: "Rytm, backtest i KPI dostawców",
      icon: "automat",
      tone: "violet",
      tier: "compact",
      mobileSlot: "overflow",
    });
  }
  items.push({
    href: "/zamowienia/nowe",
    label: "Zamówienie grupowe",
    mobileLabel: "Grupowe",
    description: "Formularz zbiorczy",
    icon: "groupOrder",
    tone: "slate",
    tier: "compact",
    mobileSlot: "overflow",
  });
  return items;
}

/** Zespół (zwinięty): urlopy działu i — na początku miesiąca — podsumowanie; tablica i notatki są w „Codziennie”. */
function operationsTeamItems(): NavItem[] {
  return [
    {
      href: "/urlopy",
      label: "Urlopy działu",
      mobileLabel: "Urlopy",
      description: "Kto z działu jest niedostępny",
      icon: "vacation",
      tone: "indigo",
      tier: "compact",
      mobileSlot: "overflow",
    },
    ...(monthlySummaryNavItem() ? [monthlySummaryNavItem()!] : []),
  ];
}

/**
 * Dostawcy: hub kart (terminy, urlopy i nieaktywni to jego zakładki — jedna pozycja menu),
 * a dla admin + zakupy cenniki i poczta dostawców.
 */
function supplierHubItemsForRole(role: UserRole, badges: Pick<NavBadges, "supplierMail" | "rolReports"> = {}): NavItem[] {
  const compact = {
    tier: "compact" as const,
    mobileSlot: "overflow" as const,
  };

  // Admin ma własne ścieżki hubu dostawców (/admin/dostawcy…), zakupy — /zakupy/…
  const paths = role === "admin" ? supplierHubPaths("admin") : null;
  const items: NavItem[] = [
    {
      href: paths?.cards ?? "/zakupy/dostawcy",
      label: "Karty dostawców",
      description: "Karty, terminy zamówień, urlopy",
      icon: "suppliers",
      tone: "sky",
      ...compact,
    },
  ];
  if (role === "admin" || role === "zakupy") {
    items.push(
      {
        href: "/zakupy/cenniki",
        label: "Cenniki",
        description: "Ceny z cennika dostawcy do Subiekta",
        icon: "priceList",
        tone: "violet",
        ...compact,
      },
      {
        href: "/zakupy/asystent",
        label: "Asystent",
        mobileLabel: "Asystent",
        description: "Poczta dostawców, przegląd skrzynki i kontrola potwierdzeń OC",
        icon: "assistant",
        tone: "slate",
        // Asystent to hub: poczta dostawców + zgłoszenia ROL (każda sekcja ma swój licznik w zakładce).
        badge:
          badges.supplierMail == null && badges.rolReports == null
            ? undefined
            : (badges.supplierMail ?? 0) + (badges.rolReports ?? 0),
        ...compact,
      }
    );
  }
  return items;
}

/** Import i logistyka: odprawy importu, magazyn zewnętrzny i kontakty do kurierów. */
const logisticsItems = (badges: Pick<NavBadges, "customsDhl"> = {}): NavItem[] => [
  {
    href: "/zakupy/odprawy",
    label: "Odprawy celne",
    mobileLabel: "Odprawy",
    description: "Opis PL, CN i VAT dla agencji",
    icon: "customs",
    tone: "emerald",
    tier: "compact",
    mobileSlot: "overflow",
    badge: badges.customsDhl,
  },
  {
    href: "/zakupy/gadki",
    label: "Magazyn Gądki",
    mobileLabel: "Gądki",
    description: "ZK magazynu zewnętrznego",
    icon: "magazynGadki",
    tone: "emerald",
    tier: "compact",
    mobileSlot: "overflow",
  },
  {
    href: "/kurierzy",
    label: "Numery kurierów",
    mobileLabel: "Kurierzy",
    description: "Telefony i kontakty do kurierów",
    icon: "phone",
    tone: "emerald",
    tier: "compact",
    mobileSlot: "overflow",
  },
];

const carrierContactItems: NavItem[] = [
  {
    href: "/kurierzy",
    label: "Numery kurierów",
    mobileLabel: "Kurierzy",
    description: "Telefony i kontakty do kurierów",
    icon: "phone",
    tone: "emerald",
    tier: "compact",
    mobileSlot: "overflow",
  },
];

const adminMailCenterNavItem: NavItem = {
  href: "/admin/mail",
  label: "Wysyłki Ivoclar",
  description: "Status i historia wysyłek Ivoclar (odczyt - bez sterowania z OnTime).",
  icon: "mail",
  tone: "violet",
  tier: "compact",
  mobileSlot: "overflow",
};

/** Administracja: ludzie i dostęp + zgłoszenia od handlowców (licznik widoczny od razu). */
function adminPeopleItems(badges: { adminBugReports?: number }): NavItem[] {
  const compact = {
    tier: "compact" as const,
    mobileSlot: "overflow" as const,
  };

  return [
    {
      href: "/admin",
      label: "Panel admina",
      description: "System, ustawienia i stan usług",
      icon: "admin",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/uzytkownicy",
      label: "Konta",
      description: "Logowanie, role i moduły",
      icon: "teamAccounts",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/handlowcy",
      label: "Handlowcy",
      description: "Osoby kontaktowe, e-maile i zaproszenia",
      icon: "team",
      tone: "violet",
      ...compact,
    },
    {
      href: "/zespol/grupy",
      label: "Grupy",
      description: "Sklep, Biuro - kolejność",
      icon: "teamGroups",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/zgloszenia",
      label: "Zgłoszenia",
      description: "Uwagi od handlowców",
      icon: "bugReport",
      tone: "violet",
      badge: badges.adminBugReports,
      ...compact,
    },
  ];
}

/** Katalog i poczta: dane towarów oraz podgląd wysyłek maili. */
function adminCatalogMailItems(): NavItem[] {
  const compact = {
    tier: "compact" as const,
    mobileSlot: "overflow" as const,
  };

  return [
    {
      href: "/admin/produkty",
      label: "Katalog produktów",
      description: "Towar Subiekt → dostawca",
      icon: "catalog",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/produkty/zeby",
      label: "Produkty zębne",
      description: "Wyjątek od kontroli stanu",
      icon: "teethProducts",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/wysylki",
      label: "Wysyłki OnTime",
      description: "Maile transakcyjne (dostawy, informacja, OTP)",
      icon: "shipments",
      tone: "violet",
      ...compact,
    },
    {
      href: "/admin/zk-z-maila",
      label: "ZK z maila: nauka",
      description: "Tryb cienia: czy gotowe na pilot",
      icon: "mailLearning",
      tone: "violet",
      ...compact,
    },
    adminMailCenterNavItem,
  ];
}

/**
 * Menu zakupów i admina — kolejność z wejść na produkcji (XI 2026), od codziennej pracy do konfiguracji:
 * Codziennie → Zamawianie → Dostawcy i import → Zespół (zwinięty) → (admin) Administracja → Katalog i poczta.
 * „Codziennie” i „Zamawianie” stałe, reszta zwijana.
 */
function operationsNavGroups(role: UserRole, badges: NavBadges): NavGroup[] {
  const groups: NavGroup[] = [
    { title: NAV_SECTION_DAILY, items: operationsDailyItems(role, badges) },
    { title: NAV_SECTION_ORDERING, items: operationsOrderingItems(role) },
    {
      // Jeden temat: wszystko o dostawcy i o tym, jak towar do nas trafia (dawniej „Dostawcy” + „Import i logistyka”).
      title: NAV_SECTION_SUPPLIERS_IMPORT,
      items: [...supplierHubItemsForRole(role, badges), receivingNavItem(badges), ...logisticsItems(badges)],
      collapsible: true,
    },
    {
      title: NAV_SECTION_TEAM,
      items: operationsTeamItems(),
      collapsible: true,
      defaultCollapsed: true,
    },
  ];

  if (role === "admin") {
    groups.push({
      title: NAV_SECTION_ADMIN,
      items: adminPeopleItems(badges),
      collapsible: true,
    });
    groups.push({
      title: NAV_SECTION_ADMIN_TOOLS,
      items: adminCatalogMailItems(),
      collapsible: true,
      defaultCollapsed: true,
    });
  } else {
    // Non-admin: tylko moduł poczty (Wysyłki Ivoclar), gdy przyznany — filtruje `filterNavGroupsByAccess`.
    groups.push({
      title: NAV_SECTION_ADMIN_TOOLS,
      items: [adminMailCenterNavItem],
      collapsible: true,
      defaultCollapsed: true,
    });
  }

  return groups;
}

function magazynNavGroups(badges: NavBadges): NavGroup[] {
  const groups: NavGroup[] = [
    {
      title: NAV_SECTION_TODAY,
      items: [
        {
          href: "/kolejka",
          label: "Przyjęcie towaru",
          mobileLabel: "Magazyn",
          description: "Przyjęcie i dziennik dostaw",
          icon: "warehouse",
          tone: "emerald",
          tier: "primary",
          highlight: true,
          mobileSlot: "primary",
          badge: badges.realizacja,
        },
        {
          href: "/dostawy",
          label: "Plan dostaw",
          mobileLabel: "Dostawy",
          description: "Nadchodzące dostawy w tygodniu",
          icon: "schedule",
          tone: "sky",
          tier: "primary",
          mobileSlot: "primary",
        },
      ],
    },
    {
      title: NAV_SECTION_TEAM,
      items: [
        {
          href: OPERATIONS_NOTATKI_MAGAZYN,
          label: "Notatki",
          mobileLabel: "Notatki",
          description: "Notatki magazynu",
          icon: "notepad",
          tone: "indigo",
          tier: "primary",
          mobileSlot: "primary",
          badge: badges.operationsNotatki,
        },
        {
          href: "/urlopy",
          label: "Urlopy działu",
          mobileLabel: "Urlopy",
          description: "Urlopy działu - kto jest niedostępny",
          icon: "vacation",
          tone: "indigo",
          tier: "compact",
          mobileSlot: "overflow",
        },
      ],
    },
    {
      title: NAV_SECTION_TOOLS,
      items: [
        ...(monthlySummaryNavItem() ? [monthlySummaryNavItem()!] : []),
      ],
      collapsible: true,
      defaultCollapsed: true,
    },
    {
      title: NAV_SECTION_CARRIERS,
      items: carrierContactItems,
      collapsible: true,
    },
    {
      title: NAV_SECTION_SYSTEM,
      items: [adminMailCenterNavItem],
      collapsible: true,
      defaultCollapsed: true,
    },
  ];

  return groups;
}

/** Widoki serwisu jako pozycje menu (bez zakładek na stronach) — tylko konto serwisanta i podgląd admina „Serwis”. */
function serviceNavItems(badges: NavBadges): NavItem[] {
  const tier: NavTier = "primary";
  const mobileSlot: NavMobileSlot = "primary";
  return [
    {
      href: "/serwis/zlecenia",
      label: "Zlecenia",
      mobileLabel: "Zlecenia",
      description: "Sprzęt klientów w naprawie",
      icon: "serviceOrders",
      tone: "sky",
      tier,
      highlight: true,
      mobileSlot,
    },
    {
      href: "/serwis",
      label: "Części serwisowe",
      mobileLabel: "Części",
      description: "Stany części i zgłoszone braki",
      icon: "serviceParts",
      tone: "sky",
      tier,
      mobileSlot,
    },
    {
      href: "/serwis/zamienniki",
      label: "Sprzęt zastępczy",
      mobileLabel: "Zamienniki",
      description: "Kto ma który egzemplarz i od ilu dni",
      icon: "serviceLoaners",
      tone: "sky",
      tier,
      badge: badges.serviceOverdueLoaners,
      mobileSlot,
    },
    {
      href: "/serwis/modele",
      label: "Katalog modeli",
      mobileLabel: "Modele",
      description: "Części do naprawy danego modelu",
      icon: "serviceModels",
      tone: "sky",
      tier,
      mobileSlot,
    },
  ];
}

const NAV_SECTION_SERVICE = "Serwis";

function serwisNavGroups(badges: NavBadges = {}): NavGroup[] {
  return [{ title: NAV_SECTION_SERVICE, items: serviceNavItems(badges) }];
}

export type NavAppContext = {
  realRole: UserRole;
  /** Rola efektywna (podgląd admina). */
  navRole: UserRole;
  procurementWorkspace: ProcurementWorkspace | null;
  badges?: NavBadges;
};

/** Nawigacja z uwzględnieniem obszaru pracy zakupów (Dostawy vs Zęby vs Magazyn). */
export function navForAppContext(ctx: NavAppContext): NavGroup[] {
  const badges = ctx.badges ?? {};
  if (ctx.realRole === "admin") {
    return navForRole(ctx.navRole, badges);
  }
  if (ctx.procurementWorkspace === "zeby") {
    return teethNavGroups(badges);
  }
  if (ctx.procurementWorkspace === "magazyn") {
    return magazynNavGroups(badges);
  }
  if (ctx.realRole === "zakupy" || ctx.realRole === "zakupy_zeby") {
    return operationsNavGroups(ctx.navRole === "zakupy_zeby" ? "zakupy" : ctx.navRole, badges);
  }
  return navForRole(ctx.navRole, badges);
}

export function flattenNavGroups(groups: NavGroup[]): NavItem[] {
  return groups.flatMap((group) => group.items);
}

export function filterNavGroupsByAccess(
  groups: NavGroup[],
  role: UserRole,
  workspaces?: Workspace[],
  procurementWorkspace?: ProcurementWorkspace | null,
  adminModules: string[] = [],
): NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const pathname = item.href.split("?")[0]!;
        if (pathname === "/admin/mail" || pathname.startsWith("/admin/mail/")) {
          // `canAccessPath()` dla `/admin/*` zwraca false dla non-admin,
          // a modułowy dostęp do Centrum maili ma być niezależny od roli.
          return role === "admin" || adminModules.includes(MAIL_CENTER_MODULE_SLUG);
        }
        return canAccessPath(role, pathname, { workspaces, procurementWorkspace });
      }),
    }))
    .filter((group) => group.items.length > 0);
}

export function navMobilePrimaryItems(groups: NavGroup[]): NavItem[] {
  return flattenNavGroups(groups).filter((item) => item.mobileSlot === "primary");
}

export function navMobileOverflowItems(groups: NavGroup[]): NavItem[] {
  return flattenNavGroups(groups).filter((item) => item.mobileSlot === "overflow");
}

export function navForRole(
  role: UserRole,
  badges: NavBadges = {}
): NavGroup[] {
  if (role === "zakupy_zeby") {
    return teethNavGroups(badges);
  }

  if (role === "admin" || role === "zakupy") {
    return operationsNavGroups(role, badges);
  }

  if (role === "magazyn") {
    return magazynNavGroups(badges);
  }

  if (role === "serwis") {
    return serwisNavGroups(badges);
  }

  const dailyItems: NavItem[] = [
    {
      href: "/moje",
      label: "Moje zamówienia",
      mobileLabel: "Moje",
      description: "Start dnia - prośby, ogłoszenia i przypomnienia",
      icon: "myOrders",
      tone: "indigo",
      tier: "primary",
      highlight: true,
      mobileSlot: "primary",
      badge: badges.salesMoje,
    },
    {
      href: "/prosba",
      label: "Nowa prośba",
      mobileLabel: "Prośba",
      description: "Zamówienie lub info o dostępności",
      icon: "newRequest",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
    },
    {
      href: "/notatnik",
      label: "Notatnik",
      mobileLabel: "Notatki",
      description: "Prywatne notatki i przypomnienia",
      icon: "notepad",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.salesNotesDue,
    },
  ];

  const zkItems: NavItem[] = [
    {
      href: "/zk",
      label: "ZK czekające",
      mobileLabel: "ZK",
      description: "Zamówienia klientów (ZK) z Subiekta",
      icon: "clientZk",
      tone: "violet",
      tier: "primary",
      mobileSlot: "primary",
      badge: badges.salesZkDue,
    },
    {
      href: "/plan",
      label: "Harmonogram",
      mobileLabel: "Plan",
      description: "Terminy u dostawców",
      icon: "plan",
      tone: "sky",
      tier: "primary",
      mobileSlot: "overflow",
    },
  ];

  const infoItems: NavItem[] = [
    {
      href: "/tablica",
      label: "Tablica",
      mobileLabel: "Tablica",
      description: "Pytania do zakupów i ankiety",
      icon: "board",
      tone: "indigo",
      tier: "primary",
      mobileSlot: "primary",
      badge: (badges.salesTablica ?? 0) + (badges.salesSurveys ?? 0),
    },
  ];

  const monthlyItem = monthlySummaryNavItem();
  if (monthlyItem) {
    infoItems.push(monthlyItem);
  }

  const groups: NavGroup[] = [
    { title: NAV_SECTION_DAILY, items: dailyItems },
    { title: NAV_SECTION_ZK, items: zkItems },
    { title: NAV_SECTION_INFO, items: infoItems },
  ];

  if (isSalesManager(role)) {
    const teamNav = salesManagerNavTeamDescriptions();
    groups.push({
      title: NAV_SECTION_TEAM,
      items: [
        {
          href: "/zespol",
          label: "Podgląd zespołu",
          mobileLabel: "Zespół",
          description: teamNav.overview,
          icon: "team",
          tone: "slate",
          tier: "compact",
          mobileSlot: "overflow",
        },
        {
          href: "/zespol/handlowcy",
          label: "Handlowcy",
          description: teamNav.handlowcy,
          icon: "teamAccounts",
          tone: "slate",
          tier: "compact",
          mobileSlot: "overflow",
        },
        {
          href: "/zespol/grupy",
          label: "Grupy",
          description: teamNav.grupy,
          icon: "teamGroups",
          tone: "slate",
          tier: "compact",
          mobileSlot: "overflow",
        },
        {
          href: "/zespol/urlopy",
          label: "Urlopy",
          description: teamNav.urlopy,
          icon: "vacation",
          tone: "slate",
          tier: "compact",
          mobileSlot: "overflow",
        },
      ],
    });
  }

  if (!isSalesManager(role)) {
    groups.push({
      title: NAV_SECTION_TEAM,
      items: [
        {
          href: "/zespol/urlopy",
          label: "Urlopy",
          description: "Kalendarz urlopów Twojej grupy",
          icon: "vacation",
          tone: "slate",
          tier: "compact",
          mobileSlot: "overflow",
        },
      ],
    });
  }

  // Dla modułowych użytkowników panel admina ma być dostępny tylko w zakresie modułu Centrum maili.
  groups.push({
    title: NAV_SECTION_SYSTEM,
    items: [adminMailCenterNavItem],
    collapsible: true,
    defaultCollapsed: true,
  });

  return groups;
}

/** @deprecated użyj navForRole */
export const adminNav = navForRole("admin");
export const salesNav = navForRole("sales");

export function pageTitle(pathname: string): string {
  if (pathname.includes("/nieaktywni")) return "Nieaktywni dostawcy";
  if (pathname.startsWith("/admin/dostawcy") || pathname.startsWith("/zakupy/dostawcy")) {
    return "Karty dostawców";
  }
  if (pathname.startsWith("/admin/urlopy") || pathname.startsWith("/zakupy/urlopy")) {
    return "Urlopy dostawców";
  }
  if (pathname.startsWith("/zakupy/gadki")) return "Magazyn Gądki";
  if (pathname.startsWith("/zakupy/odprawy")) return "Odprawy celne";
  if (pathname.startsWith("/zakupy/szacunek")) return "Kreator ZD";
  if (pathname.startsWith("/zakupy/braki")) return "Braki i zamówienia";
  if (pathname.startsWith("/zakupy/cenniki")) return "Cenniki";
  if (pathname.startsWith("/zakupy/automat")) return "Automat ZD";
  if (pathname.startsWith("/serwis/zamienniki")) return "Sprzęt zastępczy";
  if (pathname.startsWith("/serwis/zlecenia")) return "Zlecenia serwisowe";
  if (pathname.startsWith("/serwis/modele")) return "Katalog części modeli";
  if (pathname === "/serwis" || pathname.startsWith("/serwis/")) return "Części serwisowe";
  if (pathname.startsWith("/zakupy/asystent")) return "Asystent";
  if (pathname.startsWith("/zakupy/raporty-ivoclar")) return "Raporty Ivoclar (przeniesione)";
  if (pathname === "/urlopy" || pathname.startsWith("/urlopy/")) {
    return "Urlopy działu";
  }
  if (pathname.startsWith("/lokalizacje/")) return "Terminy zamówień";
  if (pathname.startsWith("/zeby/przyjecie")) return "Przyjęcie";
  if (pathname.startsWith("/zeby/kolejka")) return "Do zamówienia";
  if (pathname.startsWith("/zeby/weryfikacja")) return "Weryfikacja list";
  if (pathname.startsWith("/zeby/historia")) return "Historia";
  if (pathname.startsWith("/zeby/braki")) return "Braki";
  if (pathname.startsWith("/zeby")) return "Do zamówienia";

  for (const role of ["admin", "zakupy", "zakupy_zeby", "magazyn", "sales", "sales_manager"] as const) {
    for (const g of navForRole(role)) {
      const hrefs = g.items.map((i) => i.href);
      const matches = g.items.filter((i) => isNavItemActive(pathname, i.href, hrefs));
      const hit = matches.sort((a, b) => b.href.length - a.href.length)[0];
      if (hit) return hit.label;
    }
  }
  if (pathname.startsWith("/zk")) return "ZK czekające";
  if (pathname.startsWith("/notatnik")) return "Notatnik";
  if (pathname.startsWith("/notatki")) return "Notatki";
  if (pathname.startsWith("/ustawienia")) return "Ustawienia";
  if (pathname.startsWith("/zespol")) {
    if (pathname.startsWith("/zespol/handlowcy")) return "Handlowcy";
    if (pathname.startsWith("/zespol/grupy")) return "Grupy";
    if (pathname.startsWith("/zespol/urlopy")) return "Urlopy";
    return "Podgląd zespołu";
  }
  if (pathname.startsWith("/admin")) {
    if (pathname.startsWith("/admin/uzytkownicy")) return "Konta";
    if (pathname.startsWith("/admin/zgloszenia")) return "Zgłoszenia";
    if (pathname.startsWith("/admin/handlowcy")) return "Handlowcy";
    if (pathname.startsWith("/admin/wysylki")) return "Wysyłki OnTime";
    if (pathname.startsWith("/admin/zk-z-maila")) return "ZK z maila: nauka";
    if (pathname.startsWith("/admin/mail")) return "Wysyłki Ivoclar";
    if (pathname.startsWith("/admin/produkty/zeby")) return "Produkty zębne";
    if (pathname.startsWith("/admin/produkty")) return "Katalog produktów";
    return "Administracja";
  }
  if (pathname === "/login") return "Logowanie";
  return "OnTime";
}

export function sidebarSubtitle(role: UserRole): string {
  return ROLE_LABELS[role];
}
