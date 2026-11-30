import type { Metadata } from "next";
import { ONTIME_APP_DESCRIPTION, ONTIME_APP_NAME } from "@/lib/ui/ontime-brand";

/** Tytuł zakładki: „Moje zamówienia · OnTime”. */
export function pageMetadata(title: string, description?: string): Metadata {
  return {
    title,
    ...(description ? { description } : {}),
  };
}

export const PAGE_TITLES = {
  home: "Start",
  login: "Logowanie",
  entering: "Wejście do panelu",
  setup: "Konfiguracja",
  setPassword: "Ustaw hasło",
  moje: "Moje zamówienia",
  prosba: "Nowa prośba",
  plan: "Harmonogram",
  zk: "ZK czekające",
  zkZMaila: "Nowe ZK z maila",
  notatnik: "Notatnik",
  tablica: "Tablica",
  podsumowanie: "Panel dzienny",
  kolejka: "Przyjęcie towaru",
  zeby: "Panel zębów",
  dostawy: "Nadchodzące dostawy",
  weryfikacja: "Weryfikacja",
  historia: "Historia",
  notatki: "Notatki działu",
  noweZamowienia: "Nowe zamówienia",
  admin: "Administracja",
  adminUsers: "Konta użytkowników",
  adminSales: "Handlowcy",
  adminSuppliers: "Dostawcy",
  adminProducts: "Katalog produktów",
  adminTeethProducts: "Produkty zębne",
  adminVacations: "Urlopy",
  adminReports: "Zgłoszenia",
  adminZkMailShadow: "ZK z maila: nauka",
  adminMail: "Wysyłki Ivoclar",
  adminWysylki: "Wysyłki OnTime",
  procurementBoard: "Tablica",
  procurementSuppliers: "Dostawcy",
  procurementVacations: "Urlopy",
  magazynGadki: "Magazyn Gądki",
  zdEstimate: "Kreator ZD",
  stockWatch: "Braki i zamówienia",
  zdAutomat: "Automat ZD",
  assistant: "Asystent",
  customsClearance: "Odprawy celne",
  priceLists: "Cenniki",
  ivoclarReport: "Raporty Ivoclar (przeniesione)",
  inactiveSuppliers: "Nieaktywni dostawcy",
  team: "Zespół",
  teamSales: "Handlowcy zespołu",
  teamGroups: "Grupy handlowe",
  locations: "Lokalizacje",
  monthlySummary: "Podsumowanie miesiąca",
  carriers: "Kurierzy",
  serwis: "Części serwisowe",
  serwisZamienniki: "Sprzęt zastępczy",
  serwisZlecenia: "Zlecenia serwisowe",
  serwisModele: "Katalog modeli",
} as const;

export const PAGE_DESCRIPTIONS: Partial<Record<keyof typeof PAGE_TITLES, string>> = {
  moje: "Status Twoich próśb i odbiór dostaw - OnTime · Mikran",
  prosba: "Zgłoś prośbę o zamówienie lub informację o braku na stanie",
  tablica: ONTIME_APP_DESCRIPTION,
  podsumowanie: "Kolejka dnia, prośby handlowców i harmonogram dostawców",
  kolejka: "Przyjęcie towaru i kolejka realizacji magazynu",
  zeby: "Prośby handlowców na zęby syntetyczne - kolejka zamówień u dostawcy",
  dostawy: "Nadchodzące dostawy - terminy ZD i prognoza paczek",
  admin: "Konfiguracja systemu, użytkownicy i narzędzia serwisowe",
  adminMail: "Status i historia wysyłek Ivoclar (odczyt - bez sterowania z OnTime)",
  adminWysylki:
    "Podgląd transakcyjnych maili OnTime - dostawy, informacja o stanie, OTP, tablica",
  monthlySummary: "Statystyki miesięczne - handlowcy, dostawy i zakupy",
  carriers: "Numery telefonów i kontakty do kurierów - szybki dostęp z dziennika dostaw",
  magazynGadki: "Podgląd stałych ZK magazynu zewnętrznego Gądki",
  priceLists:
    "Cennik dostawcy do Subiekta - podgląd różnic, kontrola opakowań i VAT, zapis cen z weryfikacją",
  customsClearance:
    "Dane do odprawy celnej importu - opis PL, kod CN, VAT i deklaracje do maila dla agencji",
  zdAutomat: "Pulpit automatu ZD: rytm, backtest i KPI każdego dostawcy, klasy ABC/XYZ towarów",
  serwis: "Stany części z cechą Subiekta „Części serwisowe” i zgłoszone braki",
  serwisZamienniki: "Sprzęt zastępczy u klientów: licznik dni, terminy zwrotu i historia egzemplarzy",
  serwisZlecenia: "Sprzęt klientów w naprawie: statusy, pobrane części i RW",
  serwisModele: "Części, które zwykle idą do naprawy danego modelu, i okres jego gwarancji",
  stockWatch:
    "Proaktywne braki: czas do wyczerpania i lista „Do ZD” po dostawcach - liczona jak w Kreatorze ZD",
  assistant:
    "Raporty automatycznych kontroli: przegląd skrzynki i zgodność potwierdzeń OC z zamówieniami",
  zdEstimate:
    "Lista produktów do zamówienia u dostawcy - jak proces ręczny (sprzedaż, stan, otwarte ZD)",
  ivoclarReport:
    "Status wysyłek Ivoclar przeniesiony do Centrum maili - generowanie w OnTime Raporty",
  adminTeethProducts:
    "Lista towarów z wyłączoną kontrolą stanu magazynowego przy prośbach o zamówienie",
};

export function pageMetadataFor(
  key: keyof typeof PAGE_TITLES,
  overrides?: { title?: string; description?: string }
): Metadata {
  const title = overrides?.title ?? PAGE_TITLES[key];
  const description = overrides?.description ?? PAGE_DESCRIPTIONS[key];
  return pageMetadata(title, description);
}

export const defaultAppMetadata: Metadata = {
  title: {
    default: ONTIME_APP_NAME,
    template: `%s · ${ONTIME_APP_NAME}`,
  },
  description: ONTIME_APP_DESCRIPTION,
  applicationName: ONTIME_APP_NAME,
  /** Ikony: `app/icon.svg` + `app/apple-icon.tsx` (konwencja Next.js, dziedziczone przez wszystkie strony). */
};
