import type { PoolClient } from "pg";
import { query } from "@/lib/db/pool";
import {
  zdPriceToCardUnit,
  type StockWatchRule,
  type StockWatchStatus,
} from "@/lib/stock-watch/analysis";
import type { ZdPackagingDocumentUnitMode } from "@/lib/orders/zd-estimate-units";
import type { ZdDeliveryRisk } from "@/lib/orders/zd-order-horizon";
import { isZdNameAutoExcluded } from "@/lib/orders/zd-estimate-name-exclude";
import { buildStockWatchDashboard } from "@/lib/stock-watch/dashboard";
import { SUBIEKT_DOC_TYPE_FZ, SUBIEKT_DOC_TYPE_ZD, SUBIEKT_ZD_STATUS_DONE } from "@/lib/orders/subiekt-lead-times";
import type { StockWatchAssemblyKind, StockWatchBomRole } from "@/lib/stock-watch/bom-stock";

/** pg zwraca `numeric` jako string — normalizacja w jednym miejscu. */
function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function dateKey(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

// ---------------------------------------------------------------------------
// Przebiegi workera
// ---------------------------------------------------------------------------

export type StockWatchRunStatus = "running" | "ok" | "partial" | "failed";

export type StockWatchScopeFailure = {
  supplierId: string;
  supplierName: string;
  message: string;
};

export type StockWatchRun = {
  id: string;
  runDate: string;
  triggerKind: "cron" | "manual";
  status: StockWatchRunStatus;
  startedAt: string;
  heartbeatAt: string;
  finishedAt: string | null;
  salesEndDate: string;
  scopesTotal: number;
  scopesDone: string[];
  scopesFailed: StockWatchScopeFailure[];
  itemsWritten: number;
  pricesUpdated: number;
  error: string | null;
  detail: Record<string, unknown>;
};

type RunRow = {
  id: string;
  run_date: unknown;
  trigger_kind: "cron" | "manual";
  status: StockWatchRunStatus;
  started_at: unknown;
  heartbeat_at: unknown;
  finished_at: unknown;
  sales_end_date: unknown;
  scopes_total: number;
  scopes_done: string[] | null;
  scopes_failed: StockWatchScopeFailure[] | null;
  items_written: number;
  prices_updated: number;
  error: string | null;
  detail: Record<string, unknown> | null;
};

function mapRun(row: RunRow): StockWatchRun {
  return {
    id: row.id,
    runDate: dateKey(row.run_date) ?? "",
    triggerKind: row.trigger_kind,
    status: row.status,
    startedAt: iso(row.started_at) ?? "",
    heartbeatAt: iso(row.heartbeat_at) ?? "",
    finishedAt: iso(row.finished_at),
    salesEndDate: dateKey(row.sales_end_date) ?? "",
    scopesTotal: num(row.scopes_total),
    scopesDone: row.scopes_done ?? [],
    scopesFailed: Array.isArray(row.scopes_failed) ? row.scopes_failed : [],
    itemsWritten: num(row.items_written),
    pricesUpdated: num(row.prices_updated),
    error: row.error,
    detail: row.detail ?? {},
  };
}

export async function getLatestStockWatchRun(
  runDate?: string
): Promise<StockWatchRun | null> {
  const res = runDate
    ? await query<RunRow>(
        `SELECT * FROM stock_watch_runs WHERE run_date = $1
          ORDER BY started_at DESC LIMIT 1`,
        [runDate]
      )
    : await query<RunRow>(
        `SELECT * FROM stock_watch_runs ORDER BY started_at DESC LIMIT 1`
      );
  return res.rows[0] ? mapRun(res.rows[0]) : null;
}

export async function createStockWatchRun(input: {
  runDate: string;
  triggerKind: "cron" | "manual";
  salesEndDate: string;
  scopesTotal: number;
}): Promise<StockWatchRun> {
  const res = await query<RunRow>(
    `INSERT INTO stock_watch_runs (run_date, trigger_kind, sales_end_date, scopes_total)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [input.runDate, input.triggerKind, input.salesEndDate, input.scopesTotal]
  );
  return mapRun(res.rows[0]!);
}

export async function updateStockWatchRun(
  id: string,
  patch: Partial<{
    status: StockWatchRunStatus;
    scopesTotal: number;
    scopesDone: string[];
    scopesFailed: StockWatchScopeFailure[];
    itemsWritten: number;
    pricesUpdated: number;
    finished: boolean;
    error: string | null;
    detail: Record<string, unknown>;
  }>
): Promise<void> {
  const sets: string[] = ["heartbeat_at = now()"];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    sets.push(`${sql} = $${params.length}`);
  };
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.scopesTotal !== undefined) add("scopes_total", patch.scopesTotal);
  if (patch.scopesDone !== undefined) add("scopes_done", patch.scopesDone);
  if (patch.scopesFailed !== undefined) {
    params.push(JSON.stringify(patch.scopesFailed));
    sets.push(`scopes_failed = $${params.length}::jsonb`);
  }
  if (patch.itemsWritten !== undefined) add("items_written", patch.itemsWritten);
  if (patch.pricesUpdated !== undefined) add("prices_updated", patch.pricesUpdated);
  if (patch.error !== undefined) {
    add("error", patch.error == null ? null : patch.error.slice(0, 2000));
  }
  if (patch.detail !== undefined) {
    params.push(JSON.stringify(patch.detail));
    sets.push(`detail = $${params.length}::jsonb`);
  }
  if (patch.finished) sets.push("finished_at = now()");
  params.push(id);
  await query(
    `UPDATE stock_watch_runs SET ${sets.join(", ")} WHERE id = $${params.length}`,
    params
  );
}

/** Jeden worker naraz (cron + ręczne „Przelicz teraz”). Lock na czas sesji klienta. */
export async function tryStockWatchAdvisoryLock(client: PoolClient): Promise<boolean> {
  const res = await client.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_lock(hashtext('stock_watch_worker')) AS locked`
  );
  return res.rows[0]?.locked === true;
}

export async function releaseStockWatchAdvisoryLock(client: PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_unlock(hashtext('stock_watch_worker'))`);
}

// ---------------------------------------------------------------------------
// Wynik per (dostawca, towar) — lista „Do ZD” z silnika + sygnały
// ---------------------------------------------------------------------------

export type StockWatchItemWrite = {
  subiektTwId: number;
  supplierId: string;
  runId: string;
  twSymbol: string | null;
  twNazwa: string;
  grtNazwa: string | null;
  scopeMode: "grupa" | "cecha";
  scopeId: number;
  stockQty: number;
  reservedQty: number;
  availableQty: number;
  openZdQty: number;
  openZkUnreservedQty: number;
  salesPeriodQty: number;
  salesPeriodDays: number;
  velocityDaily: number;
  velocityTrend: number | null;
  daysOfCover: number | null;
  runOutDate: string | null;
  bufferDays: number;
  targetQty: number;
  minStockQty: number | null;
  inOrder: boolean;
  orderZdUnits: number;
  orderUnitLabel: string | null;
  orderPieces: number;
  orderIndividualPieces: number;
  orderValue: number | null;
  unitPriceNet: number | null;
  dailyValue: number | null;
  /** Sygnał z czasu dostawy — bez wpływu na ilość. */
  deliveryRisk: ZdDeliveryRisk | null;
  status: StockWatchStatus;
  /** Rola w składzie z Kreatora (zestaw „Składamy”, komplet kupowany, składnik). */
  bomRole: StockWatchBomRole | null;
  /** Strona pary paczka↔sztuka (stan liczony w sztukach na paczce). */
  pairRole: "pack" | "piece" | null;
  /** Co da kompletacja w Subiekcie bez zakupu: złożenie zestawu / rozłożenie kompletu. */
  assemblyKind: StockWatchAssemblyKind | null;
  assemblyQty: number | null;
  assemblyNote: string | null;
};

const ITEM_COLUMNS = [
  "subiekt_tw_id",
  "supplier_id",
  "run_id",
  "tw_symbol",
  "tw_nazwa",
  "grt_nazwa",
  "scope_mode",
  "scope_id",
  "stock_qty",
  "reserved_qty",
  "available_qty",
  "open_zd_qty",
  "open_zk_unreserved_qty",
  "sales_period_qty",
  "sales_period_days",
  "velocity_daily",
  "velocity_trend",
  "days_of_cover",
  "run_out_date",
  "buffer_days",
  "target_qty",
  "min_stock_qty",
  "in_order",
  "order_zd_units",
  "order_unit_label",
  "order_pieces",
  "order_individual_pieces",
  "order_value",
  "unit_price_net",
  "daily_value",
  "delivery_risk",
  "status",
] as const;

/** Kolumny z migracji 191 — zapisywane tylko, gdy migracja jest na bazie. */
const ITEM_BOM_COLUMNS = [
  "bom_role",
  "pair_role",
  "assembly_kind",
  "assembly_qty",
  "assembly_note",
] as const;

let bomColumnsReady: Promise<boolean> | null = null;

/**
 * Czy baza ma kolumny kompletacji (191_stock_watch_bom.sql). Bez nich worker zapisuje
 * jak dotąd, a „Do kompletacji” idzie jako „W normie” (stary CHECK statusu) — żaden
 * fałszywy brak, tylko bez osobnej listy. Wynik pozytywny trzymamy do końca procesu.
 */
async function hasStockWatchBomColumns(): Promise<boolean> {
  bomColumnsReady ??= query<{ n: string }>(
    `SELECT count(*)::text AS n
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'stock_watch_items'
        AND column_name = ANY($1::text[])`,
    [[...ITEM_BOM_COLUMNS]]
  )
    .then((r) => Number(r.rows[0]?.n) === ITEM_BOM_COLUMNS.length)
    .then(
      (ok) => {
        if (!ok) bomColumnsReady = null;
        return ok;
      },
      (e) => {
        // Błąd bazy ≠ brak migracji: zapis bez kolumn zostawiłby stare dane kompletacji
        // przy nowym statusie (ON CONFLICT). Zakres pada jak przy innym błędzie zapisu.
        bomColumnsReady = null;
        throw e;
      }
    );
  return bomColumnsReady;
}

function itemValues(item: StockWatchItemWrite): unknown[] {
  return [
    item.subiektTwId,
    item.supplierId,
    item.runId,
    item.twSymbol,
    item.twNazwa,
    item.grtNazwa,
    item.scopeMode,
    item.scopeId,
    item.stockQty,
    item.reservedQty,
    item.availableQty,
    item.openZdQty,
    item.openZkUnreservedQty,
    item.salesPeriodQty,
    item.salesPeriodDays,
    item.velocityDaily,
    item.velocityTrend,
    item.daysOfCover,
    item.runOutDate,
    item.bufferDays,
    item.targetQty,
    item.minStockQty,
    item.inOrder,
    item.orderZdUnits,
    item.orderUnitLabel,
    item.orderPieces,
    item.orderIndividualPieces,
    item.orderValue,
    item.unitPriceNet,
    item.dailyValue,
    item.deliveryRisk,
    item.status,
  ];
}

function itemBomValues(item: StockWatchItemWrite): unknown[] {
  return [item.bomRole, item.pairRole, item.assemblyKind, item.assemblyQty, item.assemblyNote];
}

/**
 * Zastępuje wynik dostawcy: upsert bieżącej listy, usunięcie towarów,
 * których w tym przebiegu już nie ma (lista = to, co policzył silnik).
 */
export async function replaceSupplierStockWatchItems(
  supplierId: string,
  runId: string,
  items: readonly StockWatchItemWrite[]
): Promise<number> {
  let written = 0;
  const chunkSize = 200;
  const withBom = await hasStockWatchBomColumns();
  const columns: readonly string[] = withBom ? [...ITEM_COLUMNS, ...ITEM_BOM_COLUMNS] : ITEM_COLUMNS;
  const updates = columns
    .filter((c) => c !== "subiekt_tw_id" && c !== "supplier_id")
    .map((c) => `${c} = EXCLUDED.${c}`)
    .concat("computed_at = now()")
    .join(", ");
  for (let start = 0; start < items.length; start += chunkSize) {
    const chunk = items.slice(start, start + chunkSize);
    const params: unknown[] = [];
    const tuples = chunk.map((item) => {
      const values = withBom
        ? [...itemValues(item), ...itemBomValues(item)]
        : itemValues({ ...item, status: item.status === "to_assemble" ? "ok" : item.status });
      const placeholders = values.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${placeholders.join(", ")}, now())`;
    });
    const res = await query(
      `INSERT INTO stock_watch_items (${columns.join(", ")}, computed_at)
       VALUES ${tuples.join(", ")}
       ON CONFLICT (supplier_id, subiekt_tw_id) DO UPDATE SET ${updates}`,
      params
    );
    written += res.rowCount ?? 0;
  }
  await query(
    `DELETE FROM stock_watch_items
      WHERE supplier_id = $1 AND run_id IS DISTINCT FROM $2`,
    [supplierId, runId]
  );
  return written;
}

/**
 * Wyniki dostawców, których zakres zniknął — po kilku dniach poza panelem. Do tego wiersze,
 * których analiza już nie pilnuje (zęby z katalogu, outlet / wycofane): także u dostawców,
 * których zakres się nie przeliczył, żeby sygnały SQL (panel dzienny, Kreator) ich nie liczyły.
 */
export async function pruneStaleStockWatchItems(olderThanDays: number): Promise<number> {
  const res = await query(
    `DELETE FROM stock_watch_items
      WHERE computed_at < now() - ($1::int * interval '1 day')`,
    [olderThanDays]
  );
  await query(
    `DELETE FROM stock_watch_items i
      USING prosba_teeth_products t
      WHERE t.subiekt_tw_id = i.subiekt_tw_id`
  );
  const names = await query<{ supplier_id: string; subiekt_tw_id: number; tw_nazwa: string }>(
    `SELECT supplier_id, subiekt_tw_id, tw_nazwa FROM stock_watch_items`
  );
  const unmonitored = names.rows.filter((r) => !isStockWatchMonitored({ twNazwa: r.tw_nazwa }));
  if (unmonitored.length > 0) {
    await query(
      `DELETE FROM stock_watch_items i
        USING unnest($1::uuid[], $2::int[]) AS x(supplier_id, subiekt_tw_id)
        WHERE i.supplier_id = x.supplier_id AND i.subiekt_tw_id = x.subiekt_tw_id`,
      [unmonitored.map((r) => r.supplier_id), unmonitored.map((r) => r.subiekt_tw_id)]
    );
  }
  await query(
    `DELETE FROM stock_watch_supplier_orders
      WHERE computed_at < now() - ($1::int * interval '1 day')`,
    [olderThanDays]
  );
  return res.rowCount ?? 0;
}

export type StockWatchItem = StockWatchItemWrite & {
  computedAt: string;
  supplierName: string | null;
  rule: StockWatchRule;
  ruleNote: string | null;
  priceDokNr: string | null;
  priceDate: string | null;
};

type ItemRow = Record<string, unknown>;

function mapItem(row: ItemRow): StockWatchItem {
  const rule: StockWatchRule = row.excluded
    ? "excluded"
    : row.on_request
      ? "on_request"
      : "standard";
  return {
    subiektTwId: num(row.subiekt_tw_id),
    supplierId: String(row.supplier_id ?? ""),
    runId: String(row.run_id ?? ""),
    twSymbol: (row.tw_symbol as string | null) ?? null,
    twNazwa: String(row.tw_nazwa ?? ""),
    grtNazwa: (row.grt_nazwa as string | null) ?? null,
    scopeMode: row.scope_mode === "cecha" ? "cecha" : "grupa",
    scopeId: num(row.scope_id),
    stockQty: num(row.stock_qty),
    reservedQty: num(row.reserved_qty),
    availableQty: num(row.available_qty),
    openZdQty: num(row.open_zd_qty),
    openZkUnreservedQty: num(row.open_zk_unreserved_qty),
    salesPeriodQty: num(row.sales_period_qty),
    salesPeriodDays: num(row.sales_period_days),
    velocityDaily: num(row.velocity_daily),
    velocityTrend: numOrNull(row.velocity_trend),
    daysOfCover: numOrNull(row.days_of_cover),
    runOutDate: dateKey(row.run_out_date),
    bufferDays: num(row.buffer_days),
    targetQty: num(row.target_qty),
    minStockQty: numOrNull(row.min_stock_qty),
    inOrder: row.in_order === true,
    orderZdUnits: num(row.order_zd_units),
    orderUnitLabel: (row.order_unit_label as string | null) ?? null,
    orderPieces: num(row.order_pieces),
    orderIndividualPieces: num(row.order_individual_pieces),
    orderValue: numOrNull(row.order_value),
    unitPriceNet: numOrNull(row.unit_price_net),
    dailyValue: numOrNull(row.daily_value),
    deliveryRisk:
      row.delivery_risk === "before_delivery" || row.delivery_risk === "before_next_delivery"
        ? row.delivery_risk
        : null,
    status: row.status as StockWatchStatus,
    bomRole:
      row.bom_role === "assembled_parent" || row.bom_role === "purchased_kit" || row.bom_role === "component"
        ? row.bom_role
        : null,
    pairRole: row.pair_role === "pack" || row.pair_role === "piece" ? row.pair_role : null,
    assemblyKind:
      row.assembly_kind === "assemble" || row.assembly_kind === "disassemble" ? row.assembly_kind : null,
    assemblyQty: numOrNull(row.assembly_qty),
    assemblyNote: (row.assembly_note as string | null) ?? null,
    computedAt: iso(row.computed_at) ?? "",
    supplierName: (row.supplier_name as string | null) ?? null,
    rule,
    ruleNote:
      ((row.excluded_note as string | null) || (row.on_request_note as string | null)) ??
      null,
    priceDokNr: (row.price_dok_nr as string | null) ?? null,
    priceDate: dateKey(row.price_dok_date),
  };
}

const ITEM_SELECT = `SELECT i.*,
            s.name AS supplier_name,
            (e.subiekt_tw_id IS NOT NULL) AS excluded,
            e.note AS excluded_note,
            (r.subiekt_tw_id IS NOT NULL) AS on_request,
            r.note AS on_request_note,
            p.dok_nr AS price_dok_nr,
            p.dok_date AS price_dok_date
       FROM stock_watch_items i
       LEFT JOIN suppliers s ON s.id = i.supplier_id
       LEFT JOIN zd_estimate_exclusions e ON e.subiekt_tw_id = i.subiekt_tw_id
       LEFT JOIN zd_estimate_on_request r ON r.subiekt_tw_id = i.subiekt_tw_id
       LEFT JOIN product_purchase_prices p ON p.subiekt_tw_id = i.subiekt_tw_id
      WHERE NOT EXISTS (
        SELECT 1 FROM prosba_teeth_products t WHERE t.subiekt_tw_id = i.subiekt_tw_id
      )`;

/**
 * Wszystkie wyniki z regułą liczoną na żywo — oznaczenie „Wyklucz” / „Na prośbę”
 * działa w panelu od razu, bez czekania na nocny przebieg.
 */
export async function listStockWatchItems(): Promise<StockWatchItem[]> {
  const res = await query<ItemRow>(ITEM_SELECT);
  return res.rows.map(mapItem).filter(isStockWatchMonitored);
}

/**
 * Outlet / wycofane (także ucięte „WYCOF…”) — reguła z nazwy, jak auto-wykluczenie w Kreatorze ZD
 * (katalog zębów odfiltrowuje `ITEM_SELECT`). Worker ich nie zapisuje, a `pruneStaleStockWatchItems`
 * usuwa wiersze ze starszych przebiegów — filtr przy odczycie działa do tego czasu.
 */
export function isStockWatchMonitored(item: { twNazwa: string }): boolean {
  return !isZdNameAutoExcluded(item.twNazwa);
}

/** Wyszukiwanie po symbolu / nazwie (zakładka reguł) — limit 50. */
export async function searchStockWatchItems(term: string): Promise<StockWatchItem[]> {
  const q = term.trim();
  if (q.length < 2) return [];
  const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const res = await query<ItemRow>(
    `${ITEM_SELECT}
        AND (i.tw_symbol ILIKE $1 OR i.tw_nazwa ILIKE $1)
      ORDER BY (i.tw_symbol ILIKE $2) DESC, i.velocity_daily DESC, i.tw_symbol
      LIMIT 200`,
    [`%${escaped}%`, `${escaped}%`]
  );
  // Filtr nazw po stronie aplikacji — zapas w LIMIT, żeby wycofane nie wypchnęły wyników.
  return res.rows.map(mapItem).filter(isStockWatchMonitored).slice(0, 50);
}

// ---------------------------------------------------------------------------
// Podsumowanie „Do ZD” per dostawca
// ---------------------------------------------------------------------------

export type StockWatchSupplierOrder = {
  supplierId: string;
  supplierName: string | null;
  runId: string | null;
  scopeMode: "grupa" | "cecha";
  scopeId: number;
  dniZapasu: number;
  dataOd: string;
  dataDo: string;
  lineCount: number;
  zdUnitsSum: number;
  orderValue: number;
  unpricedCount: number;
  explodeBomIncomplete: boolean;
  historyFetchFailed: boolean;
  pendingIndividualsError: string | null;
  truncated: boolean;
  /** Czas dostawy (dni kalendarzowe) i kolejne planowe zamówienie. */
  leadDays: number | null;
  leadSource: string | null;
  leadSamples: number | null;
  nextOrderDate: string | null;
  nextOrderDays: number | null;
  computedAt: string;
};

export async function upsertStockWatchSupplierOrder(
  row: Omit<StockWatchSupplierOrder, "supplierName" | "computedAt">
): Promise<void> {
  await query(
    `INSERT INTO stock_watch_supplier_orders
       (supplier_id, run_id, scope_mode, scope_id, dni_zapasu, data_od, data_do,
        line_count, zd_units_sum, order_value, unpriced_count, explode_bom_incomplete,
        history_fetch_failed, pending_individuals_error, truncated,
        lead_days, lead_source, lead_samples, next_order_date, next_order_days, computed_at)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18, $19::date, $20, now())
     ON CONFLICT (supplier_id) DO UPDATE SET
       run_id = EXCLUDED.run_id,
       scope_mode = EXCLUDED.scope_mode,
       scope_id = EXCLUDED.scope_id,
       dni_zapasu = EXCLUDED.dni_zapasu,
       data_od = EXCLUDED.data_od,
       data_do = EXCLUDED.data_do,
       line_count = EXCLUDED.line_count,
       zd_units_sum = EXCLUDED.zd_units_sum,
       order_value = EXCLUDED.order_value,
       unpriced_count = EXCLUDED.unpriced_count,
       explode_bom_incomplete = EXCLUDED.explode_bom_incomplete,
       history_fetch_failed = EXCLUDED.history_fetch_failed,
       pending_individuals_error = EXCLUDED.pending_individuals_error,
       truncated = EXCLUDED.truncated,
       lead_days = EXCLUDED.lead_days,
       lead_source = EXCLUDED.lead_source,
       lead_samples = EXCLUDED.lead_samples,
       next_order_date = EXCLUDED.next_order_date,
       next_order_days = EXCLUDED.next_order_days,
       computed_at = now()`,
    [
      row.supplierId,
      row.runId,
      row.scopeMode,
      row.scopeId,
      row.dniZapasu,
      row.dataOd,
      row.dataDo,
      row.lineCount,
      row.zdUnitsSum,
      row.orderValue,
      row.unpricedCount,
      row.explodeBomIncomplete,
      row.historyFetchFailed,
      row.pendingIndividualsError?.slice(0, 500) ?? null,
      row.truncated,
      row.leadDays,
      row.leadSource,
      row.leadSamples,
      row.nextOrderDate,
      row.nextOrderDays,
    ]
  );
}

export async function listStockWatchSupplierOrders(): Promise<StockWatchSupplierOrder[]> {
  const res = await query<ItemRow>(
    `SELECT o.*, s.name AS supplier_name
       FROM stock_watch_supplier_orders o
       LEFT JOIN suppliers s ON s.id = o.supplier_id`
  );
  return res.rows.map((row) => ({
    supplierId: String(row.supplier_id),
    supplierName: (row.supplier_name as string | null) ?? null,
    runId: (row.run_id as string | null) ?? null,
    scopeMode: row.scope_mode === "cecha" ? "cecha" : "grupa",
    scopeId: num(row.scope_id),
    dniZapasu: num(row.dni_zapasu),
    dataOd: dateKey(row.data_od) ?? "",
    dataDo: dateKey(row.data_do) ?? "",
    lineCount: num(row.line_count),
    zdUnitsSum: num(row.zd_units_sum),
    orderValue: num(row.order_value),
    unpricedCount: num(row.unpriced_count),
    explodeBomIncomplete: row.explode_bom_incomplete === true,
    historyFetchFailed: row.history_fetch_failed === true,
    pendingIndividualsError: (row.pending_individuals_error as string | null) ?? null,
    truncated: row.truncated === true,
    leadDays: numOrNull(row.lead_days),
    leadSource: (row.lead_source as string | null) ?? null,
    leadSamples: numOrNull(row.lead_samples),
    nextOrderDate: dateKey(row.next_order_date),
    nextOrderDays: numOrNull(row.next_order_days),
    computedAt: iso(row.computed_at) ?? "",
  }));
}

export type { StockWatchSupplierSignal } from "@/lib/stock-watch/signal";
export { stockWatchHorizonExtends, stockWatchSignalStale } from "@/lib/stock-watch/signal";
import type { StockWatchSupplierSignal } from "@/lib/stock-watch/signal";

export async function listStockWatchSupplierSignals(): Promise<
  Record<string, StockWatchSupplierSignal>
> {
  // Pozycje tablicy czytane równolegle z agregatu listy „Do ZD”.
  const itemsPromise = listStockWatchItems();
  // Gdy agregat rzuci pierwszy, odrzucenie pozycji nie może zostać nieobsłużone.
  itemsPromise.catch(() => undefined);
  const res = await query<{
    supplier_id: string;
    dni_zapasu: unknown;
    data_do: unknown;
    lead_days: unknown;
    next_order_date: unknown;
    next_order_days: unknown;
    computed_at: unknown;
    line_count: unknown;
    order_value: unknown;
    unpriced_count: unknown;
    urgent_symbol: string | null;
    urgent_name: string | null;
    urgent_cover: unknown;
  }>(
    `WITH lines AS (
       SELECT i.*,
              (e.subiekt_tw_id IS NULL AND r.subiekt_tw_id IS NULL) AS standard,
              (i.in_order AND e.subiekt_tw_id IS NULL
                 AND (r.subiekt_tw_id IS NULL OR i.order_individual_pieces > 0)) AS do_zd
         FROM stock_watch_items i
         LEFT JOIN zd_estimate_exclusions e ON e.subiekt_tw_id = i.subiekt_tw_id
         LEFT JOIN zd_estimate_on_request r ON r.subiekt_tw_id = i.subiekt_tw_id
     ),
     agg AS (
       SELECT supplier_id,
              count(*) FILTER (WHERE do_zd) AS line_count,
              coalesce(sum(order_value) FILTER (WHERE do_zd AND order_zd_units > 0), 0) AS order_value,
              count(*) FILTER (WHERE do_zd AND order_zd_units > 0 AND order_value IS NULL) AS unpriced_count
         FROM lines
        GROUP BY supplier_id
     ),
     urgent AS (
       SELECT DISTINCT ON (supplier_id) supplier_id, tw_symbol, tw_nazwa, days_of_cover
         FROM lines
        WHERE do_zd
        ORDER BY supplier_id, days_of_cover ASC NULLS LAST
     )
     SELECT o.supplier_id, o.dni_zapasu, o.data_do, o.lead_days, o.next_order_date,
            o.next_order_days, o.computed_at,
            a.line_count, a.order_value, a.unpriced_count,
            u.tw_symbol AS urgent_symbol, u.tw_nazwa AS urgent_name, u.days_of_cover AS urgent_cover
       FROM stock_watch_supplier_orders o
       LEFT JOIN agg a ON a.supplier_id = o.supplier_id
       LEFT JOIN urgent u ON u.supplier_id = o.supplier_id`
  );
  // „N pilne” / „przed dostawą” liczone tą samą funkcją co tablica Braków: filtr zębów i WYCOF,
  // towar wspólny tylko u jednego dostawcy, towar w drodze nie jest pilny.
  // Liczniki pilności zależą tylko od pozycji (propozycje Do ZD idą z SQL powyżej).
  const board = buildStockWatchDashboard(await itemsPromise, []);
  const boardById = new Map(board.suppliers.map((s) => [s.supplierId, s]));
  const out: Record<string, StockWatchSupplierSignal> = {};
  for (const row of res.rows) {
    const boardRow = boardById.get(String(row.supplier_id));
    out[String(row.supplier_id)] = {
      lineCount: num(row.line_count),
      orderValue: Math.round(num(row.order_value) * 100) / 100,
      unpricedCount: num(row.unpriced_count),
      criticalCount: boardRow ? boardRow.emptyNoIncoming + boardRow.critical : 0,
      // Szeroko (także brak / ≤ 48 h), jak dotąd — panel dzienny pokazuje z tego „Do kolejnej dostawy”.
      beforeDeliveryCount: boardRow?.atRiskBeforeDelivery ?? 0,
      mostUrgent:
        row.urgent_name != null
          ? { twSymbol: row.urgent_symbol, twNazwa: row.urgent_name, daysOfCover: numOrNull(row.urgent_cover) }
          : null,
      dniZapasu: num(row.dni_zapasu),
      leadDays: numOrNull(row.lead_days),
      nextOrderDate: dateKey(row.next_order_date),
      nextOrderDays: numOrNull(row.next_order_days),
      dataDo: dateKey(row.data_do) ?? "",
      computedAt: iso(row.computed_at) ?? "",
    };
  }
  return out;
}

/** Aktywni dostawcy z / bez zakresu w kreatorze ZD — tylko zmapowani wchodzą do analizy. */
export async function getSupplierScopeCoverage(): Promise<{ active: number; mapped: number }> {
  const res = await query<{ active: string; mapped: string }>(
    `SELECT count(DISTINCT s.id)::text AS active,
            count(DISTINCT z.supplier_id)::text AS mapped
       FROM suppliers s
       LEFT JOIN zd_estimate_supplier_scopes z ON z.supplier_id = s.id
      WHERE COALESCE(s.is_active, true)`
  );
  return { active: num(res.rows[0]?.active), mapped: num(res.rows[0]?.mapped) };
}

// ---------------------------------------------------------------------------
// Ceny zakupu (linie ZD)
// ---------------------------------------------------------------------------

export type ProductPurchasePrice = {
  subiektTwId: number;
  priceNet: number;
  dokId: number;
  dokNr: string | null;
  dokDate: string | null;
};

/** Ceny z ostatniego ZD za jednostkę karty Subiekta (ręcznie wpisana cena paczki przeliczona — `zdPriceToCardUnit`). */
export async function loadProductPurchasePrices(): Promise<Map<number, ProductPurchasePrice>> {
  const res = await query<ItemRow>(
    `SELECT p.subiekt_tw_id, p.price_net, p.dok_id, p.dok_nr, p.dok_date,
            pk.units_per_package, pk.document_unit_mode, ref.median AS pre_rule_median
       FROM product_purchase_prices p
       LEFT JOIN zd_estimate_packaging pk ON pk.subiekt_tw_id = p.subiekt_tw_id
       LEFT JOIN LATERAL (
         SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY l.price_net) AS median
           FROM zd_purchase_lines l
          WHERE pk.document_unit_mode = 'packages'
            AND l.subiekt_tw_id = p.subiekt_tw_id
            AND l.price_net > 0
            AND l.dok_date <= pk.created_at::date
       ) ref ON true`
  );
  const map = new Map<number, ProductPurchasePrice>();
  for (const row of res.rows) {
    map.set(num(row.subiekt_tw_id), {
      subiektTwId: num(row.subiekt_tw_id),
      priceNet: zdPriceToCardUnit(
        num(row.price_net),
        row.units_per_package == null
          ? null
          : {
              unitsPerPackage: num(row.units_per_package),
              documentUnitMode: row.document_unit_mode as ZdPackagingDocumentUnitMode,
              preRuleMedianPrice: numOrNull(row.pre_rule_median),
            }
      ),
      dokId: num(row.dok_id),
      dokNr: (row.dok_nr as string | null) ?? null,
      dokDate: dateKey(row.dok_date),
    });
  }
  return map;
}

/**
 * Zapis ceny tylko gdy dokument jest nowszy (albo ten sam dzień i wyższy dok_id)
 * — porządek harvestu nie ma znaczenia.
 */
export async function upsertProductPurchasePrices(
  rows: readonly {
    subiektTwId: number;
    priceNet: number;
    dokId: number;
    dokNr: string | null;
    dokDate: string | null;
    khId: number | null;
  }[]
): Promise<number> {
  if (!rows.length) return 0;
  const params: unknown[] = [];
  const tuples = rows.map((r) => {
    params.push(r.subiektTwId, r.priceNet, r.dokId, r.dokNr, r.dokDate, r.khId);
    const b = params.length - 6;
    return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}::date, $${b + 6}, now())`;
  });
  const res = await query(
    `INSERT INTO product_purchase_prices
       (subiekt_tw_id, price_net, dok_id, dok_nr, dok_date, kh_id, updated_at)
     VALUES ${tuples.join(", ")}
     ON CONFLICT (subiekt_tw_id) DO UPDATE SET
       price_net = EXCLUDED.price_net,
       dok_id = EXCLUDED.dok_id,
       dok_nr = EXCLUDED.dok_nr,
       dok_date = EXCLUDED.dok_date,
       kh_id = EXCLUDED.kh_id,
       updated_at = now()
     WHERE (COALESCE(EXCLUDED.dok_date, DATE '1900-01-01'), EXCLUDED.dok_id)
         > (COALESCE(product_purchase_prices.dok_date, DATE '1900-01-01'), product_purchase_prices.dok_id)`,
    params
  );
  return res.rowCount ?? 0;
}

export type ZdPurchaseLineRow = {
  subiektTwId: number;
  dokId: number;
  dokNr: string | null;
  dokDate: string | null;
  khId: number | null;
  /** Jednostki dokumentu ZD (przy opakowaniach: paczki). */
  qty: number;
  priceNet: number | null;
  /**
   * ZD sprzed założenia reguły „paczki” — ilość w sztukach karty, nie w paczkach (np. ProBase Hot:
   * ZD 20 i 40 worków sprzed reguły 20 szt./karton). Tylko w listZdPurchaseLinesForTw.
   */
  qtyInPieces?: boolean;
  /**
   * Pierwsza faktura FZ do tego ZD (także do ZD „resztowego” z niego) — data jak w czasach dostaw:
   * przyjęcie na magazyn, bez niej wystawienie. null = bez faktury (w drodze albo zamknięte bez FZ).
   * Tylko w historii karty produktu (listZdPurchaseLinesForTw).
   */
  fzDate?: string | null;
  fzNr?: string | null;
  /** Ile FZ do tego ZD (dostawy częściowe). */
  fzCount?: number;
  /** ZD zrealizowany w Subiekcie — bez FZ to „faktura niepowiązana” (np. przez PZ), nie „w drodze”. null = brak ZD w kopii. */
  zdDone?: boolean | null;
};

/**
 * Linie ZD do historii zakupów (karta produktu). Ten sam ZD odczytany ponownie nadpisuje linię.
 * Tablice + unnest: jedno zapytanie bez limitu 65 535 parametrów (porcja harvestu może mieć tysiące linii).
 */
export async function upsertZdPurchaseLines(rows: readonly ZdPurchaseLineRow[]): Promise<number> {
  if (!rows.length) return 0;
  // Ten sam (ZD, towar) dwa razy w jednym INSERT … ON CONFLICT rzuca błąd — zostaje ostatni.
  const byKey = new Map<string, ZdPurchaseLineRow>();
  for (const r of rows) byKey.set(`${r.dokId}:${r.subiektTwId}`, r);
  const list = [...byKey.values()];
  const res = await query(
    `INSERT INTO zd_purchase_lines
       (dok_id, subiekt_tw_id, dok_nr, dok_date, kh_id, qty, price_net, updated_at)
     SELECT t.dok_id, t.tw, t.dok_nr, t.dok_date, t.kh_id, t.qty, t.price_net, now()
       FROM unnest($1::int[], $2::int[], $3::text[], $4::date[], $5::int[], $6::numeric[], $7::numeric[])
         AS t(dok_id, tw, dok_nr, dok_date, kh_id, qty, price_net)
     ON CONFLICT (dok_id, subiekt_tw_id) DO UPDATE SET
       dok_nr = EXCLUDED.dok_nr,
       dok_date = EXCLUDED.dok_date,
       kh_id = EXCLUDED.kh_id,
       qty = EXCLUDED.qty,
       price_net = EXCLUDED.price_net,
       updated_at = now()`,
    [
      list.map((r) => r.dokId),
      list.map((r) => r.subiektTwId),
      list.map((r) => r.dokNr),
      list.map((r) => r.dokDate),
      list.map((r) => r.khId),
      list.map((r) => r.qty),
      list.map((r) => r.priceNet),
    ]
  );
  return res.rowCount ?? 0;
}

/** Historia zakupów towarów (najnowsze pierwsze) — karta produktu w Kreatorze. */
export async function listZdPurchaseLinesForTw(
  twIds: readonly number[],
  sinceDate: string,
  limit = 40,
  /** Wiele towarów naraz (wykrywanie „na prośbę” dla listy) — wyższy sufit niż karta jednego towaru. */
  maxLimit = 200
): Promise<ZdPurchaseLineRow[]> {
  const ids = [...new Set(twIds.map((x) => Math.trunc(x)).filter((x) => x > 0))];
  if (!ids.length) return [];
  // FZ wskazuje ZD przez do_dok_id (jak w subiekt-lead-times); ZD resztowy wskazuje ZD, z którego powstał.
  // Data faktury: przyjęcie na magazyn, bez niej wystawienie — „kiedy faktura była wpisana”.
  const res = await query<ItemRow>(
    `SELECT l.subiekt_tw_id, l.dok_id, l.dok_nr, l.dok_date, l.kh_id, l.qty, l.price_net,
            f.fz_date, f.fz_nr, f.fz_count, zd.status AS zd_status,
            (pk.document_unit_mode = 'packages' AND l.dok_date <= pk.created_at::date) AS qty_in_pieces
       FROM zd_purchase_lines l
       LEFT JOIN zd_estimate_packaging pk ON pk.subiekt_tw_id = l.subiekt_tw_id
       LEFT JOIN subiekt_purchase_docs zd ON zd.dok_id = l.dok_id AND zd.typ = $5
       LEFT JOIN LATERAL (
         SELECT min(coalesce(fz.data_mag, fz.data_wyst)) AS fz_date,
                (array_agg(fz.nr_pelny ORDER BY coalesce(fz.data_mag, fz.data_wyst), fz.dok_id))[1] AS fz_nr,
                count(*) AS fz_count
           FROM subiekt_purchase_docs fz
          WHERE fz.typ = $4
            AND (fz.do_dok_id = l.dok_id
                 OR fz.do_dok_id IN (SELECT z.dok_id FROM subiekt_purchase_docs z
                                      WHERE z.typ = $5 AND z.do_dok_id = l.dok_id))
       ) f ON f.fz_count > 0
      WHERE l.subiekt_tw_id = ANY($1::int[]) AND l.dok_date >= $2::date
      ORDER BY coalesce(f.fz_date, l.dok_date) DESC, l.dok_id DESC
      LIMIT $3`,
    [ids, sinceDate, Math.min(maxLimit, Math.max(1, Math.trunc(limit))), SUBIEKT_DOC_TYPE_FZ, SUBIEKT_DOC_TYPE_ZD]
  );
  return res.rows.map((r) => ({
    subiektTwId: num(r.subiekt_tw_id),
    dokId: num(r.dok_id),
    dokNr: (r.dok_nr as string | null) ?? null,
    dokDate: dateKey(r.dok_date),
    khId: r.kh_id == null ? null : num(r.kh_id),
    qty: num(r.qty),
    priceNet: r.price_net == null ? null : num(r.price_net),
    qtyInPieces: r.qty_in_pieces === true,
    fzDate: dateKey(r.fz_date),
    fzNr: (r.fz_nr as string | null) ?? null,
    fzCount: r.fz_count == null ? 0 : num(r.fz_count),
    zdDone: r.zd_status == null ? null : num(r.zd_status) === SUBIEKT_ZD_STATUS_DONE,
  }));
}

export async function listZdIndexPendingPriceHarvest(limit: number): Promise<
  { dokId: number; dokDate: string | null; khId: number | null }[]
> {
  const res = await query<ItemRow>(
    `SELECT dok_id, dok_data_wyst, subiekt_kh_id
       FROM subiekt_zd_index
      WHERE price_harvested_at IS NULL
      ORDER BY dok_data_wyst DESC NULLS LAST, dok_id DESC
      LIMIT $1`,
    [limit]
  );
  return res.rows.map((row) => ({
    dokId: num(row.dok_id),
    dokDate: dateKey(row.dok_data_wyst),
    khId: numOrNull(row.subiekt_kh_id),
  }));
}

export async function markZdIndexPriceHarvested(dokIds: readonly number[]): Promise<void> {
  if (!dokIds.length) return;
  await query(
    `UPDATE subiekt_zd_index SET price_harvested_at = now() WHERE dok_id = ANY($1::int[])`,
    [dokIds]
  );
}

export async function countZdIndexPendingPriceHarvest(): Promise<number> {
  const res = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM subiekt_zd_index WHERE price_harvested_at IS NULL`
  );
  return num(res.rows[0]?.n);
}

export type StockWatchOffPlanSupplier = {
  supplierId: string;
  supplierName: string;
  /** Towary (Standard), które skończą się przed dostawą zamówienia złożonego dziś. */
  count: number;
  nextOrderDate: string | null;
  /** Dostawca „na żądanie” — brak daty planu jest wtedy normalny. */
  onDemand: boolean;
};

/**
 * „Zamów dziś poza planem” (panel dzienny): dostawcy bez planowego zamówienia
 * na dziś, u których coś skończy się przed dostawą zamówienia złożonego dziś.
 * Reguły „Wyklucz” / „Na prośbę” na żywo; wyniki starsze niż 2 dni pomijane.
 */
export async function listStockWatchOffPlanSuppliers(
  todayKey: string
): Promise<StockWatchOffPlanSupplier[]> {
  const res = await query<{
    supplier_id: string;
    name: string;
    n: string;
    next_date: unknown;
    on_demand: boolean | null;
  }>(
    // Towar wspólnego zakresu liczy się raz, u właściciela (wiersz z pozycją „Do ZD”) — jak `uniqueByProduct`
    // w tablicy Braki; bez tego panel pokazywał „1” u dwóch dostawców za ten sam towar.
    `WITH owner AS (
       SELECT DISTINCT ON (i.subiekt_tw_id) i.subiekt_tw_id, i.supplier_id, i.delivery_risk
         FROM stock_watch_items i
        WHERE i.computed_at > now() - interval '2 days'
        ORDER BY i.subiekt_tw_id, i.in_order DESC, i.supplier_id
     )
     SELECT i.supplier_id, s.name, count(*)::text AS n, ss.computed_next_date AS next_date,
            s.order_on_demand AS on_demand
       FROM owner i
       JOIN suppliers s ON s.id = i.supplier_id
       LEFT JOIN supplier_schedules ss ON ss.supplier_id = i.supplier_id
       LEFT JOIN zd_estimate_exclusions e ON e.subiekt_tw_id = i.subiekt_tw_id
       LEFT JOIN zd_estimate_on_request r ON r.subiekt_tw_id = i.subiekt_tw_id
      WHERE i.delivery_risk = 'before_delivery'
        AND e.subiekt_tw_id IS NULL
        AND r.subiekt_tw_id IS NULL
        AND COALESCE(s.is_active, true)
        AND (ss.computed_next_date IS NULL OR ss.computed_next_date > $1::date)
      GROUP BY i.supplier_id, s.name, ss.computed_next_date, s.order_on_demand
      ORDER BY count(*) DESC, s.name`,
    [todayKey]
  );
  return res.rows.map((r) => ({
    supplierId: r.supplier_id,
    supplierName: r.name,
    count: num(r.n),
    nextOrderDate: dateKey(r.next_date),
    onDemand: r.on_demand === true,
  }));
}
