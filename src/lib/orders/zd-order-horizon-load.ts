/**
 * Dane do horyzontu zamówienia (harmonogram, interwał, kwantyle dostaw) —
 * wspólne dla Kreatora ZD (opcja „czas dostawy”) i nocnego przebiegu (sygnały).
 */

import type { SupplierWithSchedule } from "@/types/database";
import { resolveSupplierInterval } from "@/lib/orders/dates";
import { isSupplierOrderOnDemand } from "@/lib/orders/supplier-on-demand";
import {
  loadDeliveryEtaQuantilesForSupplierIds,
  pickQuantilesForOrderType,
} from "@/lib/orders/delivery-eta-quantiles-load";
import { resolveZdOrderHorizon, type ZdLineLead, type ZdOrderHorizon } from "@/lib/orders/zd-order-horizon";
import { quantilesFromSampleRows, selectSamplesForStats } from "@/lib/orders/delivery-stats-samples";
import { loadSubiektLeadRowsBySupplier, loadSubiektLineLeadBySupplier } from "@/lib/data/subiekt-automat-lead";
import { createAdminClient } from "@/lib/db/admin";
import { parseVacationPeriodRow, type VacationPeriod } from "@/lib/orders/vacations";

/** Aktywne urlopy dostawców, które jeszcze trwają albo są przed nami. Błąd odczytu = bez urlopów (jak przed zmianą). */
async function loadActiveVacationsBySupplier(
  supplierIds: readonly string[],
  todayKey: string
): Promise<Map<string, VacationPeriod[]>> {
  const out = new Map<string, VacationPeriod[]>();
  if (supplierIds.length === 0) return out;
  const { data, error } = await createAdminClient()
    .from("vacations")
    .select("supplier_id, start_date, end_date, last_order_date")
    .in("supplier_id", [...supplierIds])
    .eq("active", true)
    .gte("end_date", todayKey);
  if (error) {
    console.error("[zd-order-horizon] urlopy dostawców", error);
    return out;
  }
  for (const row of (data ?? []) as { supplier_id: string; start_date: string; end_date: string; last_order_date: string }[]) {
    const period = parseVacationPeriodRow(row);
    if (!period) continue;
    const list = out.get(row.supplier_id) ?? [];
    list.push(period);
    out.set(row.supplier_id, list);
  }
  return out;
}

export async function loadZdOrderHorizons(input: {
  suppliers: readonly SupplierWithSchedule[];
  stockDaysBySupplierId: ReadonlyMap<string, number>;
  todayKey: string;
}): Promise<Map<string, ZdOrderHorizon>> {
  const quantiles = await loadDeliveryEtaQuantilesForSupplierIds(
    input.suppliers.map((s) => s.id)
  );
  // Automat u dostawców „OSOBNO”: czas dostawy ze wszystkich ZD → FZ z Subiekta (statystyki panelu bez zmian).
  const osobno = input.suppliers.filter((s) => s.stats_mode === "OSOBNO").map((s) => s.id);
  const automatRows = await loadSubiektLeadRowsBySupplier(osobno).catch((e: unknown) => {
    console.error("[zd-order-horizon] ZD → FZ z Subiekta dla automatu", e);
    return new Map<string, never[]>();
  });
  // Czas dostawy bez braków. Błąd odczytu = pomiar z zamówień, a nie brak Kreatora.
  const lineLeads = await loadSubiektLineLeadBySupplier(input.suppliers.map((s) => s.id), input.todayKey).catch((e: unknown) => {
    console.error("[zd-order-horizon] czas dostawy z pozycji ZD", e);
    return new Map<string, ZdLineLead>();
  });
  const vacationsBySupplierId = await loadActiveVacationsBySupplier(
    input.suppliers.map((s) => s.id),
    input.todayKey
  );
  const out = new Map<string, ZdOrderHorizon>();
  for (const s of input.suppliers) {
    const stockDays = input.stockDaysBySupplierId.get(s.id);
    if (stockDays == null) continue;
    const bucket = pickQuantilesForOrderType(
      quantiles.bySupplierId[s.id],
      s.stats_mode,
      "Glowne"
    );
    out.set(
      s.id,
      resolveZdOrderHorizon({
        todayKey: input.todayKey,
        stockDays,
        onDemand: isSupplierOrderOnDemand(s),
        nextOrderDate: s.schedule?.computed_next_date ?? null,
        interval: resolveSupplierInterval(s.interval_raw, s.interval_weeks),
        vacations: vacationsBySupplierId.get(s.id) ?? [],
        location: s.location,
        lead: bucket ? { p50: bucket.p50, p90: bucket.p90, nOrders: bucket.nOrders, p50FirstReceipt: bucket.firstReceiptP50, p90FirstReceipt: bucket.firstReceiptP90 } : null,
        lineLead: lineLeads.get(s.id) ?? null,
        automatLead: (() => {
          const rows = automatRows.get(s.id);
          if (!rows?.length) return null;
          const q = quantilesFromSampleRows(selectSamplesForStats(rows), "Glowne", "LACZNIE");
          return { p50: q.p50, p90: q.p90, nOrders: q.nOrders, p90FirstReceipt: q.firstReceiptP90 };
        })(),
      })
    );
  }
  return out;
}
