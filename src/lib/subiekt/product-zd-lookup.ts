import type { IndividualOrder, OrderType, StatsMode } from "@/types/database";
import { fetchDeliveryStats } from "@/lib/data/queries";
import { getAppSupplierRefsCached } from "@/lib/data/supplier-refs";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDateString } from "@/lib/orders/dates";
import { estimateDeliveryEta, estimateOptionsFromQuantiles, formatEtaLabel } from "@/lib/orders/delivery-eta";
import type { DeliveryStatsQuantiles } from "@/lib/orders/delivery-stats-samples";
import type { EstimateDeliveryEtaOptions } from "@/lib/orders/delivery-eta";
import { orderPlacementAt } from "@/lib/orders/order-timing";
import { isSubiektReachable } from "@/lib/subiekt/availability";
import {
  SubiektNetworkError,
  SubiektNotConfiguredError,
  SubiektRequestError,
  SubiektTimeoutError,
} from "@/lib/subiekt/errors";
import type { AppSupplierRef } from "@/lib/subiekt/match-supplier";
import {
  findBestMatchingZdDocument,
  isConfidentZdMatchForOrder,
  orderMatchesZdDocument,
  qtyToPiecesForPairMatch,
  type ZdPairMatchIndex,
} from "@/lib/subiekt/match-order-to-zd";
import { loadZdPairMatchIndex } from "@/lib/orders/zd-product-pair-stock";
import { twinTwIdsForPairMatch } from "@/lib/orders/zd-product-pair-units";
import {
  getSubiektZdDocumentCached,
  searchSubiektZdCachedForEta,
} from "@/lib/subiekt/subiekt-runtime-cache";
import type { SubiektDocument, SubiektProduct } from "@/lib/subiekt/types";
import { extractAnyKhLabelFromDocument } from "@/lib/subiekt/kontrahent-from-document";
import { lineTowId } from "@/lib/subiekt/zd-catalog-import";
import {
  isActiveZdFulfillmentDocument,
  parseZdFulfillmentDeadline,
  zdBackorderSourceNr,
  partitionZdListItemsForEtaLoad,
  ZD_ETA_OPEN_DOCUMENT_STATUSES,
} from "@/lib/subiekt/zd-fulfillment-date";
import { browseZdDocumentsForKhIds } from "@/lib/subiekt/zd-eta-browse";
import { sortZdCandidatesByNewestIssue } from "@/lib/subiekt/zd-placement-sort";
import { zdListItemMatchesSupplierKhIds } from "@/lib/subiekt/zd-document-kh";
import {
  liveSearchZdDocsByTwIdForOrder,
  liveSearchZdDocsForOrder,
  loadExtraKhIdsBySupplierIdFromZdIndex,
  resolveSupplierKhIds,
  buildZdIndexSearchEarlyStopHandlers,
  zdDocumentMatchesSupplierKhIds,
} from "@/lib/subiekt/zd-eta-sync";
import { loadSupplierHistoriaOrderDates } from "@/lib/orders/supplier-historia-order-dates";
import {
  filterZdIndexRowsForPlacements,
  loadZdIndexRowsForPlacements,
  loadZdIndexRowsForSupplierSync,
  searchZdFromIndexForOrder,
} from "@/lib/subiekt/zd-eta-index-search";
import {
  buildZdSearchPlacements,
  earliestZdContractorExtendedDataOd,
  placementIsOlderThanRollingWindow,
  sortMonthChunksNewestFirst,
  sortMonthChunksNearPlacement,
  zdContractorExtendedDataOd,
  zdContractorExtendedDataOdForPlacement,
  zdMergedPlacementBrowseMonthChunks,
} from "@/lib/subiekt/zd-search-scope";
import {
  effectiveProductSymbol,
  prioritizeZdLiveSearchPlans,
  zdSearchPlansForOrderWithKhIds,
} from "@/lib/subiekt/zd-search-for-product";
import { subiektFieldText } from "@/lib/subiekt/product-pick";

export const PRODUCT_ZD_LOOKUP_MAX_MATCHES = 3;
export const PRODUCT_ZD_LOOKUP_MAX_PLANS = 3;
/** Jak w sync ZD na /moje — wystarczająco na jedno trafienie u dostawcy. */
export const PRODUCT_ZD_LOOKUP_MAX_DOCS = 24;
export const PRODUCT_ZD_LOOKUP_INDEX_LIMIT = 96;
/** Dodatkowy budżet browse wokół miesiąca zamówienia (np. ZD z poprzedniego miesiąca). */
export const PRODUCT_ZD_LOOKUP_PLACEMENT_BROWSE_MAX_DOCS = 48;
/** Stronicowanie listy API po symbolu towaru u dostawcy (np. ZD 113 na str. 6 w maju). */
export const PRODUCT_ZD_LOOKUP_SYMBOL_LIST_MAX_PAGES = 12;
export const PRODUCT_ZD_LOOKUP_SYMBOL_PAGE_SIZE = 25;
/** Ile pełnych ZD ładujemy z listy po symbolu (po filtrze daty i sortowaniu). */
export const PRODUCT_ZD_LOOKUP_SYMBOL_MAX_DOCS = 192;
/** Min. pełnych ZD na jedno okno miesięczne — żeby nie wyczerpać budżetu w jednym miesiącu. */
export const PRODUCT_ZD_LOOKUP_SYMBOL_MIN_DOCS_PER_CHUNK = 12;

export type ProductZdLookupMatch = {
  dokId: number;
  dokNr: string;
  deadline: string;
  supplierId: string | null;
  supplierName: string | null;
  quantity: number | null;
  /** ZD „braki” — numer poprzedniego ZD; termin nie jest potwierdzony przez dostawcę. */
  backorderOf?: string | null;
};

export type ProductZdLookupAppOrderHint = {
  orderId: string;
  orderedAt: string;
  orderType: OrderType;
  estimatedDeadline: string;
  estimateLabel: string;
  lowConfidence: boolean;
};

export type ProductZdLookupResult =
  | {
      status: "found";
      supplierName: string | null;
      supplierId: string | null;
      matches: ProductZdLookupMatch[];
      searchIncomplete?: boolean;
    }
  | {
      status: "no_match";
      supplierName: string | null;
      supplierId: string | null;
      searchIncomplete?: boolean;
      appOrderHint?: ProductZdLookupAppOrderHint | null;
    }
  | {
      status: "needs_supplier";
      message: string;
    }
  | {
      status: "supplier_unmapped";
      supplierId: string | null;
      supplierName: string | null;
      message: string;
    }
  | { status: "offline"; message: string }
  | { status: "invalid_product"; message: string };

export type ProductZdLookupOptions = {
  /** Gdy brak wpisu w product_supplier_links — dostawca wybrany ręcznie. */
  supplierId?: string | null;
};

type SupplierResolution = {
  supplierId: string | null;
  supplierName: string | null;
};

export type ProductLookupContext = {
  placementAt: string | null;
  supplierId: string | null;
  supplierName: string | null;
  openOrder: {
    id: string;
    supplierId: string;
    orderType: OrderType;
    orderedAt: string;
    statsMode: StatsMode;
  } | null;
};

const OPEN_ORDER_STATUSES = ["Zamowione", "Czesciowo_zrealizowane"] as const;

type OpenOrderRow = Pick<
  IndividualOrder,
  "id" | "supplier_id" | "ordered_at" | "action_at" | "status" | "order_type"
> & {
  suppliers: { name: string | null; stats_mode: StatsMode | null } | null;
};

function normalizeOpenOrderRows(data: unknown): OpenOrderRow[] {
  if (!Array.isArray(data)) return [];
  return data.map((row) => {
    const suppliers = (row as { suppliers?: unknown }).suppliers;
    const supplier = Array.isArray(suppliers)
      ? (suppliers[0] as OpenOrderRow["suppliers"])
      : (suppliers as OpenOrderRow["suppliers"]);
    return {
      ...(row as OpenOrderRow),
      suppliers: supplier ?? null,
    };
  });
}

export function buildAppOrderDeliveryEstimate(input: {
  placementAt: string;
  orderType: OrderType;
  statsMode: StatsMode;
  deliveryStats: Awaited<ReturnType<typeof fetchDeliveryStats>>;
  supplierId: string;
  etaOptions?: EstimateDeliveryEtaOptions;
  quantiles?: DeliveryStatsQuantiles | null;
  useP50?: boolean;
}): ProductZdLookupAppOrderHint | null {
  const stats = input.deliveryStats.find((row) => row.supplier_id === input.supplierId) ?? null;
  const options =
    input.etaOptions ??
    estimateOptionsFromQuantiles(input.quantiles, input.useP50);
  const estimate = estimateDeliveryEta(
    input.placementAt,
    stats,
    input.orderType,
    input.statsMode,
    options
  );
  if (!estimate) return null;
  return {
    orderId: "",
    orderedAt: input.placementAt,
    orderType: input.orderType,
    estimatedDeadline: formatDateString(estimate.expectedDate, "yyyy-MM-dd"),
    estimateLabel: formatEtaLabel(estimate),
    lowConfidence: estimate.lowConfidence,
  };
}

export async function resolveProductZdLookupAppOrderHint(
  context: ProductLookupContext,
  deliveryStats: Awaited<ReturnType<typeof fetchDeliveryStats>>
): Promise<ProductZdLookupAppOrderHint | null> {
  const openOrder = context.openOrder;
  if (!openOrder) return null;
  let quantiles = null;
  let useP50 = false;
  try {
    const { loadDeliveryEtaQuantilesForSupplierIds } = await import(
      "@/lib/orders/delivery-eta-quantiles-load"
    );
    const { pickQuantilesForOrderType } = await import(
      "@/lib/orders/delivery-eta-quantiles-load"
    );
    const loaded = await loadDeliveryEtaQuantilesForSupplierIds([openOrder.supplierId]);
    useP50 = loaded.useP50;
    quantiles =
      pickQuantilesForOrderType(
        loaded.bySupplierId[openOrder.supplierId],
        openOrder.statsMode,
        openOrder.orderType
      ) ?? null;
  } catch {
    /* mean fallback */
  }
  const estimate = buildAppOrderDeliveryEstimate({
    placementAt: openOrder.orderedAt,
    orderType: openOrder.orderType,
    statsMode: openOrder.statsMode,
    supplierId: openOrder.supplierId,
    deliveryStats,
    useP50,
    quantiles,
  });
  if (!estimate) return null;
  return { ...estimate, orderId: openOrder.id };
}

export function mergeProductLookupSupplier(
  catalogSupplier: SupplierResolution
): SupplierResolution {
  return catalogSupplier;
}

/** Prośba syntetyczna do tych samych helperów co sync ZD na /moje. */
export function productLookupSearchOrder(
  product: SubiektProduct,
  placementAt: string | null
): IndividualOrder {
  const base = productToZdLookupOrder(product);
  const at = placementAt ?? new Date().toISOString();
  return {
    ...base,
    id: "product-zd-lookup",
    supplier_id: null,
    sales_person_id: "product-zd-lookup",
    order_type: "None",
    request_kind: "zamowienie",
    ordered_at: placementAt,
    action_at: at,
    status: placementAt ? "Zamowione" : "Nowe",
    delivery_at: null,
    subiekt_tw_id: base.subiekt_tw_id,
    mikran_code: base.mikran_code,
    zd_fulfillment_deadline: null,
    zd_fulfillment_dok_nr: null,
    zd_fulfillment_synced_at: null,
    zd_fulfillment_previous_deadline: null,
    zd_fulfillment_deadline_changed_at: null,
    zd_fulfillment_deadline_change_seen_at: null,
    zd_fulfillment_dok_id: base.zd_fulfillment_dok_id,
  } as IndividualOrder;
}

export async function loadProductLookupContext(
  product: SubiektProduct,
  appSuppliers: AppSupplierRef[]
): Promise<ProductLookupContext> {
  const twId = Math.trunc(Number(product.tw_Id));
  const symbol = subiektFieldText(product.tw_Symbol);
  const supabase = createAdminClient();

  let rows: OpenOrderRow[] = [];

  if (Number.isFinite(twId) && twId > 0) {
    const { data, error } = await supabase
      .from("individual_orders")
      .select(
        "id, supplier_id, ordered_at, action_at, status, order_type, suppliers(name, stats_mode)"
      )
      .eq("subiekt_tw_id", twId)
      .in("status", [...OPEN_ORDER_STATUSES])
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(15);
    if (error) throw new Error(error.message);
    rows = normalizeOpenOrderRows(data);
  }

  if (!rows.length && symbol && symbol !== "-") {
    const { data, error } = await supabase
      .from("individual_orders")
      .select(
        "id, supplier_id, ordered_at, action_at, status, order_type, suppliers(name, stats_mode)"
      )
      .ilike("symbol", symbol)
      .in("status", [...OPEN_ORDER_STATUSES])
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(15);
    if (error) throw new Error(error.message);
    rows = normalizeOpenOrderRows(data);
  }

  if (!rows.length) {
    return { placementAt: null, supplierId: null, supplierName: null, openOrder: null };
  }

  const primary = rows[0]!;
  const placementAt = orderPlacementAt(primary) ?? null;
  const supplierCounts = new Map<string, number>();
  for (const row of rows) {
    if (!row.supplier_id) continue;
    supplierCounts.set(row.supplier_id, (supplierCounts.get(row.supplier_id) ?? 0) + 1);
  }

  let supplierId = primary.supplier_id ?? null;
  let bestCount = 0;
  for (const [id, count] of supplierCounts) {
    if (count > bestCount) {
      bestCount = count;
      supplierId = id;
    }
  }

  if (
    supplierId &&
    appSuppliers.length > 0 &&
    !appSuppliers.some((supplier) => supplier.id === supplierId)
  ) {
    supplierId = null;
  }

  const supplierName =
    primary.suppliers?.name ??
    (supplierId ? appSuppliers.find((supplier) => supplier.id === supplierId)?.name ?? null : null);

  const openOrderSupplierId = primary.supplier_id ?? supplierId;
  const openOrder =
    placementAt && primary.id && openOrderSupplierId
      ? {
          id: primary.id,
          supplierId: openOrderSupplierId,
          orderType: primary.order_type ?? "Glowne",
          orderedAt: placementAt,
          statsMode: (primary.suppliers?.stats_mode ?? "LACZNIE") as StatsMode,
        }
      : null;

  return { placementAt, supplierId, supplierName, openOrder };
}

function isSubiektOfflineError(error: unknown): boolean {
  return (
    error instanceof SubiektNetworkError ||
    error instanceof SubiektTimeoutError ||
    error instanceof SubiektNotConfiguredError ||
    (error instanceof SubiektRequestError && error.status >= 500)
  );
}

export function productToZdLookupOrder(
  product: SubiektProduct
): Pick<
  IndividualOrder,
  | "subiekt_tw_id"
  | "symbol"
  | "products"
  | "mikran_code"
  | "quantity"
  | "delivered_quantity"
  | "zd_fulfillment_dok_id"
> {
  const symbol = effectiveProductSymbol(product) || subiektFieldText(product.tw_Symbol) || "-";
  const twId = Math.trunc(Number(product.tw_Id));
  const mikranCode = subiektFieldText(product.tw_PLU);
  return {
    symbol,
    products: subiektFieldText(product.tw_Nazwa) || symbol,
    subiekt_tw_id: Number.isFinite(twId) && twId > 0 ? twId : null,
    mikran_code: mikranCode || null,
    quantity: "1",
    delivered_quantity: "0",
    zd_fulfillment_dok_id: null,
  };
}

function matchedLineQuantity(
  product: SubiektProduct,
  doc: SubiektDocument,
  pairs?: ZdPairMatchIndex | null
): number | null {
  const order = productToZdLookupOrder(product);
  if (!orderMatchesZdDocument(order, doc, pairs)) return null;
  const twId = order.subiekt_tw_id;
  const twins = twId != null ? twinTwIdsForPairMatch(twId, pairs) : [];
  const twinSet = new Set(twins);
  for (const line of doc.dok_Pozycja ?? []) {
    const lineTw = lineTowId(line);
    if (lineTw != null && (twinSet.has(lineTw) || (twId && lineTw === twId))) {
      const raw = line.ob_Ilosc;
      const qty = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(qty)) return null;
      return qtyToPiecesForPairMatch(lineTw, qty, pairs);
    }
  }
  return null;
}

function supplierNameForDoc(
  doc: SubiektDocument,
  appSuppliers: AppSupplierRef[],
  supplierId: string | null
): string | null {
  if (supplierId) {
    return appSuppliers.find((supplier) => supplier.id === supplierId)?.name ?? null;
  }
  return extractAnyKhLabelFromDocument(doc);
}

function toLookupMatch(
  product: SubiektProduct,
  doc: SubiektDocument,
  supplier: SupplierResolution,
  appSuppliers: AppSupplierRef[],
  pairs?: ZdPairMatchIndex | null
): ProductZdLookupMatch | null {
  const deadline = parseZdFulfillmentDeadline(doc);
  if (!deadline || !isActiveZdFulfillmentDocument(doc)) return null;
  const dokId = Math.trunc(Number(doc.dok_Id));
  if (!Number.isFinite(dokId) || dokId <= 0) return null;
  const dokNr = doc.dok_NrPelny?.trim() || `#${dokId}`;
  return {
    dokId,
    dokNr,
    deadline,
    supplierId: supplier.supplierId,
    supplierName:
      supplier.supplierName ?? supplierNameForDoc(doc, appSuppliers, supplier.supplierId),
    quantity: matchedLineQuantity(product, doc, pairs),
    backorderOf: zdBackorderSourceNr(doc),
  };
}

export function rankProductZdLookupMatches(
  matches: ProductZdLookupMatch[]
): ProductZdLookupMatch[] {
  return [...matches].sort((a, b) => {
    // Termin zwykłego ZD przed terminem ZD braki — ten drugi nie jest potwierdzony.
    const backorderCmp = Number(Boolean(a.backorderOf)) - Number(Boolean(b.backorderOf));
    if (backorderCmp !== 0) return backorderCmp;
    const deadlineCmp = a.deadline.localeCompare(b.deadline);
    if (deadlineCmp !== 0) return deadlineCmp;
    return a.dokNr.localeCompare(b.dokNr, "pl");
  });
}

export function collectActiveProductZdMatches(
  product: SubiektProduct,
  docs: SubiektDocument[],
  supplier: SupplierResolution,
  appSuppliers: AppSupplierRef[],
  pairs?: ZdPairMatchIndex | null
): ProductZdLookupMatch[] {
  const order = productToZdLookupOrder(product);
  const rankedDocs = docs
    .filter((doc) => orderMatchesZdDocument(order, doc, pairs) && isActiveZdFulfillmentDocument(doc))
    .sort((a, b) => {
      const best = findBestMatchingZdDocument(order, [a, b], { pairs });
      if (best?.dok_Id === a.dok_Id) return -1;
      if (best?.dok_Id === b.dok_Id) return 1;
      const da = parseZdFulfillmentDeadline(a) ?? "";
      const db = parseZdFulfillmentDeadline(b) ?? "";
      return da.localeCompare(db);
    });

  const matches: ProductZdLookupMatch[] = [];
  const seen = new Set<number>();
  for (const doc of rankedDocs) {
    const match = toLookupMatch(product, doc, supplier, appSuppliers, pairs);
    if (!match || seen.has(match.dokId)) continue;
    seen.add(match.dokId);
    matches.push(match);
    if (matches.length >= PRODUCT_ZD_LOOKUP_MAX_MATCHES) break;
  }
  return rankProductZdLookupMatches(matches);
}

async function resolveSupplierForProduct(
  product: SubiektProduct,
  appSuppliers: AppSupplierRef[]
): Promise<SupplierResolution> {
  const twId = Math.trunc(Number(product.tw_Id));
  if (!Number.isFinite(twId) || twId <= 0) {
    return { supplierId: null, supplierName: null };
  }

  const supabase = createAdminClient();
  const { data: linksRaw, error } = await supabase
    .from("product_supplier_links")
    .select("supplier_id, order_count, last_source, suppliers(name)")
    .eq("subiekt_tw_id", twId);
  if (error) throw new Error(error.message);

  const links = (linksRaw ?? []).map((row) => {
    const supplierRow = row as {
      supplier_id: string | number;
      order_count?: number | null;
      last_source?: string | null;
      suppliers?: { name?: string | null } | null;
    };
    return {
      supplierId: String(supplierRow.supplier_id),
      orderCount: Number(supplierRow.order_count ?? 0),
      lastSource: (supplierRow.last_source as string | null) ?? null,
      supplierName:
        supplierRow.suppliers?.name != null ? String(supplierRow.suppliers.name) : "Dostawca",
    };
  });

  if (!links.length) return { supplierId: null, supplierName: null };

  const scoreSource = (source: string | null) =>
    source === "procurement_verification" ? 3 : source === "order_history" ? 2 : source === "zd_import" ? 1 : 0;
  links.sort((a, b) => {
    const countDiff = (b.orderCount ?? 0) - (a.orderCount ?? 0);
    if (countDiff !== 0) return countDiff;
    return scoreSource(b.lastSource) - scoreSource(a.lastSource);
  });

  const best = links[0]!;
  if (appSuppliers.length && !appSuppliers.some((supplier) => supplier.id === best.supplierId)) {
    return { supplierId: null, supplierName: null };
  }
  return { supplierId: best.supplierId, supplierName: best.supplierName };
}

async function loadProductSupplierIds(product: SubiektProduct): Promise<string[]> {
  const twId = Math.trunc(Number(product.tw_Id));
  if (!Number.isFinite(twId) || twId <= 0) return [];

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("product_supplier_links")
    .select("supplier_id")
    .eq("subiekt_tw_id", twId);
  if (error) throw new Error(error.message);

  const ids = new Set<string>();
  for (const row of data ?? []) {
    const supplierId = String((row as { supplier_id: string | number }).supplier_id ?? "").trim();
    if (supplierId) ids.add(supplierId);
  }
  return [...ids];
}

async function resolveProductSupplierKhIdsForLookup(
  product: SubiektProduct,
  supplierId: string | null,
  appSuppliers: AppSupplierRef[],
  extraKhBySupplierId: Map<string, number[]>
): Promise<number[]> {
  const khIds = new Set<number>();
  const addSupplier = (id: string | null | undefined) => {
    if (!id) return;
    const ref = appSuppliers.find((row) => row.id === id);
    for (const khId of resolveSupplierKhIds(ref, id, extraKhBySupplierId)) {
      khIds.add(khId);
    }
  };

  if (supplierId) {
    addSupplier(supplierId);
    return [...khIds];
  }

  for (const linkedSupplierId of await loadProductSupplierIds(product)) {
    addSupplier(linkedSupplierId);
  }
  return [...khIds];
}

async function loadExtraKhBySupplierId(): Promise<Map<string, number[]>> {
  return loadExtraKhIdsBySupplierIdFromZdIndex();
}

async function fetchZdDocumentSafe(
  dokId: number,
  options?: { forceFresh?: boolean }
): Promise<SubiektDocument | null> {
  try {
    return await getSubiektZdDocumentCached(dokId, options);
  } catch (error) {
    if (isSubiektOfflineError(error)) throw error;
    return null;
  }
}

function loadDocForLookup(dokId: number): Promise<SubiektDocument | null> {
  return fetchZdDocumentSafe(dokId, { forceFresh: true });
}

type LookupIncompleteFlags = {
  historiaUnavailable: boolean;
  indexStoppedEarly: boolean;
  indexRowsUnsearched: boolean;
  symbolExhausted: boolean;
  browseStoppedEarly: boolean;
  liveSearchExhausted: boolean;
};

function isLookupSearchIncomplete(flags: LookupIncompleteFlags): boolean {
  return (
    flags.historiaUnavailable ||
    flags.indexStoppedEarly ||
    flags.indexRowsUnsearched ||
    flags.symbolExhausted ||
    flags.browseStoppedEarly ||
    flags.liveSearchExhausted
  );
}

function productZdDocumentMatchesLookup(
  order: IndividualOrder,
  doc: SubiektDocument,
  khIds: readonly number[],
  pairs?: ZdPairMatchIndex | null
): boolean {
  if (khIds.length > 0 && !zdDocumentMatchesSupplierKhIds(doc, khIds)) return false;
  if (!orderMatchesZdDocument(order, doc, pairs)) return false;
  return isActiveZdFulfillmentDocument(doc);
}

function productZdConfidentMatchLookup(
  order: IndividualOrder,
  doc: SubiektDocument,
  khIds: readonly number[],
  pairs?: ZdPairMatchIndex | null
): boolean {
  return (
    productZdDocumentMatchesLookup(order, doc, khIds, pairs) &&
    isConfidentZdMatchForOrder(order, doc, pairs)
  );
}

/**
 * Głębokie wyszukiwanie ZD po symbolu towaru w oknach miesięcznych (prośba + historia dostawcy).
 * API zwraca wiele ZD z tym towarem — stronicujemy i sortujemy wg daty wystawienia blisko zamówienia.
 */
export async function liveSearchProductZdBySymbolWindows(
  product: SubiektProduct,
  order: IndividualOrder,
  khIds: readonly number[],
  searchPlacements: readonly string[],
  placementAt: string | null,
  budget: number,
  skipDocIds: ReadonlySet<number>,
  loadDoc: (dokId: number) => Promise<SubiektDocument | null>,
  pairs?: ZdPairMatchIndex | null
): Promise<{ docs: SubiektDocument[]; fetched: number; matched: SubiektDocument | null }> {
  const symbol = effectiveProductSymbol(product);
  if (!symbol || symbol.length < 3 || budget <= 0) {
    return { docs: [], fetched: 0, matched: null };
  }

  const merged = zdMergedPlacementBrowseMonthChunks(
    searchPlacements.length ? searchPlacements : placementAt ? [placementAt] : [],
    placementAt
  );
  const placementAnchor = placementAt ?? searchPlacements[0] ?? null;
  const chunks = placementAnchor
    ? sortMonthChunksNearPlacement(merged, placementAnchor)
    : sortMonthChunksNewestFirst(merged);

  const docs: SubiektDocument[] = [];
  let fetched = 0;
  const perChunkBudget = Math.max(
    PRODUCT_ZD_LOOKUP_SYMBOL_MIN_DOCS_PER_CHUNK,
    Math.floor(budget / Math.max(chunks.length, 1))
  );

  for (const chunk of chunks) {
    if (fetched >= budget) break;
    let chunkFetched = 0;
    const listedIds = new Set<number>();

    const openListings: { id: number; issueDate: string }[] = [];
    const laterListings: { id: number; issueDate: string }[] = [];

    const pushListing = (
      target: { id: number; issueDate: string }[],
      row: SubiektDocument
    ) => {
      if (khIds.length > 0 && !zdListItemMatchesSupplierKhIds(row, khIds)) {
        return;
      }
      const id = Math.trunc(Number(row.dok_Id));
      if (!Number.isFinite(id) || id <= 0 || listedIds.has(id) || skipDocIds.has(id)) {
        return;
      }
      const issueDate = (row.dok_DataWyst ?? "").slice(0, 10);
      if (issueDate < chunk.dataOd || (chunk.dataDo && issueDate >= chunk.dataDo)) {
        return;
      }
      listedIds.add(id);
      target.push({ id, issueDate });
    };

    const statusPasses: readonly (number | undefined)[] = [
      ...ZD_ETA_OPEN_DOCUMENT_STATUSES,
      undefined,
    ];

    for (const status of statusPasses) {
      for (let page = 1; page <= PRODUCT_ZD_LOOKUP_SYMBOL_LIST_MAX_PAGES; page++) {
        const list = await searchSubiektZdCachedForEta({
          symbol,
          dataOd: chunk.dataOd,
          dataDo: chunk.dataDo,
          page,
          pageSize: PRODUCT_ZD_LOOKUP_SYMBOL_PAGE_SIZE,
          ...(status != null ? { status } : {}),
        });
        const rows = list.data ?? [];
        if (!rows.length) break;

        const { open, later } = partitionZdListItemsForEtaLoad(rows);
        for (const row of open) pushListing(openListings, row);
        for (const row of later) pushListing(laterListings, row);

        if (rows.length < PRODUCT_ZD_LOOKUP_SYMBOL_PAGE_SIZE) break;
      }
    }

    const ordered = [
      ...sortZdCandidatesByNewestIssue(openListings),
      ...sortZdCandidatesByNewestIssue(laterListings),
    ];

    for (const item of ordered) {
      if (fetched >= budget || chunkFetched >= perChunkBudget) break;
      const full = await loadDoc(item.id);
      if (!full) continue;
      if (khIds.length > 0 && !zdDocumentMatchesSupplierKhIds(full, khIds)) continue;
      fetched++;
      chunkFetched++;
      docs.push(full);
      if (productZdConfidentMatchLookup(order, full, khIds, pairs)) {
        return {
          docs,
          fetched,
          matched: findBestMatchingZdDocument(order, docs, { pairs }) ?? full,
        };
      }
    }
  }

  const matchingDocs = docs.filter((doc) => productZdDocumentMatchesLookup(order, doc, khIds, pairs));
  const matched = matchingDocs.length
    ? findBestMatchingZdDocument(order, matchingDocs, { pairs })
    : null;
  return { docs, fetched, matched };
}

export async function searchProductZdWithSupplier(
  product: SubiektProduct,
  supplier: SupplierResolution,
  appSuppliers: AppSupplierRef[],
  extraKhBySupplierId: Map<string, number[]>,
  placementAt: string | null,
  khIds: readonly number[]
): Promise<{ matches: ProductZdLookupMatch[]; searchIncomplete: boolean }> {
  const order = productLookupSearchOrder(product, placementAt);
  const pairs = await loadZdPairMatchIndex();

  if (!khIds.length) {
    return { matches: [], searchIncomplete: false };
  }

  const syncAt = new Date();
  const incompleteFlags: LookupIncompleteFlags = {
    historiaUnavailable: false,
    indexStoppedEarly: false,
    indexRowsUnsearched: false,
    symbolExhausted: false,
    browseStoppedEarly: false,
    liveSearchExhausted: false,
  };
  let historiaUnavailable = false;
  const supplierOrderDates = supplier.supplierId
    ? await loadSupplierHistoriaOrderDates(supplier.supplierId).catch((error) => {
        console.error("[product-zd-lookup] historia dostawcy niedostępna", error);
        historiaUnavailable = true;
        return [] as string[];
      })
    : [];
  incompleteFlags.historiaUnavailable = historiaUnavailable;
  const searchPlacements = buildZdSearchPlacements(placementAt, supplierOrderDates, syncAt);
  const oldPlacement = Boolean(
    placementAt && placementIsOlderThanRollingWindow(placementAt, syncAt)
  );

  const skipDocIds = new Set<number>();
  const docs: SubiektDocument[] = [];
  let fetched = 0;
  /** Osobny licznik pełnych ZD dla tw_Id / live — nie zależy od budżetu symbolu. */
  let liveSearchDocLoads = 0;

  const ingestDocs = (incoming: readonly SubiektDocument[]) => {
    for (const doc of incoming) {
      const id = Math.trunc(Number(doc.dok_Id));
      if (!Number.isFinite(id) || id <= 0 || skipDocIds.has(id)) continue;
      skipDocIds.add(id);
      docs.push(doc);
    }
  };

  const collectMatches = (): ProductZdLookupMatch[] =>
    collectActiveProductZdMatches(product, docs, supplier, appSuppliers, pairs);

  const indexPlacementInputs = searchPlacements.length
    ? searchPlacements
    : placementAt
      ? [placementAt]
      : [];
  const indexRows =
    indexPlacementInputs.length > 0
      ? await loadZdIndexRowsForPlacements(
          khIds,
          indexPlacementInputs,
          syncAt,
          PRODUCT_ZD_LOOKUP_INDEX_LIMIT
        )
      : await loadZdIndexRowsForSupplierSync(
          khIds,
          [],
          zdContractorExtendedDataOd(syncAt),
          syncAt,
          PRODUCT_ZD_LOOKUP_INDEX_LIMIT
        );
  const scopedIndexRows = filterZdIndexRowsForPlacements(indexRows, searchPlacements, syncAt);

  const indexBudget = PRODUCT_ZD_LOOKUP_MAX_DOCS;
  const indexSearch = await searchZdFromIndexForOrder(scopedIndexRows, {
    maxDocsToFetch: indexBudget,
    skipDocIds,
    loadDoc: loadDocForLookup,
    preferIssueDateNear: placementAt ?? searchPlacements[0] ?? undefined,
    ...buildZdIndexSearchEarlyStopHandlers(order, khIds, pairs),
  });
  fetched += indexSearch.fetched;
  incompleteFlags.indexStoppedEarly = indexSearch.stoppedEarly;
  incompleteFlags.indexRowsUnsearched = scopedIndexRows.length > indexSearch.fetched;
  ingestDocs(indexSearch.docs.filter((doc) => zdDocumentMatchesSupplierKhIds(doc, khIds)));

  let matches = collectMatches();
  if (matches.length > 0) {
    return {
      matches,
      searchIncomplete: isLookupSearchIncomplete(incompleteFlags),
    };
  }

  const symbolBudget = Math.max(0, PRODUCT_ZD_LOOKUP_SYMBOL_MAX_DOCS - fetched);
  if (symbolBudget > 0) {
    const symbolLive = await liveSearchProductZdBySymbolWindows(
      product,
      order,
      khIds,
      searchPlacements,
      placementAt,
      symbolBudget,
      skipDocIds,
      loadDocForLookup,
      pairs
    );
    fetched += symbolLive.fetched;
    incompleteFlags.symbolExhausted = symbolLive.fetched >= symbolBudget;
    ingestDocs(symbolLive.docs);
    matches = collectMatches();
    if (matches.length > 0) {
      return {
        matches,
        searchIncomplete: isLookupSearchIncomplete(incompleteFlags),
      };
    }
  }

  const browseChunks = zdMergedPlacementBrowseMonthChunks(
    searchPlacements,
    placementAt ?? searchPlacements[0] ?? null,
    syncAt
  );
  const browseDataOd =
    searchPlacements.length > 1
      ? earliestZdContractorExtendedDataOd(searchPlacements, syncAt)
      : zdContractorExtendedDataOdForPlacement(placementAt, syncAt);

  const runPlacementBrowse = async (budget: number, maxPagesPerKh: number) => {
    if (budget <= 0 || searchPlacements.length === 0) {
      return [] as SubiektDocument[];
    }
    const browse = await browseZdDocumentsForKhIds({
      khIds,
      dataOd: browseChunks[0]?.dataOd ?? browseDataOd,
      monthChunks: browseChunks,
      pageSize: 25,
      maxPagesPerKh,
      maxDocsToFetch: budget,
      skipDocIds,
      loadDoc: loadDocForLookup,
      preferIssueDateNear: placementAt ?? searchPlacements[0] ?? undefined,
      matchDoc: (doc) => productZdConfidentMatchLookup(order, doc, khIds, pairs),
    });
    fetched += browse.fetched;
    if (browse.stoppedEarly) incompleteFlags.browseStoppedEarly = true;
    return browse.docs.filter((doc) => zdDocumentMatchesSupplierKhIds(doc, khIds));
  };

  const remainingLiveSearchBudget = () =>
    Math.max(0, PRODUCT_ZD_LOOKUP_MAX_DOCS - liveSearchDocLoads);

  const runTwIdSearch = async (): Promise<boolean> => {
    const twBudget = remainingLiveSearchBudget();
    const twId = Math.trunc(Number(order.subiekt_tw_id));
    if (twBudget <= 0 || !Number.isFinite(twId) || twId <= 0) return false;

    const twSearch = await liveSearchZdDocsByTwIdForOrder(
      order,
      khIds,
      twBudget,
      skipDocIds,
      loadDocForLookup,
      pairs
    );
    if (!twSearch.doc) return false;
    liveSearchDocLoads += 1;
    fetched += 1;
    ingestDocs([twSearch.doc]);
    matches = collectMatches();
    return matches.length > 0;
  };

  const runGenericLiveSearch = async (): Promise<boolean> => {
    const liveBudget = remainingLiveSearchBudget();
    if (liveBudget <= 0) return false;

    const live = await liveSearchZdDocsForOrder(
      order,
      khIds,
      PRODUCT_ZD_LOOKUP_MAX_PLANS,
      liveBudget,
      liveBudget,
      skipDocIds,
      loadDocForLookup,
      pairs
    );
    fetched += live.fetched;
    liveSearchDocLoads += live.fetched;
    if (live.fetched >= liveBudget) incompleteFlags.liveSearchExhausted = true;
    const liveDocs = live.docs.filter((doc) => zdDocumentMatchesSupplierKhIds(doc, khIds));
    if (live.matched && zdDocumentMatchesSupplierKhIds(live.matched, khIds)) {
      ingestDocs([
        live.matched,
        ...liveDocs.filter((doc) => doc.dok_Id !== live.matched?.dok_Id),
      ]);
    } else {
      ingestDocs(liveDocs);
    }
    matches = collectMatches();
    return matches.length > 0;
  };

  if (oldPlacement) {
    const browseDocs = await runPlacementBrowse(
      Math.max(0, PRODUCT_ZD_LOOKUP_PLACEMENT_BROWSE_MAX_DOCS - fetched),
      8
    );
    ingestDocs(browseDocs);
    matches = collectMatches();
    if (matches.length > 0) {
      return { matches, searchIncomplete: isLookupSearchIncomplete(incompleteFlags) };
    }
  }

  if (await runTwIdSearch()) {
    return { matches, searchIncomplete: isLookupSearchIncomplete(incompleteFlags) };
  }
  if (await runGenericLiveSearch()) {
    return { matches, searchIncomplete: isLookupSearchIncomplete(incompleteFlags) };
  }

  if (!oldPlacement && searchPlacements.length > 0) {
    let browseDocs = await runPlacementBrowse(
      Math.max(0, PRODUCT_ZD_LOOKUP_PLACEMENT_BROWSE_MAX_DOCS - fetched),
      8
    );
    ingestDocs(browseDocs);
    matches = collectMatches();

    if (matches.length === 0) {
      browseDocs = [
        ...browseDocs,
        ...(await runPlacementBrowse(
          Math.max(
            0,
            PRODUCT_ZD_LOOKUP_PLACEMENT_BROWSE_MAX_DOCS + PRODUCT_ZD_LOOKUP_MAX_DOCS - fetched
          ),
          12
        )),
      ];
      ingestDocs(browseDocs);
      matches = collectMatches();
    }
  }

  return { matches, searchIncomplete: isLookupSearchIncomplete(incompleteFlags) };
}

export async function lookupProductZdDelivery(
  product: SubiektProduct,
  options: ProductZdLookupOptions = {}
): Promise<ProductZdLookupResult> {
  const twId = Math.trunc(Number(product.tw_Id));
  if (!Number.isFinite(twId) || twId <= 0) {
    return {
      status: "invalid_product",
      message: "Wybierz produkt z listy Subiekta - potrzebujemy poprawnego ID towaru.",
    };
  }

  const reachable = await isSubiektReachable();
  if (!reachable) {
    return {
      status: "offline",
      message:
        "Subiekt jest teraz niedostępny - nie możemy sprawdzić ZD. Spróbuj ponownie, gdy połączenie wróci.",
    };
  }

  try {
    const appSuppliers = await getAppSupplierRefsCached();
    const [extraKhBySupplierId, context, catalogSupplier] = await Promise.all([
      loadExtraKhBySupplierId(),
      loadProductLookupContext(product, appSuppliers),
      resolveSupplierForProduct(product, appSuppliers),
    ]);

    const manualSupplierId = options.supplierId?.trim() || null;
    if (!catalogSupplier.supplierId && !manualSupplierId) {
      return {
        status: "needs_supplier",
        message:
          "Nie mamy przypisanego dostawcy do tego towaru w bazie. Wybierz dostawcę, u którego szukamy ZD.",
      };
    }

    const supplier: SupplierResolution = manualSupplierId
      ? {
          supplierId: manualSupplierId,
          supplierName:
            appSuppliers.find((row) => row.id === manualSupplierId)?.name ?? null,
        }
      : catalogSupplier;

    const khIds = await resolveProductSupplierKhIdsForLookup(
      product,
      manualSupplierId,
      appSuppliers,
      extraKhBySupplierId
    );

    if (!khIds.length) {
      return {
        status: "supplier_unmapped",
        supplierId: supplier.supplierId,
        supplierName: supplier.supplierName,
        message:
          "Wybrany dostawca nie ma powiązania z kontrahentem w Subiekcie - nie możemy przeszukać ZD.",
      };
    }

    const { matches, searchIncomplete } = await searchProductZdWithSupplier(
      product,
      supplier,
      appSuppliers,
      extraKhBySupplierId,
      context.placementAt,
      khIds
    );

    if (matches.length > 0) {
      return {
        status: "found",
        supplierId: supplier.supplierId,
        supplierName: supplier.supplierName,
        matches,
        searchIncomplete,
      };
    }

    const appOrderHint = context.openOrder
      ? await resolveProductZdLookupAppOrderHint(context, await fetchDeliveryStats())
      : null;

    return {
      status: "no_match",
      supplierId: supplier.supplierId,
      supplierName: supplier.supplierName,
      searchIncomplete,
      appOrderHint,
    };
  } catch (error) {
    if (isSubiektOfflineError(error)) {
      return {
        status: "offline",
        message:
          "Subiekt jest teraz niedostępny - nie możemy sprawdzić ZD. Spróbuj ponownie, gdy połączenie wróci.",
      };
    }
    throw error;
  }
}

/** Pomocniczo — plany wyszukiwania przy znanym dostawcy (testy / diagnostyka). */
export function productZdLookupSearchPlanCount(
  product: SubiektProduct,
  appSuppliers: AppSupplierRef[],
  khIds: readonly number[]
): number {
  const order = productToZdLookupOrder(product);
  return prioritizeZdLiveSearchPlans(
    zdSearchPlansForOrderWithKhIds(
      {
        symbol: order.symbol,
        products: order.products,
        subiekt_tw_id: order.subiekt_tw_id,
      },
      khIds
    ),
    { primaryKhId: khIds[0] ?? null, maxPlans: PRODUCT_ZD_LOOKUP_MAX_PLANS }
  ).length;
}
