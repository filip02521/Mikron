import type { IndividualOrder } from "@/types/database";
import { parseOrderQuantity } from "@/lib/orders/individual";
import { normalizeSalesClientName } from "@/lib/orders/sales-client-label";
import { normalizeProcurementCancelNote } from "@/lib/orders/procurement-cancel-note";
import { normalizeSalesRequestNote } from "@/lib/orders/sales-request-note";
import type {
  SalesDeliveryNotificationItem,
  SalesInformacjaNotificationItem,
  SalesProcurementCancelNotificationItem,
  SalesRequestNoteUpdateNotificationItem,
} from "@/lib/email/sales-notification-types";

type OrderForEmail = Pick<
  IndividualOrder,
  | "products"
  | "symbol"
  | "sales_client_name"
  | "quantity"
  | "delivered_quantity"
  | "status"
  | "procurement_cancel_note"
  | "sales_request_note"
  | "is_teeth"
> & {
  /** ID prośby — do linku „otwórz tę pozycję” w mailu. */
  id?: string | null;
  supplier?: { name?: string } | null;
};

function orderIdOrUndefined(order: OrderForEmail): string | undefined {
  const id = order.id?.trim();
  return id ? id : undefined;
}

function supplierName(order: OrderForEmail): string {
  return order.supplier?.name?.trim() || "Dostawca";
}

function symbolOrNull(symbol: string): string | null {
  const s = symbol?.trim();
  if (!s || s === "-") return null;
  return s;
}

function clientOrNull(order: OrderForEmail): string | null {
  return normalizeSalesClientName(order.sales_client_name);
}

function parseDeliveredQty(value: string | undefined): number | null {
  if (!value || value === "-") return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function productsLabel(products: string): string {
  const t = products.trim();
  return t || "-";
}

/** Pozycja zamówienia po zapisie realizacji (pełna lub częściowa dostawa). */
export function buildDeliveryNotificationItem(
  order: OrderForEmail,
  opts?: { deliveredQuantity?: string }
): SalesDeliveryNotificationItem {
  const orderedQty = parseOrderQuantity(order.quantity);
  const deliveredRaw = opts?.deliveredQuantity ?? order.delivered_quantity;
  const deliveredQty = parseDeliveredQty(deliveredRaw);

  const deliveryKind: "complete" | "partial" =
    order.status === "Czesciowo_zrealizowane" ||
    (orderedQty != null &&
      deliveredQty != null &&
      deliveredQty > 0 &&
      deliveredQty < orderedQty)
      ? "partial"
      : "complete";

  return {
    kind: "delivery",
    orderId: orderIdOrUndefined(order),
    supplierName: supplierName(order),
    products: productsLabel(order.products),
    symbol: symbolOrNull(order.symbol),
    clientName: clientOrNull(order),
    orderedQty,
    deliveredQty,
    deliveryKind,
    isTeeth: Boolean(order.is_teeth),
  };
}

/** Pozycja informacyjna — towar jest na magazynie. */
export function buildInformacjaNotificationItem(
  order: OrderForEmail,
  options?: { arrivedSource?: "manual" | "stock_auto" }
): SalesInformacjaNotificationItem {
  return {
    kind: "informacja",
    orderId: orderIdOrUndefined(order),
    supplierName: supplierName(order),
    products: productsLabel(order.products),
    symbol: symbolOrNull(order.symbol),
    clientName: clientOrNull(order),
    arrivedSource: options?.arrivedSource ?? "manual",
  };
}

/** Anulowanie prośby przez dział zakupów — z opcjonalną wiadomością. */
export function buildProcurementCancelNotificationItem(
  order: OrderForEmail
): SalesProcurementCancelNotificationItem {
  return {
    kind: "procurement_cancel",
    orderId: orderIdOrUndefined(order),
    supplierName: supplierName(order),
    products: productsLabel(order.products),
    symbol: symbolOrNull(order.symbol),
    clientName: clientOrNull(order),
    procurementCancelNote: normalizeProcurementCancelNote(order.procurement_cancel_note),
  };
}

/** Zmiana uwag przy prośbie przez dział zakupów. */
export function buildRequestNoteUpdateNotificationItem(
  order: OrderForEmail
): SalesRequestNoteUpdateNotificationItem {
  return {
    kind: "request_note_update",
    orderId: orderIdOrUndefined(order),
    supplierName: supplierName(order),
    products: productsLabel(order.products),
    symbol: symbolOrNull(order.symbol),
    clientName: clientOrNull(order),
    requestNote: normalizeSalesRequestNote(order.sales_request_note),
  };
}
