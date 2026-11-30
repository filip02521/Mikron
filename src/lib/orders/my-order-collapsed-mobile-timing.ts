import { MY_ORDER_STATUS_TITLE } from "@/lib/orders/my-order-status-titles";
import type { MyOrderRow } from "@/lib/orders/my-order-presenter";
import {
  MY_ORDER_HISTORY_ESTIMATE_OVERDUE_LABEL,
  MY_ORDER_HISTORY_ESTIMATE_OVERDUE_SHORT_LABEL,
  resolveMyOrderHistoryDeliveryEstimate,
} from "@/lib/orders/delivery-date-meta-label";
import {
  buildZdDeliveryDateMetaDisplay,
  ZD_FULFILLMENT_BACKORDER_DETAIL,
  ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL,
  ZD_FULFILLMENT_PLACEHOLDER_PRIMARY_LABEL,
} from "@/lib/orders/zd-fulfillment-placeholder-deadline";
import { buildInformacjaTimingMetaDisplay } from "@/lib/orders/informacja-timing-meta";
import { shouldShowMyOrderCollapsedDeliveryTiming } from "@/lib/orders/my-order-delivery-timing-display";
import { parseDateOnly } from "@/lib/orders/dates";

/** Czytelna etykieta terminu na wąskim ekranie — spójna z meta po prawej na desktopie. */
export function formatCollapsedDeliveryTimingLabel(
  row: Pick<MyOrderRow, "kind" | "timingLabel" | "zdFulfillment">
): string | null {
  const zdDeadline = row.zdFulfillment?.deadline?.trim();
  if (zdDeadline) {
    if (row.zdFulfillment?.pendingConfirmation) {
      return row.zdFulfillment.backorderOf
        ? `${ZD_FULFILLMENT_BACKORDER_PRIMARY_LABEL} · ${ZD_FULFILLMENT_BACKORDER_DETAIL.toLowerCase()}`
        : ZD_FULFILLMENT_PLACEHOLDER_PRIMARY_LABEL;
    }
    const parsed = parseDateOnly(zdDeadline);
    if (parsed) {
      const display = buildZdDeliveryDateMetaDisplay(parsed);
      return display.detailLabel
        ? `${display.primaryLabel} · ${display.detailLabel}`
        : display.primaryLabel;
    }
  }

  const informacjaRaw = row.timingLabel?.trim();
  if (row.kind === "informacja" && informacjaRaw) {
    const informacja = buildInformacjaTimingMetaDisplay(informacjaRaw);
    if (informacja) {
      return `${informacja.caption} · ${informacja.dateLabel}`;
    }
  }

  const raw = row.timingLabel?.trim();
  if (!raw || /^E-mail\s/i.test(raw)) return null;

  const historyEstimate = resolveMyOrderHistoryDeliveryEstimate(row);
  if (!historyEstimate) return null;

  const display = historyEstimate.display;
  if (display.detailLabel && display.primaryLabel !== display.detailLabel) {
    return `${display.primaryLabel} · ${display.detailLabel}`;
  }
  return display.primaryLabel;
}

/** Termin u dostawcy na wąskim ekranie — gdy nie ma go jeszcze w subline. */
export function myOrderCollapsedMobileTiming(
  row: MyOrderRow,
  opts: {
    expanded: boolean;
    showProgress: boolean;
    collapsedSubline: string | null;
  }
): string | null {
  if (opts.expanded) return null;
  if (!opts.showProgress && !(row.kind === "informacja" && row.zdFulfillment)) return null;
  if (!shouldShowMyOrderCollapsedDeliveryTiming(row)) return null;

  const timing = formatCollapsedDeliveryTimingLabel(row);
  if (!timing) return null;

  const subline = opts.collapsedSubline?.trim();
  if (subline && (subline.includes(timing) || timing.includes(subline))) return null;
  // Krótkie „Brak terminu” powtarza pełne „Brak informacji o planowanej dostawie” z subline.
  if (
    subline &&
    timing === MY_ORDER_HISTORY_ESTIMATE_OVERDUE_SHORT_LABEL &&
    subline.includes(MY_ORDER_HISTORY_ESTIMATE_OVERDUE_LABEL)
  ) {
    return null;
  }

  const showTiming =
    row.headlineTone === "warning" ||
    row.headlineTone === "stock" ||
    (row.headlineTone === "info" && row.statusTitle === MY_ORDER_STATUS_TITLE.ordered) ||
    row.kind === "informacja";

  return showTiming ? timing : null;
}
