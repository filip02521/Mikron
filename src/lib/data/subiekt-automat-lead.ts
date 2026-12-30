/**
 * Czas dostawy dla automatu ZD: wszystkie ZD → FZ z kopii dokumentów Subiekta (`subiekt_purchase_docs`), tą samą
 * analizą co nocna synchronizacja (`analyzeSubiektLeadTimes`, bez FZ z końca miesiąca). Potrzebne dla dostawców
 * „OSOBNO”: synchronizacja ich pomija (Subiekt nie rozróżnia zamówień głównych i uzupełniających), a automat
 * zamawia jak każde ZD. Tylko serwer.
 */
import { query } from "@/lib/db/pool";
import type { DeliveryStatsSampleRow } from "@/lib/orders/delivery-stats-samples";
import { analyzeSubiektLeadTimes, SUBIEKT_DOC_TYPE_FZ, SUBIEKT_DOC_TYPE_ZD } from "@/lib/orders/subiekt-lead-times";
import type { ZdLineLead } from "@/lib/orders/zd-order-horizon";

/** supplier_id → próbki w kształcie `delivery_stats_samples` (źródło subiekt, „Główne”). */
export async function loadSubiektLeadRowsBySupplier(supplierIds: readonly string[]): Promise<Map<string, DeliveryStatsSampleRow[]>> {
  const out = new Map<string, DeliveryStatsSampleRow[]>();
  if (!supplierIds.length) return out;
  const kh = await query<{ supplier_id: string; kh: number }>(
    `SELECT id AS supplier_id, subiekt_kh_id AS kh FROM suppliers WHERE id = ANY($1::uuid[]) AND subiekt_kh_id IS NOT NULL
     UNION
     SELECT supplier_id, subiekt_kh_id AS kh FROM supplier_subiekt_kh_aliases WHERE supplier_id = ANY($1::uuid[])`,
    [supplierIds]
  );
  if (!kh.rows.length) return out;
  const supplierByKh = new Map(kh.rows.map((r) => [Number(r.kh), r.supplier_id]));
  const docs = await query<{
    dok_id: number;
    typ: number;
    kh_id: number | null;
    data_wyst: string | null;
    data_mag: string | null;
    status: number | null;
    do_dok_id: number | null;
  }>(
    `SELECT dok_id, typ, kh_id, to_char(data_wyst, 'YYYY-MM-DD') AS data_wyst,
            to_char(data_mag, 'YYYY-MM-DD') AS data_mag, status, do_dok_id
       FROM subiekt_purchase_docs WHERE kh_id = ANY($1::int[])`,
    [[...supplierByKh.keys()]]
  );
  const { samples } = analyzeSubiektLeadTimes(
    docs.rows.map((r) => ({
      dokId: r.dok_id,
      typ: r.typ,
      khId: r.kh_id,
      dataWyst: r.data_wyst,
      dataMag: r.data_mag,
      status: r.status,
      doDokId: r.do_dok_id,
    }))
  );
  for (const s of samples) {
    const supplierId = supplierByKh.get(s.khId);
    if (!supplierId) continue;
    const list = out.get(supplierId) ?? [];
    list.push({
      supplier_id: supplierId,
      order_id: null,
      placement_date: s.placementDate,
      delivery_date: s.deliveryDate,
      first_delivery_date: s.firstDeliveryDate,
      business_days_full: s.businessDaysFull,
      business_days_first: s.businessDaysFirst,
      order_type: "Glowne",
      is_teeth: false,
      source: "subiekt",
    });
    out.set(supplierId, list);
  }
  return out;
}

/**
 * Czas dostawy z pozycji ZD: od ZD do pierwszej faktury do niego, ostatnie 12 miesięcy, każda pozycja raz. W próbkach dostawcy każde ZD
 * waży tyle samo, więc małe ZD na towar, którego dostawca nie ma, ważyło tyle co sto pozycji, które przyszły w dwa tygodnie.
 * Zasady jak w `analyzeSubiektLeadTimes`: ZD resztowe należy do pierwotnego, faktura tego samego kontrahenta. Data z ostatniego dnia miesiąca
 * jest niepewna, ale tu ważna jest tylko pierwsza dostawa. Dlatego liczy się też ZD z otwartą resztą albo z taką datą późniejszej faktury.
 * Kontrahent wspólny dla kilku dostawców nie mówi, czyje to ZD, więc go nie ma.
 */
export async function loadSubiektLineLeadBySupplier(supplierIds: readonly string[], todayKey: string): Promise<Map<string, ZdLineLead>> {
  if (!supplierIds.length) return new Map();
  const { rows } = await query<{ supplier_id: string } & ZdLineLead>(
    `WITH RECURSIVE kh AS (
       SELECT kh, min(supplier_id::text) AS supplier_id
         FROM (SELECT subiekt_kh_id AS kh, id AS supplier_id FROM suppliers
               UNION SELECT subiekt_kh_id, supplier_id FROM supplier_subiekt_kh_aliases) k
        WHERE kh > 0 GROUP BY kh HAVING count(*) = 1
     ), lancuch AS (
       SELECT kh.supplier_id, zd.kh_id, zd.dok_id AS poczatek, zd.dok_id, 0 AS n
         FROM kh JOIN subiekt_purchase_docs zd ON zd.kh_id = kh.kh AND zd.typ = $3
        WHERE kh.supplier_id = ANY($1::text[]) AND zd.data_wyst BETWEEN $2::date - 365 AND $2::date
          AND NOT EXISTS (SELECT 1 FROM subiekt_purchase_docs p WHERE p.dok_id = zd.do_dok_id AND p.typ = $3 AND p.kh_id = zd.kh_id)
       UNION
       SELECT l.supplier_id, l.kh_id, l.poczatek, z.dok_id, l.n + 1
         FROM lancuch l JOIN subiekt_purchase_docs z ON z.do_dok_id = l.dok_id AND z.typ = $3 AND z.kh_id = l.kh_id
        WHERE l.n < 20
     ), dostawy AS (
       SELECT l.supplier_id, l.poczatek, min(coalesce(fz.data_mag, fz.data_wyst))::date AS dzien
         FROM lancuch l JOIN subiekt_purchase_docs fz ON fz.do_dok_id = l.dok_id AND fz.typ = $4 AND fz.kh_id = l.kh_id
        WHERE coalesce(fz.data_mag, fz.data_wyst)::date <= $2::date
        GROUP BY 1, 2
     )
     SELECT d.supplier_id, percentile_disc(0.5) WITHIN GROUP (ORDER BY d.dzien - x.dok_date)::int AS p50,
            percentile_disc(0.9) WITHIN GROUP (ORDER BY d.dzien - x.dok_date)::int AS p90, count(*)::int AS count
       FROM dostawy d JOIN zd_purchase_lines x ON x.dok_id = d.poczatek
      WHERE d.dzien >= x.dok_date AND extract(month FROM d.dzien + 1) = extract(month FROM d.dzien)
      GROUP BY 1`,
    [supplierIds, todayKey, SUBIEKT_DOC_TYPE_ZD, SUBIEKT_DOC_TYPE_FZ]
  );
  return new Map(rows.map(({ supplier_id, p50, p90, count }) => [supplier_id, { p50, p90, count }]));
}
