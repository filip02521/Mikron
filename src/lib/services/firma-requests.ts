import { fetchAllRows } from "@/lib/data/fetch-all-rows";
import { fetchSuppliersOnVacationNow, fetchSuppliersWithSchedules } from "@/lib/data/queries";
import { fetchZdProductPairs } from "@/lib/data/zd-product-pairs";
import { calculateBusinessDays, parseDateOnly } from "@/lib/orders/dates";
import { decideRequest, type RequestDecisionFacts, type RequestDecisionResult } from "@/lib/orders/firma-request-decision";
import { parseOrderQuantity } from "@/lib/orders/individual";
import { describeProcurementReadinessGaps } from "@/lib/orders/procurement-readiness";
import { PROCUREMENT_FLAG_SEED, type ProcurementFlagDefinition } from "@/lib/orders/procurement-request-flag";
import { activeOrderQuantity } from "@/lib/orders/sales-cancel";
import { isSupplierOrderOnDemand } from "@/lib/orders/supplier-on-demand";
import { ZD_HORIZON_DEFAULT_LEAD_DAYS } from "@/lib/orders/zd-order-horizon";
import { loadZdOrderHorizons } from "@/lib/orders/zd-order-horizon-load";
import { listStockWatchItems } from "@/lib/stock-watch/data";
import { supplierStockDays } from "@/lib/stock-watch/worker";
import { createAdminClient } from "@/lib/supabase/admin";
import { warsawNowParts } from "@/lib/time/warsaw";
import type { IndividualOrder } from "@/types/database";

const OPEN_STATUSES = ["Nowe", "Weryfikacja", "Zamowione", "Czesciowo_zrealizowane"] as const;

export async function openRequests(): Promise<IndividualOrder[]> {
  return fetchAllRows<IndividualOrder>(() =>
    createAdminClient()
      .from("individual_orders")
      .select("*, supplier:suppliers(*), sales_person:sales_people(*)")
      .in("status", [...OPEN_STATUSES])
      .is("sales_acknowledged_at", null)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
  );
}

export function mapRequest(o: IndividualOrder, flags: readonly ProcurementFlagDefinition[] = [], decision?: OpenRequestDecision) {
  return {
    id: o.id,
    dostawca: o.supplier?.name ?? null,
    handlowiec: o.sales_person?.name ?? null,
    rodzaj: o.request_kind === "informacja" ? (o.informacja_stock_out_reorder ? "zgłoszony brak na stanie" : "zapytanie o dostępność") : "zamówienie",
    zeby: Boolean(o.is_teeth),
    status: o.status,
    symbol: o.symbol,
    kodMikran: o.mikran_code ?? null,
    twId: o.subiekt_tw_id ?? null,
    produkt: o.products,
    /** Pierwotna ilość; `potrzeba` to to, co zostało po wycofaniu części. */
    ilosc: o.quantity,
    potrzeba: pieces(o),
    dostarczono: o.delivered_quantity,
    klient: o.sales_client_name ?? null,
    uwagi: o.sales_request_note ?? null,
    flagaZakupow: flagLabel(flags, o.procurement_flag),
    flagaOpis: o.procurement_flag_note ?? null,
    zlozono: o.created_at ?? null,
    zamowiono: o.ordered_at,
    jakZamowiono: o.already_ordered ? "towar był już zamówiony wcześniej" : o.ordered_at ? (o.order_type === "Glowne" ? "główne" : "uzupełniające") : null,
    zd: o.zd_fulfillment_dok_nr ?? null,
    terminZd: o.zd_fulfillment_deadline ?? null,
    /** Nowe ZD to braki z poprzedniego: jego termin jest niepewny. */
    brakiZZd: o.zd_fulfillment_backorder_of ?? null,
    zk: o.source_zk_number ?? null,
    wycofane: o.sales_cancelled_at ?? null,
    podpowiedz: decision ?? null,
  };
}

/** Stan towaru w sztukach; dla pary paczka i sztuka razem. */
export type ProductSupply = { available: number; incoming: number; velocityDaily: number };

export type OpenRequestDecision = RequestDecisionResult & {
  sztuk: number | null;
  zgloszonyBrak: boolean;
  /** Przybliżone dni dostawy: do porównania z tym, na kiedy klient potrzebuje towaru. */
  dostawaGdyTeraz: string;
  dostawaZGlownym: string | null;
};

const FLAG_MEANING: Record<string, RequestDecisionFacts["flag"]> = {
  [PROCUREMENT_FLAG_SEED.pilne]: "pilne",
  [PROCUREMENT_FLAG_SEED.doWyjasnienia]: "do wyjaśnienia",
  [PROCUREMENT_FLAG_SEED.czekaNaKlienta]: "czeka na klienta",
  [PROCUREMENT_FLAG_SEED.wstrzymane]: "wstrzymane",
  [PROCUREMENT_FLAG_SEED.doSprawdzenia]: "do sprawdzenia",
};

const addDays = (dateKey: string, days: number) => new Date(Date.parse(`${dateKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** Nazwa flagi z OnTime zamiast jej numeru. */
export const flagLabel = (defs: readonly ProcurementFlagDefinition[], id: string | null | undefined) =>
  id ? (defs.find((d) => d.id.toLowerCase() === id.toLowerCase())?.label ?? "flaga bez nazwy") : null;

/** Prośba czeka na decyzję zakupów: nowa albo do weryfikacji, bez zębów; informacja tylko jako zgłoszony brak albo skierowana do panelu. */
export function requestAwaitsDecision(o: IndividualOrder): boolean {
  if (o.is_teeth || !["Nowe", "Weryfikacja"].includes(o.status)) return false;
  return o.request_kind !== "informacja" || o.informacja_stock_out_reorder === true || o.informacja_queue_via_daily_panel === true;
}

const pieces = (o: IndividualOrder) => activeOrderQuantity(o) ?? (o.sales_cancelled_at ? 0 : null);
const duplicateKey = (o: IndividualOrder) =>
  [o.sales_person_id, o.sales_client_kh_id ?? o.sales_client_name?.trim().toLowerCase() ?? "", o.subiekt_tw_id ?? o.symbol.trim().toLowerCase(), pieces(o), o.request_kind].join("|");

/** Część bez bazy: rozdziela wolny towar między prośby od najstarszej i podpowiada decyzję. */
export function decideOpenRequests(input: {
  open: readonly IndividualOrder[];
  today: string;
  supply: ReadonlyMap<number, ProductSupply>;
  /** Sztuka z opakowania → opakowanie: jeden wspólny zapas. */
  packOfPiece: ReadonlyMap<number, number>;
  suppliers: ReadonlyMap<string, { nextOrderDate: string | null; leadDays: number; vacationUntil: string | null }>;
}): Map<string, OpenRequestDecision> {
  const out = new Map<string, OpenRequestDecision>();
  const poolId = (tw: number) => input.packOfPiece.get(tw) ?? tw;
  const outstanding = new Map<number, number>();
  const sorted = [...input.open].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
  for (const o of sorted) {
    if (!o.subiekt_tw_id || !["Zamowione", "Czesciowo_zrealizowane"].includes(o.status) || o.request_kind === "informacja") continue;
    const left = Math.max(0, (pieces(o) ?? 0) - (parseOrderQuantity(o.delivered_quantity ?? "") ?? 0));
    outstanding.set(poolId(o.subiekt_tw_id), (outstanding.get(poolId(o.subiekt_tw_id)) ?? 0) + left);
  }
  const pools = new Map<number, { stock: number; incoming: number }>();
  const seen = new Map<string, string>();
  for (const o of sorted) {
    const key = duplicateKey(o);
    const duplicateOf = seen.get(key) ?? null;
    if (!duplicateOf && pieces(o) !== 0) seen.set(key, o.id);
    if (!requestAwaitsDecision(o)) continue;
    const need = pieces(o);
    const tw = o.subiekt_tw_id ?? null;
    const supply = tw ? (input.supply.get(tw) ?? input.supply.get(poolId(tw))) : undefined;
    let pool = tw ? pools.get(poolId(tw)) : undefined;
    if (tw && supply && !pool) {
      // W drodze liczy się dopiero to, czego nie zabrały starsze zamówione prośby i rezerwacje ponad stan.
      pool = { stock: Math.max(0, supply.available), incoming: Math.max(0, supply.incoming + Math.min(0, supply.available) - (outstanding.get(poolId(tw)) ?? 0)) };
      pools.set(poolId(tw), pool);
    }
    const supplier = input.suppliers.get(o.supplier_id ?? "") ?? { nextOrderDate: null, leadDays: ZD_HORIZON_DEFAULT_LEAD_DAYS, vacationUntil: null };
    const next = supplier.nextOrderDate;
    const [from, to] = [parseDateOnly(input.today), parseDateOnly(next)];
    const decision = decideRequest({
      pieces: need,
      gaps: describeProcurementReadinessGaps(o),
      flag: FLAG_MEANING[o.procurement_flag?.toLowerCase() ?? ""] ?? null,
      stockOut: o.informacja_stock_out_reorder === true,
      duplicateOf,
      freeStock: pool ? pool.stock : null,
      freeIncoming: pool ? pool.incoming : null,
      coverDays: supply && supply.velocityDaily > 0 ? Math.max(0, supply.available + supply.incoming) / supply.velocityDaily : null,
      leadDays: supplier.leadDays,
      today: input.today,
      nextOrderDate: next,
      businessDaysToNextOrder: from && to ? calculateBusinessDays(from, to) : null,
      vacationUntil: supplier.vacationUntil,
    });
    if (decision.wynik === "nie zamawiaj" && !duplicateOf && pool && need) {
      const fromStock = Math.min(pool.stock, need);
      pool.stock -= fromStock;
      pool.incoming -= need - fromStock;
    }
    out.set(o.id, {
      ...decision,
      sztuk: need,
      zgloszonyBrak: o.informacja_stock_out_reorder === true,
      dostawaGdyTeraz: addDays(input.today, supplier.leadDays),
      dostawaZGlownym: next ? addDays(next > input.today ? next : input.today, supplier.leadDays) : null,
    });
  }
  return out;
}

/** Podpowiedzi do otwartych próśb z nocnej analizy; `fresh` zastępuje ją świeżym wynikiem Kreatora dla policzonych towarów. */
export async function loadOpenRequestDecisions(open: readonly IndividualOrder[], fresh?: ReadonlyMap<number, ProductSupply>) {
  const ids = [...new Set(open.filter(requestAwaitsDecision).map((o) => o.supplier_id).filter((id): id is string => Boolean(id)))];
  const today = warsawNowParts().dateKey;
  const [items, pairs, suppliers, vacations] = await Promise.all([
    listStockWatchItems(),
    fetchZdProductPairs(),
    ids.length ? fetchSuppliersWithSchedules(undefined, { activeOnly: false, supplierIds: ids }) : [],
    fetchSuppliersOnVacationNow(),
  ]);
  const horizons = await loadZdOrderHorizons({ suppliers, stockDaysBySupplierId: new Map(suppliers.map((s) => [s.id, supplierStockDays(s)])), todayKey: today });
  const supply = new Map<number, ProductSupply>(items.map((i) => [i.subiektTwId, { available: i.availableQty, incoming: i.openZdQty, velocityDaily: i.velocityDaily }]));
  for (const [tw, s] of fresh ?? []) supply.set(tw, s);
  return decideOpenRequests({
    open,
    today,
    supply,
    packOfPiece: new Map(pairs.map((p) => [p.pieceTwId, p.packTwId])),
    suppliers: new Map(
      suppliers.map((s) => [
        s.id,
        {
          nextOrderDate: isSupplierOrderOnDemand(s) ? null : (s.schedule?.computed_next_date?.slice(0, 10) ?? null),
          leadDays: horizons.get(s.id)?.leadDays ?? ZD_HORIZON_DEFAULT_LEAD_DAYS,
          vacationUntil: vacations[s.id]?.endDate ?? null,
        },
      ])
    ),
  });
}
