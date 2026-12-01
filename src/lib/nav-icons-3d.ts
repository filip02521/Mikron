import type { NavIconKey } from "@/lib/nav";

/**
 * Ilustracje 3D pozycji menu: `public/nav-icons/<klucz>.png` (96×96, obiekt na białym tle,
 * kafel rysuje CSS `.nav-icon-tile`). Generowane lokalnie w ComfyUI (Z-Image Turbo) w jednym stylu:
 * „flat 3D clay”, Petrol #0f7380 + jasny Petrol, biel, szarość, beż kartonu.
 *
 * `Record<NavIconKey, …>` pilnuje w kompilacji, że nowy klucz menu dostaje ilustrację;
 * test `nav-icons-3d.test.ts` sprawdza, że plik istnieje.
 */
export const NAV_ICONS_3D: Record<NavIconKey, string> = {
  dailyPanel: "panel z kafelkami i wykresem",
  verification: "podkładka z ptaszkiem",
  warehouse: "paczka wjeżdżająca na tackę",
  magazynGadki: "budynek magazynu z bramą",
  history: "archiwum z zegarem",
  suppliers: "fabryka",
  schedule: "kalendarz z ciężarówką",
  vacation: "parasol i słońce",
  groupOrder: "stos paczek",
  admin: "koło zębate z kluczem",
  bugReport: "megafon",
  catalog: "otwarty katalog",
  myOrders: "lista na podkładce z paczką",
  newRequest: "dymek z plusem",
  plan: "kalendarz z zegarem",
  notepad: "notes z ołówkiem",
  clientZk: "paczka z naklejką klienta",
  board: "tablica korkowa z kartkami",
  team: "dwie osoby",
  teamAccounts: "identyfikator z kluczem",
  teamGroups: "trzy osoby",
  teeth: "ząb",
  chartTrend: "rosnący wykres",
  phone: "słuchawka telefonu",
  truck: "ciężarówka",
  zdCreator: "kartka z plusem",
  stockWatch: "pusta paczka z wykrzyknikiem",
  customs: "globus",
  mail: "koperta",
  automat: "koło zębate z błyskawicą",
  assistant: "robot",
  priceList: "metka z ceną",
  teethVerification: "ząb z lupą",
  teethShortage: "ząb z wykrzyknikiem",
  teethProducts: "ząb na pudełku",
  shipments: "koperta z papierowym samolotem",
  mailLearning: "koperta z żarówką",
  serviceOrders: "klucz i śrubokręt",
  serviceParts: "skrzynka z kołami zębatymi",
  serviceLoaners: "końcówka ze strzałką wymiany",
  serviceModels: "segregator z urządzeniem",
};

export function navIcon3dSrc(key: NavIconKey): string {
  return `/nav-icons/${key}.png`;
}
