import type { SupabaseClient } from "@/lib/db/admin";
import { zdFulfillmentBackorderColumnReady } from "@/lib/supabase/schema-check";

/** Select prośby do powiązań ZK z kolumną ZD „braki”, gdy migracja 219 już jest (przed nią — bez). */
export async function zkLinkableOrderSelect(supabase: SupabaseClient): Promise<string> {
  return (await zdFulfillmentBackorderColumnReady(supabase))
    ? `${ZK_LINKABLE_ORDER_SELECT}, zd_fulfillment_backorder_of`
    : ZK_LINKABLE_ORDER_SELECT;
}

/** Wspólny select pól prośby do powiązań ZK (notatnik, zamykanie sprawy). */
export const ZK_LINKABLE_ORDER_SELECT =
  "id, sales_person_id, sales_client_name, sales_client_kh_id, source_zk_watch_id, source_zk_number, subiekt_tw_id, symbol, products, mikran_code, quantity, delivered_quantity, status, request_kind, is_teeth, informacja_stock_out_reorder, ordered_at, action_at, delivery_at, zd_fulfillment_deadline, zd_fulfillment_previous_deadline, zd_fulfillment_deadline_changed_at, zd_fulfillment_deadline_change_seen_at, sales_acknowledged_at, sales_cancelled_at, sales_request_note";

/** Select dla zamówień zębowych w ZK — rozszerzenie o teeth_ordered_at i teeth_delivery_date. */
export const ZK_TEETH_ORDER_SELECT =
  "id, sales_person_id, sales_client_name, sales_client_kh_id, source_zk_watch_id, source_zk_number, subiekt_tw_id, symbol, products, mikran_code, quantity, delivered_quantity, status, request_kind, is_teeth, informacja_stock_out_reorder, teeth_ordered_at, teeth_delivery_date, ordered_at, action_at, delivery_at, zd_fulfillment_deadline, zd_fulfillment_previous_deadline, zd_fulfillment_deadline_changed_at, zd_fulfillment_deadline_change_seen_at, sales_acknowledged_at, sales_cancelled_at, sales_request_note";

/** Prośby potencjalnie wymagające potwierdzenia w /moje + anulowane powiązane z ZK (do podglądu "Wcześniejsze prośby"). */
export const ZK_PENDING_ACK_OR_FILTER =
  "sales_cancelled_at.is.null,sales_acknowledged_at.is.null,and(zd_fulfillment_deadline_changed_at.not.is.null,zd_fulfillment_deadline_change_seen_at.is.null),and(status.eq.Anulowane,or(source_zk_watch_id.not.is.null,source_zk_number.not.is.null))";
