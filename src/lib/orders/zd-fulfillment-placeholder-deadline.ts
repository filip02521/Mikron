import { PROCUREMENT_TEAM_LABEL_TITLE } from "@/lib/orders/procurement-copy";
import {
  buildDeliveryDateMetaDisplay,
  type DeliveryDateMetaDisplay,
} from "@/lib/orders/delivery-date-meta-label";
import { formatDateString, parseDateOnly, toDateOnly } from "@/lib/orders/dates";
import { orderPlacementAt } from "@/lib/orders/order-timing";
import type { IndividualOrder } from "@/types/database";

/** Krótka etykieta na karcie /moje i w modalu ZK. */
export const ZD_FULFILLMENT_PLACEHOLDER_PRIMARY_LABEL = "Ustalamy termin dostawy";

/** Drugi wiersz meta na karcie /moje — mieści się w ~46% szerokości wiersza. */
export const ZD_FULFILLMENT_PLACEHOLDER_DETAIL = "Potwierdzanie terminu";

/** Jedna fraza w meta prośby (modal ZK) i timingLabel na /moje. */
export const ZD_FULFILLMENT_PLACEHOLDER_ZK_META = "Ustalamy termin dostawy";

export const ZD_FULFILLMENT_PLACEHOLDER_TITLE =
  `Zamówienie złożone u dostawcy - data w ZD to tymczasowy zapis z dnia złożenia. ${PROCUREMENT_TEAM_LABEL_TITLE} zaktualizuje termin po odpowiedzi dostawcy.`;

export const ZD_FULFILLMENT_PLACEHOLDER_BADGE = "Czekamy na termin";

export const ZD_FULFILLMENT_PLACEHOLDER_TIMING_LABEL = "Ustalamy termin dostawy";

export function normalizeOrderDateKey(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const parsed = parseDateOnly(value.trim().slice(0, 10));
  return parsed ? formatDateString(parsed) : null;
}

/** Termin ZD równy dniu złożenia zamówienia u dostawcy (bez sprawdzania changed_at). */
export function deadlineMatchesPlacementDay(
  deadline: string | null | undefined,
  placementAt: string | null | undefined
): boolean {
  const deadlineKey = normalizeOrderDateKey(deadline);
  const placementKey = normalizeOrderDateKey(placementAt);
  if (!deadlineKey || !placementKey) return false;
  return deadlineKey === placementKey;
}

/**
 * Termin ZD równy dniu złożenia zamówienia u dostawcy i bez późniejszej korekty —
 * typowy placeholder z Subiekta, nie realna data dostawy dla handlowca.
 */
export function isPlaceholderZdFulfillmentDeadline(input: {
  deadline: string | null | undefined;
  placementAt: string | null | undefined;
  deadlineChangedAt?: string | null;
}): boolean {
  if (input.deadlineChangedAt?.trim()) return false;
  return deadlineMatchesPlacementDay(input.deadline, input.placementAt);
}

export function resolvePlaceholderZdFulfillmentDeadlineFromOrder(
  order: Pick<
    IndividualOrder,
    | "zd_fulfillment_deadline"
    | "ordered_at"
    | "action_at"
    | "status"
    | "zd_fulfillment_deadline_changed_at"
  >
): boolean {
  return isPlaceholderZdFulfillmentDeadline({
    deadline: order.zd_fulfillment_deadline,
    placementAt: orderPlacementAt(order),
    deadlineChangedAt: order.zd_fulfillment_deadline_changed_at,
  });
}

/** ZD „braki”: dostawca nie przysłał towaru — termin z ZD przepisany z formularza, nie obietnica. */
export const ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL = "W brakach u dostawcy";
export const ZD_FULFILLMENT_BACKORDER_DETAIL = "Termin niepewny";

export function zdFulfillmentBackorderTitle(backorderOf: string): string {
  const from = backorderOf !== "ZD" ? ` z ${backorderOf}` : "";
  return `Dostawca nie przysłał tego towaru${from} - reszta czeka w brakach. Termin w ZD nie jest pewny; zapytaj zakupy, kiedy będzie.`;
}

export function buildPlaceholderZdDeliveryDateMetaDisplay(backorderOf?: string | null): DeliveryDateMetaDisplay {
  if (backorderOf) {
    return {
      primaryLabel: ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL,
      detailLabel: ZD_FULFILLMENT_BACKORDER_DETAIL,
      overdue: false,
      title: zdFulfillmentBackorderTitle(backorderOf),
    };
  }
  return {
    primaryLabel: ZD_FULFILLMENT_PLACEHOLDER_PRIMARY_LABEL,
    detailLabel: ZD_FULFILLMENT_PLACEHOLDER_DETAIL,
    overdue: false,
    title: ZD_FULFILLMENT_PLACEHOLDER_TITLE,
  };
}

/** Meta daty ZD — ukrywa placeholder „dziś = dzień zamówienia” przed korektą działu dostaw. */
export function buildZdDeliveryDateMetaDisplay(
  expectedDate: Date,
  options?: {
    todayDateKey?: string;
    placementAt?: string | null;
    deadlineChangedAt?: string | null;
    avgBusinessDays?: number | null;
    lowConfidence?: boolean;
  }
): DeliveryDateMetaDisplay {
  const targetKey = formatDateString(toDateOnly(expectedDate));
  if (
    isPlaceholderZdFulfillmentDeadline({
      deadline: targetKey,
      placementAt: options?.placementAt,
      deadlineChangedAt: options?.deadlineChangedAt,
    })
  ) {
    return buildPlaceholderZdDeliveryDateMetaDisplay();
  }
  return buildDeliveryDateMetaDisplay(expectedDate, options);
}
