import {
  IconAlertCircle,
  IconArchive,
  IconBuilding,
  IconCalendar,
  IconCalendarRange,
  IconChartTrend,
  IconClipboardList,
  IconClipboardPen,
  IconFilePlus,
  IconGlobe,
  IconInbox,
  IconLayers,
  IconLayoutPanel,
  IconMagazynGadki,
  IconMail,
  IconMessageSquare,
  IconNotepad,
  IconPackage,
  IconPackageCheck,
  IconPhone,
  IconPlusCircle,
  IconTooth,
  IconSettings,
  IconSun,
  IconTruck,
  IconUserCog,
  IconUserGroup,
  IconUsers,
  IconWarehouse,
  type StrokeIconProps,
} from "@/components/icons/StrokeIcons";
import type { NavIconKey, NavTone } from "@/lib/nav";
import { navIcon3dSrc } from "@/lib/nav-icons-3d";
import { cn } from "@/lib/cn";

export type { NavIconKey } from "@/lib/nav";

const NAV_ICON_BY_KEY: Record<
  NavIconKey,
  (props: StrokeIconProps) => React.ReactElement
> = {
  dailyPanel: IconLayoutPanel,
  verification: IconClipboardPen,
  warehouse: IconWarehouse,
  magazynGadki: IconMagazynGadki,
  history: IconArchive,
  suppliers: IconBuilding,
  schedule: IconCalendarRange,
  vacation: IconSun,
  groupOrder: IconLayers,
  admin: IconSettings,
  bugReport: IconMessageSquare,
  catalog: IconPackage,
  myOrders: IconClipboardList,
  newRequest: IconPlusCircle,
  plan: IconCalendar,
  notepad: IconNotepad,
  clientZk: IconPackageCheck,
  board: IconInbox,
  team: IconUsers,
  teamAccounts: IconUserCog,
  teamGroups: IconUserGroup,
  teeth: IconTooth,
  chartTrend: IconChartTrend,
  phone: IconPhone,
  truck: IconTruck,
  zdCreator: IconFilePlus,
  stockWatch: IconAlertCircle,
  customs: IconGlobe,
  mail: IconMail,
  // Klucze dodane dla ilustracji 3D — w miejscach z ikoną liniową wyglądają jak dotąd.
  automat: IconChartTrend,
  assistant: IconMail,
  priceList: IconPackage,
  teethVerification: IconTooth,
  teethShortage: IconTooth,
  teethProducts: IconPackage,
  shipments: IconMail,
  mailLearning: IconMail,
  serviceOrders: IconClipboardPen,
  serviceParts: IconWarehouse,
  serviceLoaners: IconTruck,
  serviceModels: IconPackage,
};

const HREF_TO_NAV_ICON: Record<string, NavIconKey> = {
  "/podsumowanie": "dailyPanel",
  "/podsumowanie-miesieczne": "chartTrend",
  "/weryfikacja": "verification",
  "/kolejka": "warehouse",
  "/zakupy/gadki": "magazynGadki",
  "/zakupy/szacunek": "zdCreator",
  "/zakupy/braki": "stockWatch",
  "/zakupy/cenniki": "priceList",
  "/zakupy/asystent": "assistant",
  "/zakupy/automat": "automat",
  "/zakupy/odprawy": "customs",
  "/admin/wysylki": "shipments",
  "/admin/zk-z-maila": "mailLearning",
  "/admin/produkty/zeby": "teethProducts",
  "/zeby/kolejka": "teeth",
  "/zeby/weryfikacja": "teethVerification",
  "/zeby/braki": "teethShortage",
  "/admin/mail": "mail",
  "/dostawy": "schedule",
  "/historia": "history",
  "/zakupy/dostawcy": "suppliers",
  "/admin/dostawcy": "suppliers",
  "/lokalizacje/POLSKA": "schedule",
  "/zakupy/urlopy": "vacation",
  "/admin/urlopy": "vacation",
  "/zamowienia/nowe": "groupOrder",
  "/admin": "admin",
  "/admin/zgloszenia": "bugReport",
  "/admin/produkty": "catalog",
  "/moje": "myOrders",
  "/prosba": "newRequest",
  "/plan": "plan",
  "/notatnik": "notepad",
  "/zk": "clientZk",
  "/notatki": "notepad",
  "/tablica": "board",
  "/zakupy/tablica": "board",
  "/zespol": "team",
  "/zespol/handlowcy": "teamAccounts",
  "/zespol/grupy": "teamGroups",
  "/zespol/urlopy": "vacation",
  "/ustawienia": "admin",
  "/zeby": "teeth",
  "/kurierzy": "phone",
};

export function navIconKeyFromHref(href: string): NavIconKey {
  const path = href.split("?")[0]!;
  if (HREF_TO_NAV_ICON[path]) return HREF_TO_NAV_ICON[path]!;
  if (HREF_TO_NAV_ICON[href]) return HREF_TO_NAV_ICON[href]!;
  if (path.startsWith("/lokalizacje/")) return "schedule";
  if (path.startsWith("/admin/dostawcy") || path.startsWith("/admin/urlopy")) {
    return path.includes("/urlopy") ? "vacation" : "suppliers";
  }
  if (path.startsWith("/zespol/handlowcy")) return "teamAccounts";
  if (path.startsWith("/zespol/grupy")) return "teamGroups";
  if (path.startsWith("/zespol/urlopy")) return "vacation";
  if (path.startsWith("/zespol")) return "team";
  if (path.startsWith("/ustawienia")) return "admin";
  if (path.startsWith("/admin")) return "admin";
  return "dailyPanel";
}

/** Kolor kafelka ikony — semantyka jak w panelu dziennym i na stronach modułów. */
export function navIconTileClassForTone(tone: NavTone): string {
  // Ikony menu w jednym, neutralnym tonie (bez kolorowych kafelków).
  void tone;
  return "text-slate-500";
}

/** Aktywny kafelek — ten sam ton, lekko mocniejszy kontrast + ring. */
export function navIconTileActiveClassForTone(tone: NavTone): string {
  void tone;
  return "text-indigo-700";
}

/** @deprecated Użyj {@link navIconTileClassForTone} z tonem z NavItem. */
export function navIconTileIdleClass(key: NavIconKey): string {
  switch (key) {
    case "verification":
      return navIconTileClassForTone("amber");
    case "warehouse":
    case "magazynGadki":
      return navIconTileClassForTone("emerald");
    case "suppliers":
    case "schedule":
    case "vacation":
      return navIconTileClassForTone("sky");
    case "history":
    case "groupOrder":
      return navIconTileClassForTone("slate");
    case "admin":
    case "bugReport":
    case "catalog":
      return navIconTileClassForTone("violet");
    default:
      return navIconTileClassForTone("indigo");
  }
}

/**
 * Kafel menu z ilustracją 3D (`public/nav-icons/<klucz>.png`, 96×96).
 * Tylko nawigacja: menu boczne (też zwinięte), dolny pasek i „Więcej” na telefonie.
 * Wszędzie indziej zostaje liniowa `NavIcon` (DESIGN.md → Ikony).
 * Biały kafel jest biały w obu motywach — ilustracja ma białe tło (klasa `.nav-icon-tile` w globals.css).
 */
const NAV_ICON_TILE_SIZE_CLASS = {
  24: "h-6 w-6",
  28: "h-7 w-7",
  32: "h-8 w-8",
} as const;

export function NavIconTile({
  navKey,
  size = 28,
  active = false,
  className,
}: {
  navKey: NavIconKey;
  /** Bok kafla: 24 (pozycja wcięta), 28 (menu, dolny pasek), 32 („Więcej”). Ilustracja zajmuje ok. 84%. */
  size?: keyof typeof NAV_ICON_TILE_SIZE_CLASS;
  active?: boolean;
  className?: string;
}) {
  const art = Math.round(size * 0.84);
  return (
    <span
      className={cn("nav-icon-tile", NAV_ICON_TILE_SIZE_CLASS[size], className)}
      data-active={active ? "" : undefined}
      aria-hidden
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- mała statyczna ilustracja z /public; optymalizator Next tu nic nie da */}
      <img
        src={navIcon3dSrc(navKey)}
        alt=""
        width={art}
        height={art}
        decoding="async"
        draggable={false}
      />
    </span>
  );
}

export function NavIcon({
  href,
  navKey,
  className,
  size = 20,
}: {
  href?: string;
  navKey?: NavIconKey;
  className?: string;
  size?: number;
}) {
  const key = navKey ?? (href ? navIconKeyFromHref(href) : "dailyPanel");
  const Icon = NAV_ICON_BY_KEY[key];
  return <Icon className={className} size={size} />;
}
