/**
 * Dostawcy, u których dziś (Warszawa) powstało albo zostało powiązane ZD w Kreatorze — panel dzienny przenosi ich
 * z „Do zamówienia” / „Zamów wcześniej” do „Zrobione dziś”, bo nocna analiza Braki o tym ZD jeszcze nie wie. Tylko serwer.
 */
import { isUndefinedTableError, query } from "@/lib/db/pool";

export type ZdTodaySupplier = { id: string; name: string };

export async function listSuppliersWithZdLinkedToday(todayKey: string): Promise<ZdTodaySupplier[]> {
  try {
    const res = await query<ZdTodaySupplier>(
      // Po zakresie Kreatora (grupa / cecha), nie po kontrahencie: jeden kontrahent Subiekta bywa kilkoma dostawcami OnTime.
      // Nazwa z karty: po wysyłce jako „Główne” termin się przesuwa i wiersz nie ma nazwy z harmonogramu.
      // Wspólny zakres dwóch dostawców: gdy oba znają kontrahenta, liczy się tylko ten, u którego powstało ZD
      // (bez tego sąsiad z innym kontrahentem trafiał do „Zrobione dziś”).
      `SELECT DISTINCT z.supplier_id AS id, s.name AS name
         FROM zd_estimate_order_snapshots h
         JOIN zd_estimate_supplier_scopes z
           ON (h.scope_mode = 'grupa' AND z.mode = 'grupa' AND z.grupa_id = h.grt_id)
           OR (h.scope_mode = 'cecha' AND z.mode = 'cecha' AND z.cecha_id = h.cecha_id)
         JOIN suppliers s ON s.id = z.supplier_id
        WHERE (h.linked_at AT TIME ZONE 'Europe/Warsaw')::date = $1::date
          AND (h.supplier_kh_id IS NULL OR s.subiekt_kh_id IS NULL OR s.subiekt_kh_id = h.supplier_kh_id)`,
      [todayKey]
    );
    return res.rows.map((r) => ({ id: r.id, name: r.name ?? "" }));
  } catch (e) {
    if (isUndefinedTableError(e)) return [];
    throw e;
  }
}
