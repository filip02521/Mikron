/**
 * Jeden stan wiersza ZK (/zk): to, co handlowiec ma zrobić albo na co czeka, w jednym miejscu wiersza.
 *
 * Wcześniej stan był rozrzucony po trzech miejscach (odznaka przy numerze, kilka odznak w „Pozycjach”, tekst
 * przycisku), więc oko musiało przeczytać cały wiersz, żeby wiedzieć, co z nim zrobić. Teraz sygnały z
 * `deriveZkWatchRowAttention` i pokrycia prośbami dają jeden wynik o stałym miejscu, kolorze i ikonie —
 * wiersze da się przejrzeć wzrokiem w dół jednej kolumny.
 *
 * Kolejność ważności: najpierw to, co kończy sprawę (zamknięcie), potem towar gotowy dla klienta (regał,
 * dostępność), potem praca handlowca (prośba, przypomnienie, nowe pozycje), na końcu czekanie na dostawę.
 */

import {
  MY_ORDER_HISTORY_ESTIMATE_OVERDUE_SHORT_LABEL,
  type DeliveryDateMetaDisplay,
} from "@/lib/orders/delivery-date-meta-label";
import type { ZkWatchRowAttention } from "./zk-watch-row-attention";

export type ZkWatchRowStatusKind =
  | "close"
  | "regal"
  | "available"
  | "prosba"
  | "follow_up"
  | "new_lines"
  | "delivery"
  | "delivery_overdue"
  | "delivery_unknown"
  | "informacja_pending"
  | "new_zk";

export type ZkWatchRowStatusTone = "success" | "info" | "warning" | "danger" | "default";
export type ZkWatchRowStatusIcon = "check" | "shelf" | "plus" | "bell" | "spark" | "truck" | "clock";

export type ZkWatchRowStatus = {
  kind: ZkWatchRowStatusKind;
  tone: ZkWatchRowStatusTone;
  icon: ZkWatchRowStatusIcon;
  /** Najwyżej trzy słowa, bez zdania. */
  label: string;
  /** Pełne wyjaśnienie (podpowiedź i czytnik ekranu). */
  title: string;
  /** Stan wymaga ruchu handlowca — wiersz należy do „Do zrobienia”. */
  needsAction: boolean;
};

/** Termin jednej otwartej prośby ZK — z `buildZkWatchOpenProsbaPreviewEntries` (to samo co okno pozycji). */
export type ZkWatchRowDelivery = {
  display: DeliveryDateMetaDisplay | null;
  /** `zd` = termin z ZD, `default` = szacunek z historii, `pending` = jeszcze bez terminu, `overdue` = minął. */
  tone: "zd" | "default" | "pending" | "overdue";
  /** Prośba informacyjna (pytanie o dostępność) — bez terminu dostawy z natury, nie wchodzi do terminu ZK. */
  informacja?: boolean;
};

const DATE_IN_TITLE = /(\d{2})\.(\d{2})\.(\d{4})/;
const DAY_MONTH = /(\d{2})\.(\d{2})(?!\.\d)/;

/**
 * Data terminu do porównań (RRRR-MM-DD). Termin z ZD ma rok w podpowiedzi; szacunek z historii („Wt 22.12”)
 * ma tylko dzień i miesiąc — wtedy najbliższa taka data od dziś (szacunek po terminie ma osobną etykietę).
 */
function dateKeyOf(display: DeliveryDateMetaDisplay, todayKey: string): string | null {
  const full = DATE_IN_TITLE.exec(display.title) ?? DATE_IN_TITLE.exec(display.detailLabel ?? "") ?? DATE_IN_TITLE.exec(display.primaryLabel);
  if (full) return `${full[3]}-${full[2]}-${full[1]}`;
  const dm = DAY_MONTH.exec(display.primaryLabel) ?? DAY_MONTH.exec(display.title);
  if (!dm) return null;
  const year = Number(todayKey.slice(0, 4));
  const key = `${year}-${dm[2]}-${dm[1]}`;
  return key >= todayKey ? key : `${year + 1}-${dm[2]}-${dm[1]}`;
}

/**
 * Stan dostawy dla wiersza z kilkoma prośbami: termin, kiedy klient dostanie całość (najpóźniejszy znany),
 * jak na /moje. Brak terminu przy którejkolwiek prośbie = całość bez terminu; którykolwiek po terminie = po terminie.
 */
export function deriveZkWatchRowDeliveryStatus(
  all: ZkWatchRowDelivery[],
  todayKey: string = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" })
): ZkWatchRowStatus | null {
  if (!all.length) return null;
  const deliveries = all.filter((d) => !d.informacja);
  if (!deliveries.length) {
    return {
      kind: "informacja_pending",
      tone: "default",
      icon: "clock",
      label: "Czeka na odpowiedź",
      title: "Pytanie o dostępność w dziale zakupów - bez terminu dostawy, czekasz na odpowiedź",
      needsAction: false,
    };
  }
  // Minięty szacunek z historii to „Brak terminu” (tak mówi okno pozycji i /moje), nie „Po terminie”:
  // dostawca nic nie obiecał. Czerwone „Po terminie” tylko dla miniętego terminu z ZD.
  const historyOverdue = (d: ZkWatchRowDelivery) => d.display?.primaryLabel === MY_ORDER_HISTORY_ESTIMATE_OVERDUE_SHORT_LABEL;
  const overdue = deliveries.find((d) => (d.tone === "overdue" || d.display?.overdue) && !historyOverdue(d));
  if (overdue) {
    return {
      kind: "delivery_overdue",
      tone: "danger",
      icon: "truck",
      label: "Po terminie",
      title: overdue.display?.title ?? "Termin dostawy minął - zapytaj dział zakupów",
      needsAction: false,
    };
  }
  const dated = deliveries
    .filter((d) => d.tone !== "pending" && d.display && !d.display.overdue)
    .map((d) => ({ d, key: dateKeyOf(d.display!, todayKey) }))
    .filter((x): x is { d: ZkWatchRowDelivery; key: string } => Boolean(x.key));
  if (dated.length < deliveries.length) {
    const missing = deliveries.length - dated.length;
    return {
      kind: "delivery_unknown",
      tone: "default",
      icon: "truck",
      label: "Bez terminu",
      title:
        deliveries.length > 1
          ? `${missing} z ${deliveries.length} próśb bez terminu dostawy - dział zakupów poda datę`
          : "Prośba bez terminu dostawy - dział zakupów poda datę",
      needsAction: false,
    };
  }
  const latest = dated.sort((a, b) => b.key.localeCompare(a.key))[0]!;
  const estimate = latest.d.tone === "default";
  return {
    kind: "delivery",
    tone: "default",
    icon: "truck",
    // „≈” = szacunek z historii dostawcy, bez znaku = termin z ZD (jak „≈ szacunek / z ZD” na /moje).
    label: `${estimate ? "≈ " : ""}${latest.d.display!.primaryLabel}`,
    title: `${estimate ? "Szacunek z historii dostaw" : "Planowana dostawa z ZD"}: ${latest.d.display!.title}${
      deliveries.length > 1 ? ` · najpóźniejsza z ${deliveries.length} próśb` : ""
    }`,
    needsAction: false,
  };
}

export function deriveZkWatchRowStatus(input: {
  archived?: boolean;
  /** Główna uwaga wiersza z `deriveZkWatchRowAttention`. */
  attention: ZkWatchRowAttention | null;
  /** Przypomnienie po terminie (`deriveZkWatchFollowUpDueBadge`) — osobno, bo uwaga może być ważniejsza. */
  followUpDue: ZkWatchRowAttention | null;
  /** Pozycje bez żadnej prośby. */
  uncoveredCount: number;
  /** Otwarte prośby tego ZK z terminami. */
  deliveries: ZkWatchRowDelivery[];
}): ZkWatchRowStatus | null {
  if (input.archived) return null;
  const a = input.attention;
  if (a?.kind === "ready_to_close") {
    return { kind: "close", tone: "success", icon: "check", label: "Do zamknięcia", title: a.title ?? a.label, needsAction: true };
  }
  if (a?.kind === "regal_new" || a?.kind === "regal_waiting") {
    return { kind: "regal", tone: "info", icon: "shelf", label: a.label, title: a.title ?? a.label, needsAction: true };
  }
  if (a?.kind === "informacja_ready") {
    return { kind: "available", tone: "info", icon: "check", label: "Dostępne", title: a.title ?? a.label, needsAction: true };
  }
  if (input.uncoveredCount > 0) {
    return {
      kind: "prosba",
      tone: "warning",
      icon: "plus",
      label: input.uncoveredCount === 1 ? "Do prośby" : `Do prośby (${input.uncoveredCount})`,
      title: `${input.uncoveredCount} ${input.uncoveredCount === 1 ? "pozycja" : "pozycje"} bez prośby do działu zakupów`,
      needsAction: true,
    };
  }
  const follow = a?.kind === "follow_up_due" ? a : input.followUpDue;
  if (follow) {
    return { kind: "follow_up", tone: "warning", icon: "bell", label: "Przypomnienie", title: follow.title ?? follow.label, needsAction: true };
  }
  if (a?.kind === "new_lines") {
    return { kind: "new_lines", tone: "warning", icon: "spark", label: "Nowe pozycje", title: a.title ?? a.label, needsAction: true };
  }
  const delivery = deriveZkWatchRowDeliveryStatus(input.deliveries);
  if (delivery) return delivery;
  if (a?.kind === "newly_added") {
    return { kind: "new_zk", tone: "info", icon: "spark", label: "Nowe ZK", title: a.title ?? a.label, needsAction: false };
  }
  return null;
}

/** Kolejność w grupie „Do zrobienia”: najpierw to, co kończy sprawę, potem praca. Stabilna w obrębie stanu. */
export const ZK_ROW_STATUS_ORDER: ZkWatchRowStatusKind[] = [
  "close",
  "regal",
  "available",
  "prosba",
  "follow_up",
  "new_lines",
  "delivery_overdue",
  "delivery_unknown",
  "delivery",
  "informacja_pending",
  "new_zk",
];

export function zkRowStatusRank(status: ZkWatchRowStatus | null): number {
  const i = status ? ZK_ROW_STATUS_ORDER.indexOf(status.kind) : -1;
  return i < 0 ? ZK_ROW_STATUS_ORDER.length : i;
}

/** Przewodnik „Co znaczą statusy?” — te same odznaki co w wierszu, każda z jednym zdaniem: co zrobić. */
export const ZK_ROW_STATUS_GUIDE: Array<{ status: Pick<ZkWatchRowStatus, "kind" | "tone" | "icon" | "label" | "title">; hint: string }> = [
  { status: { kind: "close", tone: "success", icon: "check", label: "Do zamknięcia", title: "" }, hint: "Wszystko odhaczone albo zrealizowane w Subiekcie - zamknij ZK." },
  { status: { kind: "regal", tone: "info", icon: "shelf", label: "Czeka na odbiór", title: "" }, hint: "Towar leży na regale - potwierdź odbiór w Moje zamówienia." },
  { status: { kind: "available", tone: "info", icon: "check", label: "Dostępne", title: "" }, hint: "Magazyn potwierdził dostępność - daj znać klientowi." },
  { status: { kind: "prosba", tone: "warning", icon: "plus", label: "Do prośby", title: "" }, hint: "Pozycje bez prośby do działu zakupów - zgłoś prośbę." },
  { status: { kind: "follow_up", tone: "warning", icon: "bell", label: "Przypomnienie", title: "" }, hint: "Minął termin Twojego przypomnienia." },
  { status: { kind: "new_lines", tone: "warning", icon: "spark", label: "Nowe pozycje", title: "" }, hint: "W Subiekcie doszły pozycje do tego ZK - sprawdź, czy potrzebują prośby." },
  { status: { kind: "delivery", tone: "default", icon: "truck", label: "Pt 04.12", title: "" }, hint: "Planowana dostawa z ZD; przy kilku prośbach najpóźniejsza. „≈” przed datą = szacunek z historii dostawcy." },
  { status: { kind: "delivery_unknown", tone: "default", icon: "truck", label: "Bez terminu", title: "" }, hint: "Prośba jeszcze bez terminu - dział zakupów poda datę." },
  { status: { kind: "delivery_overdue", tone: "danger", icon: "truck", label: "Po terminie", title: "" }, hint: "Termin dostawy minął - zapytaj dział zakupów." },
  { status: { kind: "informacja_pending", tone: "default", icon: "clock", label: "Czeka na odpowiedź", title: "" }, hint: "Pytanie o dostępność czeka w dziale zakupów na odpowiedź." },
  { status: { kind: "new_zk", tone: "info", icon: "spark", label: "Nowe ZK", title: "" }, hint: "ZK dopiero co dodane na listę." },
];
