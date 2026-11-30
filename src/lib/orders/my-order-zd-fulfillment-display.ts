import { formatPlDate } from "@/lib/display-labels";
import { timingOverdueSuffix } from "@/lib/orders/timing-overdue";
import {
  parseDeliveryEstimateFromTimingLabel,
  resolveMyOrderHistoryDeliveryEstimate,
} from "@/lib/orders/delivery-date-meta-label";
import { formatDateString, parseDateOnly } from "@/lib/orders/dates";
import { isPastExpectedDate } from "@/lib/orders/delivery-eta";
import { parseMyOrderTimingLabel } from "@/lib/orders/my-order-delivery-timing-display";
import {
  classifyDeliveryUrgency,
  type DeliveryUrgency,
  type MyOrderDeliveryUrgency,
} from "@/lib/orders/my-order-delivery-urgency";
import type { MyOrderLine, MyOrderRow } from "@/lib/orders/my-order-presenter";
import type { MyOrderZdFulfillment, MyOrderZdFulfillmentSlot } from "@/lib/orders/my-order-sales-ui";
import {
  ZD_FULFILLMENT_PLACEHOLDER_TIMING_LABEL,
  ZD_FULFILLMENT_BACKORDER_DETAIL,
  ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL,
} from "@/lib/orders/zd-fulfillment-placeholder-deadline";
import {
  buildCollapsedZdPendingOnlyHint,
} from "@/lib/orders/my-order-zd-eta-copy";
import { todayInWarsaw } from "@/lib/time/warsaw";
import { polishPluralWord } from "@/lib/email/polish-plural";

const URGENCY_RANK: Record<DeliveryUrgency, number> = {
  overdue: 0,
  today: 1,
  tomorrow: 2,
  this_week: 3,
  later: 4,
  unknown: 5,
  pending: 6,
};

export const ZD_DELIVERY_META_CAPTION = "Planowana dostawa";

export function zdFulfillmentSlots(
  fulfillment: Pick<MyOrderZdFulfillment, "deadline" | "dokNr" | "slots">
): MyOrderZdFulfillmentSlot[] {
  if (fulfillment.slots?.length) return fulfillment.slots;
  return [{ deadline: fulfillment.deadline, dokNr: fulfillment.dokNr, count: 1 }];
}

export function zdFulfillmentHasMultipleSlots(fulfillment: MyOrderZdFulfillment): boolean {
  return (fulfillment.slots?.length ?? 0) > 1;
}

export function zdFulfillmentSlotKey(
  slot: Pick<MyOrderZdFulfillmentSlot, "deadline" | "dokNr">
): string {
  return `${slot.deadline}|${slot.dokNr}`;
}

export function zdFulfillmentPrimarySlot(
  fulfillment: Pick<MyOrderZdFulfillment, "deadline" | "dokNr" | "slots">
): MyOrderZdFulfillmentSlot {
  return zdFulfillmentSlots(fulfillment)[0]!;
}

export function lineMatchesZdSlot(
  line: Pick<MyOrderLine, "zdFulfillment">,
  slot: Pick<MyOrderZdFulfillmentSlot, "deadline" | "dokNr">
): boolean {
  const zd = line.zdFulfillment;
  if (!zd) return false;
  return zdFulfillmentSlotKey(zd) === zdFulfillmentSlotKey(slot);
}

export function productNamesForZdSlot(
  lines: Pick<MyOrderLine, "product" | "zdFulfillment">[],
  slot: Pick<MyOrderZdFulfillmentSlot, "deadline" | "dokNr">
): string[] {
  const names: string[] = [];
  for (const line of lines) {
    if (!lineMatchesZdSlot(line, slot)) continue;
    const name = line.product?.trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** Skrócona lista nazw produktów (np. „A i B”, „A, B i +2”). */
export function formatZdProductNameList(names: string[], maxShown = 2): string {
  if (!names.length) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} i ${names[1]}`;
  const head = names.slice(0, maxShown).join(", ");
  const rest = names.length - maxShown;
  return rest > 0 ? `${head} i +${rest}` : head;
}

/** Podpis pod terminem ZD na zwiniętej karcie z wieloma terminami. */
export function buildCollapsedZdMultiSlotHint(
  fulfillment: MyOrderZdFulfillment,
  lines: Pick<MyOrderLine, "product" | "zdFulfillment">[]
): string | null {
  if (!zdFulfillmentHasMultipleSlots(fulfillment)) return null;

  const slots = zdFulfillmentSlots(fulfillment);
  const primary = zdFulfillmentPrimarySlot(fulfillment);
  const primaryNames = formatZdProductNameList(productNamesForZdSlot(lines, primary));
  const extraSlots = slots.length - 1;
  const extraLabel =
    extraSlots === 1 ? "1 późniejszy termin" : `${extraSlots} późniejsze terminy`;

  if (primaryNames) {
    return `Najszybsza dostawa: ${primaryNames} - rozwiń po ${extraLabel}`;
  }
  return `${slots.length} terminy u dostawcy - rozwiń po szczegóły`;
}

type LineZdTermState = Pick<
  MyOrderLine,
  "zdFulfillment" | "zdEtaNoMatch" | "zdEtaPending" | "historyEstimateLabel"
>;

function polishPositionCount(n: number): string {
  return `${n} ${polishPluralWord(n, "pozycja", "pozycje", "pozycji")}`;
}

export { polishPositionCount as myOrderPositionCountLabel };

/** Pozycje grupy bez dopasowanego terminu ZD (sync lub oczekiwanie). */
export function linesWithoutZdTerm(lines: LineZdTermState[]): LineZdTermState[] {
  return lines.filter(
    (line) => !line.zdFulfillment && (line.zdEtaNoMatch || line.zdEtaPending)
  );
}

/** Podpis na zwiniętej karcie — część pozycji bez terminu ZD, szacunek z historii po rozwinięciu. */
export function buildCollapsedZdMixedNoMatchHint(lines: LineZdTermState[]): string | null {
  const withoutZd = linesWithoutZdTerm(lines);
  if (!withoutZd.length) return null;

  const pendingOnly = withoutZd.filter((line) => line.zdEtaPending);
  const withHistory = withoutZd.filter((line) => line.historyEstimateLabel?.trim());
  const countLabel = polishPositionCount(withoutZd.length);

  if (pendingOnly.length === withoutZd.length) {
    return buildCollapsedZdPendingOnlyHint(withoutZd.length);
  }
  if (withHistory.length) {
    return `${countLabel} bez terminu u dostawcy - rozwiń po szacunek z historii`;
  }
  return `${countLabel} bez terminu u dostawcy - rozwiń po szczegóły`;
}

/** Zwinięty wiersz / subline — tylko najwcześniejszy termin ZD. */
export function salesZdPrimarySlotTimingLabel(
  fulfillment: Pick<MyOrderZdFulfillment, "deadline" | "dokNr" | "slots" | "pendingConfirmation" | "backorderOf">,
  overdue: boolean
): string {
  if (fulfillment.pendingConfirmation) {
    return fulfillment.backorderOf
      ? `${ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL} · ${ZD_FULFILLMENT_BACKORDER_DETAIL.toLowerCase()}`
      : ZD_FULFILLMENT_PLACEHOLDER_TIMING_LABEL;
  }
  const primary = zdFulfillmentPrimarySlot(fulfillment);
  const overdueSuffix = timingOverdueSuffix(overdue);
  return `${formatPlDate(primary.deadline)} · ${primary.dokNr}${overdueSuffix}`;
}

export function zdFulfillmentCollapsedCaption(
  slotCount: number,
  options?: { overdue?: boolean }
): string {
  const base = options?.overdue ? "Termin u dostawcy" : ZD_DELIVERY_META_CAPTION;
  if (slotCount <= 1) return base;
  const n = slotCount;
  const word = polishPluralWord(n, "termin", "terminy", "terminów");
  return `${base} · ${n} ${word}`;
}

export function resolveZdFulfillmentUrgency(
  fulfillment: MyOrderZdFulfillment,
  at: Date = todayInWarsaw()
): MyOrderDeliveryUrgency {
  if (fulfillment.pendingConfirmation) {
    return classifyDeliveryUrgency(null, { pending: true });
  }
  const slots = zdFulfillmentSlots(fulfillment);
  let worst: MyOrderDeliveryUrgency = classifyDeliveryUrgency(null, { at });
  for (const slot of slots) {
    if (slot.pendingConfirmation) {
      const pending = classifyDeliveryUrgency(null, { pending: true });
      if (URGENCY_RANK[pending.urgency] < URGENCY_RANK[worst.urgency]) {
        worst = pending;
      }
      continue;
    }
    const next = classifyDeliveryUrgency(parseDateOnly(slot.deadline), { at });
    if (URGENCY_RANK[next.urgency] < URGENCY_RANK[worst.urgency]) {
      worst = next;
    }
  }
  return worst;
}

export function zdFulfillmentSlotsTooltip(slots: MyOrderZdFulfillmentSlot[]): string {
  return slots
    .map((slot) => {
      const date = formatPlDate(slot.deadline);
      const count = slot.count > 1 ? ` · ${slot.count} prod.` : "";
      return `${date} · ${slot.dokNr}${count}`;
    })
    .join("\n");
}

export function salesZdGroupTimingLabel(
  slots: MyOrderZdFulfillmentSlot[],
  overdue: boolean
): string {
  if (slots.length <= 1) {
    const slot = slots[0]!;
    const overdueSuffix = timingOverdueSuffix(overdue);
    return `${formatPlDate(slot.deadline)} · ${slot.dokNr}${overdueSuffix}`;
  }

  const sorted = [...slots].sort((a, b) => {
    const da = parseDateOnly(a.deadline);
    const db = parseDateOnly(b.deadline);
    if (da && db) return da.getTime() - db.getTime();
    return a.deadline.localeCompare(b.deadline);
  });
  const dates = sorted.map((s) => formatPlDate(s.deadline));
  const uniqueDates = [...new Set(dates)];
  const overdueSuffix = timingOverdueSuffix(overdue);

  if (uniqueDates.length === 1) {
    return `${uniqueDates[0]} · ${sorted.length} pozycje${overdueSuffix}`;
  }
  if (sorted.length === 2) {
    return `2 terminy: ${uniqueDates[0]} i ${uniqueDates[uniqueDates.length - 1]}${overdueSuffix}`;
  }
  return `${sorted.length} terminy: od ${uniqueDates[0]}${overdueSuffix}`;
}

export function zdFulfillmentGroupOverdue(slots: MyOrderZdFulfillmentSlot[]): boolean {
  return slots.some((slot) => {
    const d = parseDateOnly(slot.deadline);
    return d != null && isPastExpectedDate(d);
  });
}

function sameExpectedDeliveryDate(a: Date, b: Date): boolean {
  return formatDateString(a) === formatDateString(b);
}

/** Ten sam szacunek z historii co w sekcji „Informacje o dostawie” grupy. */
export function lineHistoryEstimateMatchesGroupTiming(
  row: Pick<MyOrderRow, "timingLabel" | "zdFulfillment" | "zdEtaPending" | "zdEtaNoMatch">,
  lineHistoryLabel: string | null | undefined
): boolean {
  const label = lineHistoryLabel?.trim();
  if (!label) return false;

  const lineParsed = parseDeliveryEstimateFromTimingLabel(label);
  if (!lineParsed.expectedDate) return false;

  const groupHistory = resolveMyOrderHistoryDeliveryEstimate(row);
  if (groupHistory?.parsed.expectedDate) {
    return sameExpectedDeliveryDate(lineParsed.expectedDate, groupHistory.parsed.expectedDate);
  }

  if (row.zdEtaPending && !row.zdFulfillment) {
    const raw = row.timingLabel?.trim();
    if (raw) {
      const { estimate } = parseMyOrderTimingLabel(raw);
      const pendingParsed = parseDeliveryEstimateFromTimingLabel(estimate);
      if (pendingParsed.expectedDate) {
        return sameExpectedDeliveryDate(lineParsed.expectedDate, pendingParsed.expectedDate);
      }
    }
  }

  return false;
}

/** Ukryj termin ZD na pozycji, gdy grupa już pokazuje ten sam termin w rozwinięciu. */
export function isLineZdDetailRedundantWithExpandedGroupTiming(
  row: Pick<
    MyOrderRow,
    "timingLabel" | "zdFulfillment" | "zdEtaPending" | "zdEtaNoMatch"
  >,
  line: LineZdTermState,
  showGroupExpandedTiming: boolean
): boolean {
  if (!showGroupExpandedTiming) return false;

  const groupZd = row.zdFulfillment;
  if (line.zdFulfillment && groupZd) {
    const slots = zdFulfillmentSlots(groupZd);
    return slots.some((slot) => lineMatchesZdSlot(line, slot));
  }

  if (
    groupZd &&
    (row.zdEtaNoMatch || row.zdEtaPending) &&
    !line.zdFulfillment &&
    (line.zdEtaNoMatch || line.zdEtaPending)
  ) {
    return false;
  }

  if (!line.zdFulfillment && line.zdEtaPending && row.zdEtaPending && !groupZd) {
    if (!line.historyEstimateLabel?.trim()) return true;
    return lineHistoryEstimateMatchesGroupTiming(row, line.historyEstimateLabel);
  }

  if (!line.zdFulfillment && line.zdEtaNoMatch && row.zdEtaNoMatch && !groupZd) {
    if (!line.historyEstimateLabel?.trim()) return true;
    return lineHistoryEstimateMatchesGroupTiming(row, line.historyEstimateLabel);
  }

  return false;
}
