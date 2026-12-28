import { readFile } from "fs/promises";
import { fetchGadkiPageData, fetchGadkiSite } from "@/lib/data/external-warehouse-gadki";
import { fetchSalesBugReports } from "@/lib/data/sales-bug-reports";
import { fetchTeethQueue } from "@/lib/data/teeth-queue";
import { isScheduledItem } from "@/lib/data/teeth-queue-shared";
import { withClient } from "@/lib/db/pool";
import { migrationFiles, migrationKey } from "@/lib/db/migrations";
import { fetchCronMonitorSnapshot } from "@/lib/services/cron-monitor";
import { cut, has, type FirmaParams, withoutCredentials } from "@/lib/services/firma-params";
import { setRule } from "@/lib/orders/firma-zd-lines";
import { listZdPurchaseLinesForTw } from "@/lib/stock-watch/data";
import { folderForDbPrefix } from "@/lib/storage/local";

/**
 * Druga część widoków `/api/firma/<widok>`: towar, magazyn zewnętrzny, wysłane ZD, potwierdzenia, przyjęcia, cenniki, cła, zęby,
 * nieobecności, stan systemu, pliki i odczyt pojedynczych tabel. Własne zapytania idą w transakcji tylko do odczytu.
 */
type Row = Record<string, unknown>;

/** Transakcja READ ONLY i limit czasu: ciężki odczyt nie blokuje OnTime. Wiersz wraca jako JSON, więc data zostaje datą, a liczba liczbą. */
async function read(sql: string, args: unknown[] = []): Promise<Row[]> {
  return withClient(async (client) => {
    await client.query("BEGIN READ ONLY");
    try {
      await client.query("SET LOCAL statement_timeout = '20s'");
      const { rows } = await client.query<{ w: Row }>(`SELECT row_to_json(t) AS w FROM (${sql}) t`, args);
      return rows.map((r) => r.w);
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
    }
  });
}

/** Lista z liczbą wszystkich trafień. `order` to kolumny z `sql`. */
async function page(sql: string, order: string, limit: number, args: unknown[] = []) {
  const rows = await read(`SELECT x.*, count(*) OVER ()::int AS "_razem" FROM (${sql}) x ORDER BY ${order} LIMIT ${limit}`, args);
  const razem = Number(rows[0]?._razem ?? 0);
  for (const r of rows) delete r._razem;
  return { razem, pokazano: rows.length, lista: rows };
}

/** Wzorzec ILIKE „zawiera”; pusty filtr przepuszcza wszystko, także wiersze bez wartości (`$n = '%%'`). */
export const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
const match = (n: number, ...columns: string[]) => `($${n} = '%%' OR ${columns.map((c) => `${c} ILIKE $${n}`).join(" OR ")})`;

const ZD_W_OPAKOWANIACH = "ZD w opakowaniach";

/** Wszystko o towarze w jednym miejscu: dostawcy, stan z nocy, sprzedaż, opakowanie, zakupy, Gądki, karta celna, prośby. */
async function towar({ dostawca, q, limit }: FirmaParams) {
  if (!q && !dostawca) return { uwaga: "Podaj q (symbol, nazwa, kod albo twId) lub dostawcę.", razem: 0, pokazano: 0, lista: [] };
  const found = await page(
    `SELECT k.id AS "twId", max(k.symbol) AS symbol, max(k.nazwa) AS nazwa, max(k.plu) AS plu
       FROM (SELECT subiekt_tw_id AS id, symbol, name AS nazwa, plu FROM subiekt_products
             UNION ALL SELECT subiekt_tw_id, tw_symbol, tw_nazwa, NULL FROM stock_watch_items
             UNION ALL SELECT subiekt_tw_id, tw_symbol, tw_nazwa, NULL FROM zd_product_supplier_assignments) k
      WHERE (${match(1, "k.symbol", "k.nazwa", "k.plu")} OR k.id::text = $3)
        AND ($2 = '%%' OR EXISTS (
              SELECT 1 FROM suppliers s WHERE s.name ILIKE $2 AND s.id IN (
                SELECT supplier_id FROM product_supplier_links WHERE subiekt_tw_id = k.id
                UNION SELECT supplier_id FROM zd_product_supplier_assignments WHERE subiekt_tw_id = k.id
                UNION SELECT supplier_id FROM stock_watch_items WHERE subiekt_tw_id = k.id)))
      GROUP BY k.id`,
    // Dokładny symbol na początku: „DE1” ma się nie zgubić za „DE10”, „DE100”.
    `(lower(x.symbol) = $3) DESC, x.symbol, x."twId"`,
    Math.min(limit, 20),
    [like(q), like(dostawca), q]
  );
  const ids = found.lista.map((r) => Number(r.twId));
  if (!ids.length) return found;
  const symbols = found.lista.map((r) => String(r.symbol ?? "").toLocaleLowerCase("pl")).filter(Boolean);
  // Po kolei, a nie naraz: kilkanaście połączeń z puli na jedno pytanie przyblokowałoby ekrany.
  const byId = async (sql: string) => {
    const out = new Map<number, Row[]>();
    for (const { tw, ...r } of await read(sql, [ids])) out.set(Number(tw), [...(out.get(Number(tw)) ?? []), r]);
    return out;
  };
  const suppliers = await byId(`SELECT l.subiekt_tw_id AS tw, s.name AS dostawca, bool_or(l.stale) AS "przypisanyNaStale", max(l.zamowien)::int AS zamowien, max(l.ostatnio) AS ostatnio
            FROM (SELECT subiekt_tw_id, supplier_id, false AS stale, order_count AS zamowien, last_action_at AS ostatnio FROM product_supplier_links
                  UNION ALL SELECT subiekt_tw_id, supplier_id, true, NULL, NULL FROM zd_product_supplier_assignments
                  UNION ALL SELECT subiekt_tw_id, manual_supplier_id, true, NULL, NULL FROM subiekt_products WHERE manual_supplier_id IS NOT NULL) l
            JOIN suppliers s ON s.id = l.supplier_id WHERE l.subiekt_tw_id = ANY($1::int[]) GROUP BY 1, 2`);
  const stock = await byId(`SELECT i.subiekt_tw_id AS tw, s.name AS dostawca, i.stock_qty AS stan, i.reserved_qty AS zarezerwowane, i.available_qty AS dostepne, i.open_zd_qty AS "wZd",
                 i.velocity_daily AS "sprzedazDziennie", i.days_of_cover AS "starczyNaDni", i.run_out_date AS "skonczySie", i.min_stock_qty AS minimum,
                 i.order_zd_units AS "doZamowienia", i.order_unit_label AS jednostka, i.delivery_risk AS ryzyko, i.status, i.computed_at AS policzono
            FROM stock_watch_items i JOIN suppliers s ON s.id = i.supplier_id WHERE i.subiekt_tw_id = ANY($1::int[])`);
  const packaging = await byId(`SELECT subiekt_tw_id AS tw, units_per_package AS "sztukWOpakowaniu", package_label AS opakowanie, order_multiple AS "wielokrotnoscZamowienia",
                 CASE document_unit_mode WHEN 'packages' THEN '${ZD_W_OPAKOWANIACH}' ELSE 'ZD w sztukach, wielokrotność opakowania' END AS zapis, note AS uwaga
            FROM zd_estimate_packaging WHERE subiekt_tw_id = ANY($1::int[])`);
  const limits = await byId(`SELECT subiekt_tw_id AS tw, 'zapas minimalny' AS regula, min_stock_szt AS sztuk, note AS uwaga FROM zd_estimate_min_stock WHERE subiekt_tw_id = ANY($1::int[])
          UNION ALL SELECT subiekt_tw_id, 'tylko na prośbę', NULL, note FROM zd_estimate_on_request WHERE subiekt_tw_id = ANY($1::int[])
          UNION ALL SELECT subiekt_tw_id, 'wykluczony z Kreatora', NULL, note FROM zd_estimate_exclusions WHERE subiekt_tw_id = ANY($1::int[])`);
  const setRuleSql = `CASE b.purchase_target ${["as_sold", "kit_only", "kit_from_components"].map((t) => `WHEN '${t}' THEN '${setRule(t)}'`).join(" ")} ELSE '${setRule("components")}' END`;
  const sets = await byId(`SELECT b.parent_tw_id AS tw, 'składa się z' AS relacja, c.component_symbol AS symbol, c.component_nazwa AS nazwa, c.qty_per_parent AS ile, ${setRuleSql} AS "coKupujemy"
            FROM zd_product_boms b JOIN zd_product_bom_components c ON c.bom_id = b.id WHERE b.parent_tw_id = ANY($1::int[])
          UNION ALL SELECT c.component_tw_id, 'wchodzi w skład', b.parent_symbol, b.parent_nazwa, c.qty_per_parent, ${setRuleSql}
            FROM zd_product_boms b JOIN zd_product_bom_components c ON c.bom_id = b.id WHERE c.component_tw_id = ANY($1::int[])
          UNION ALL SELECT pack_tw_id, 'opakowanie towaru', piece_symbol, piece_nazwa, units_per_pack, 'zamawia się to opakowanie' FROM zd_product_pairs WHERE pack_tw_id = ANY($1::int[])
          UNION ALL SELECT piece_tw_id, 'sztuka z opakowania', pack_symbol, pack_nazwa, units_per_pack, 'zamawia się opakowanie, nie sztukę' FROM zd_product_pairs WHERE piece_tw_id = ANY($1::int[])`);
  // Funkcja karty produktu: wie, które stare ZD mają ilość w sztukach, a nie w opakowaniach, i kiedy przyszła faktura.
  const purchases = new Map<number, Row[]>();
  for (const id of ids) {
    const inPackages = packaging.get(id)?.[0]?.zapis === ZD_W_OPAKOWANIACH;
    purchases.set(id, (await listZdPurchaseLinesForTw([id], "2000-01-01", 8)).map((l) => ({
      zd: l.dokNr, data: l.dokDate, ilosc: l.qty, jednostka: inPackages && !l.qtyInPieces ? "opakowania" : "sztuki", cenaNettoPln: l.priceNet,
      fakturaZ: l.fzDate ?? null, faktura: l.fzNr ?? null, faktur: l.fzCount ?? 0, zrealizowane: l.zdDone ?? null,
    })));
  }
  const classes = await byId(`SELECT subiekt_tw_id AS tw, coalesce(override_abc, abc) AS abc, coalesce(override_xyz, xyz) AS xyz, first_sale_date AS "pierwszaSprzedaz" FROM zd_sku_class WHERE subiekt_tw_id = ANY($1::int[])`);
  const sales = await byId(`SELECT DISTINCT ON (subiekt_tw_id) subiekt_tw_id AS tw, windows AS "sztukPo30Dni", end_date AS "ostatniDzien" FROM zd_sales_profiles WHERE subiekt_tw_id = ANY($1::int[]) ORDER BY subiekt_tw_id, end_date DESC`);
  const prices = await byId(`SELECT i.tw_id AS tw, m.cecha_name AS cennik, m.valid_from AS "wazneOd", i.old_purchase AS "zakupPrzed", i.new_purchase AS "zakupNowy", i.old_retail AS "detalNettoPrzed", i.new_retail AS "detalNettoNowy", i.status
            FROM price_list_items i JOIN price_list_imports m ON m.id = i.import_id WHERE i.tw_id = ANY($1::int[]) AND m.host_kind = 'live' ORDER BY m.valid_from DESC NULLS LAST, m.created_at DESC`);
  const cards = await byId(`SELECT c.subiekt_tw_id AS tw, c.cn_code AS cn, c.description_pl AS opis, c.vat_rate AS vat, c.status = 'confirmed' AS zatwierdzona FROM customs_product_cards c WHERE c.subiekt_tw_id = ANY($1::int[])`);
  const decisions = await byId(`SELECT d.tw, d.zd, d.kiedy, d.proponowano, d.zamowiono, d.powod FROM (
            SELECT subiekt_tw_id AS tw, dok_nr AS zd, decided_at AS kiedy, proposed_units AS proponowano, final_units AS zamowiono, reason AS powod,
                   row_number() OVER (PARTITION BY subiekt_tw_id ORDER BY decided_at DESC) AS nr
              FROM zd_line_decisions WHERE subiekt_tw_id = ANY($1::int[])) d WHERE d.nr <= 5 ORDER BY d.kiedy DESC`);
  const requests = await byId(`SELECT o.subiekt_tw_id AS tw, o.status, p.name AS handlowiec, o.quantity AS ilosc, o.zd_fulfillment_dok_nr AS zd, o.zd_fulfillment_deadline AS "terminZd", o.created_at AS zlozono
            FROM individual_orders o LEFT JOIN sales_people p ON p.id = o.sales_person_id
           WHERE o.subiekt_tw_id = ANY($1::int[]) AND o.status IN ('Nowe', 'Weryfikacja', 'Zamowione', 'Czesciowo_zrealizowane') AND o.sales_acknowledged_at IS NULL ORDER BY o.created_at`);
  const empty = await byId(`SELECT subiekt_tw_id AS tw, count(*) FILTER (WHERE available_qty <= 0)::int AS "dniBezTowaru", count(*)::int AS "dniZOdczytem", max(day) FILTER (WHERE available_qty > 0) AS "ostatnioDostepny"
            FROM stock_daily_history WHERE subiekt_tw_id = ANY($1::int[]) AND day > current_date - 90 GROUP BY 1`);
  const service = await byId(`SELECT waiting_part_tw_id AS tw, number AS zlecenie, waiting_part_qty AS ilosc, waiting_since AS "czekaOd" FROM service_orders WHERE waiting_part_tw_id = ANY($1::int[]) AND closed_at IS NULL`);
  const gadki = await gadkiLines();
  return {
    ...found,
    lista: found.lista.map((r) => {
      const id = Number(r.twId);
      const symbol = String(r.symbol ?? "").toLocaleLowerCase("pl");
      return {
        ...r, dostawcy: suppliers.get(id) ?? [], analizaZNocy: stock.get(id) ?? [], reguly: limits.get(id) ?? [], opakowanie: packaging.get(id)?.[0] ?? null,
        klasa: classes.get(id)?.[0] ?? null, sprzedaz: sales.get(id)?.[0] ?? null, brakiWOstatnich90Dniach: empty.get(id)?.[0] ?? null,
        ostatnieZakupy: purchases.get(id) ?? [], cenniki: (prices.get(id) ?? []).slice(0, 3), decyzjeOIlosci: decisions.get(id) ?? [],
        zestawyIPary: sets.get(id) ?? [], otwarteProsby: requests.get(id) ?? [], czekaSerwis: service.get(id) ?? [], kartaCelna: cards.get(id) ?? [],
        gadki: symbols.includes(symbol) ? gadki.filter((g) => g.symbol?.toLocaleLowerCase("pl") === symbol) : [],
      };
    }),
  };
}

export async function gadkiLines() {
  const site = await fetchGadkiSite();
  if (!site) return [];
  const { links } = await fetchGadkiPageData(site.id);
  return links.flatMap((l) =>
    [...l.lines, ...l.orphanLines].map((x) => ({
      idZk: l.id, klucz: x.key, symbol: x.symbol, nazwa: x.product, ilosc: x.quantity, paleta: x.palletLabel, uwaga: x.note ?? x.lineNote ?? null, zk: l.zkNumber, dla: l.label ?? l.clientLabel,
      wydane: l.realized, spozaZk: Boolean(x.orphan), odczytZk: l.lastSyncedAt,
    }))
  );
}

/** Magazyn zewnętrzny w Gądkach: co i na której palecie, z dokumentem ZK, na którym stoi zapas. */
async function gadki({ q, limit }: FirmaParams) {
  const site = await fetchGadkiSite();
  if (!site) return cut([], limit);
  const [lines, { notes, changeLog, links }] = await Promise.all([gadkiLines(), fetchGadkiPageData(site.id)]);
  return {
    ...cut(lines.filter((l) => has(q, l.symbol, l.nazwa, l.paleta, l.zk, l.dla)), limit),
    bledyOdczytuZk: links.filter((l) => l.syncError).map((l) => ({ zk: l.zkNumber, blad: l.syncError, od: l.syncErrorAt })),
    notatki: notes.map((n) => ({ tresc: n.body, zk: n.zkNumber, zmieniono: n.updatedAt })),
    ostatnieZmiany: changeLog.slice(0, 15).map((c) => ({ kiedy: c.createdAt, co: c.summary })),
  };
}

/** Zakończone prośby (zrealizowane, anulowane, potwierdzone) i historia zamówień cyklicznych. */
async function historia({ dostawca, q, limit }: FirmaParams) {
  const args = [like(dostawca), like(q)];
  const [prosby, zamowienia] = await Promise.all([
    page(
      `SELECT o.id, s.name AS dostawca, p.name AS handlowiec, o.status, o.symbol, o.products AS produkt, o.subiekt_tw_id AS "twId", o.quantity AS ilosc, o.delivered_quantity AS dostarczono, o.sales_client_name AS klient,
              o.created_at AS zlozono, o.ordered_at AS zamowiono, o.first_delivery_at AS "pierwszaDostawa", o.delivery_at AS "dostarczonoKiedy", o.warehouse_shelf AS regal,
              o.zd_fulfillment_dok_nr AS zd, o.source_zk_number AS zk, o.sales_cancelled_at AS wycofane, o.sales_acknowledged_at AS "odebraneHandlowiec"
         FROM individual_orders o LEFT JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN sales_people p ON p.id = o.sales_person_id
        WHERE (o.status IN ('Zrealizowane', 'Anulowane') OR o.sales_acknowledged_at IS NOT NULL) AND ${match(1, "s.name")}
          AND ${match(2, "o.symbol", "o.products", "o.mikran_code", "p.name", "o.sales_client_name", "o.zd_fulfillment_dok_nr", "o.source_zk_number")}`,
      `greatest(x.zlozono, x.zamowiono, x."dostarczonoKiedy", x."odebraneHandlowiec") DESC`, limit, args
    ),
    page(
      `SELECT h.action_at AS kiedy, s.name AS dostawca, h.action AS co, h.next_date AS nastepne FROM normal_order_history h LEFT JOIN suppliers s ON s.id = h.supplier_id WHERE ${match(1, "s.name")}`,
      "x.kiedy DESC", Math.min(limit, 40), args.slice(0, 1)
    ),
  ]);
  return { prosby, zamowieniaCykliczne: zamowienia };
}

/** Maile z ZD i zapytaniami wysłane z OnTime: do kogo, kiedy i czy dostawca odpisał. */
async function wyslane({ dostawca, q, limit }: FirmaParams) {
  const reply = (kind: string) =>
    `LEFT JOIN LATERAL (SELECT m.received_at, m.kind FROM supplier_mail_messages m WHERE m.case_kind = '${kind}' AND m.case_id = e.id AND m.kind IN ('supplier', 'bounce', 'auto') AND m.received_at > e.sent_at
        ORDER BY (m.kind = 'supplier') DESC, m.received_at DESC LIMIT 1) r ON true`;
  const stan = `CASE WHEN r.kind = 'bounce' THEN 'nie doszło: zwrot' WHEN r.kind = 'supplier' THEN 'dostawca odpisał' WHEN e.resolved_at IS NOT NULL THEN 'zamknięte ręcznie' WHEN r.kind = 'auto' THEN 'tylko autoodpowiedź' ELSE 'bez odpowiedzi' END`;
  const args = [like(dostawca), like(q)];
  const [zd, zapytania] = await Promise.all([
    page(
      `SELECT e.dok_nr AS zd, s.name AS dostawca, e.sent_at AS wyslano, e.from_address AS z, e.to_addresses AS "do", ${stan} AS stan, r.received_at AS "ostatniaWiadomosc", e.reminded_at AS przypomniano, e.resolved_at AS zamknieto
         FROM supplier_order_emails e LEFT JOIN suppliers s ON s.id = e.supplier_id ${reply("zd")} WHERE ${match(1, "s.name")} AND ${match(2, "e.dok_nr", "array_to_string(e.to_addresses, ' ')")}`,
      "x.wyslano DESC", limit, args
    ),
    page(
      `SELECT e.supplier_name AS dostawca, e.subject AS temat, t.title AS "pytanieZTablicy", e.thread_id AS "idPytania", e.sent_at AS wyslano, e.to_addresses AS "do", ${stan} AS stan, r.received_at AS "ostatniaWiadomosc", e.reminded_at AS przypomniano
         FROM supplier_inquiry_emails e LEFT JOIN department_board_threads t ON t.id = e.thread_id ${reply("inquiry")} WHERE ${match(1, "e.supplier_name")} AND ${match(2, "e.subject", "t.title", "t.product_symbol", "t.product_name")}`,
      "x.wyslano DESC", limit, args
    ),
  ]);
  return { zd, zapytania };
}

/** Sprawdzone potwierdzenia zamówień (OC wobec ZD). Bez filtra tylko nierozstrzygnięte. */
async function potwierdzenia({ dostawca, q, limit }: FirmaParams) {
  return page(
    `SELECT c.id, c.supplier_name AS dostawca, c.zd_number AS zd, c.oc_number AS potwierdzenie, c.oc_received_at AS "przyszlo", c.status AS wynik, c.priority AS waga, c.summary AS opis, c.next_step AS "nastepnyKrok",
            c.lines_total AS pozycji, c.lines_ok AS zgodnych, c.resolved_at AS rozstrzygnieto, c.resolution_note AS rozstrzygniecie,
            (SELECT json_agg(json_build_object('symbol', l.symbol, 'nazwa', l.name, 'zamowiono', l.qty_ordered, 'potwierdzono', l.qty_confirmed, 'jednostkaZd', l.unit_ordered, 'jednostkaOc', l.unit_confirmed,
                    'cenaZd', l.price_ordered, 'cenaOc', l.price_confirmed, 'waluta', l.currency, 'termin', l.delivery_date, 'rodzaj', l.kind, 'uwaga', l.note) ORDER BY l.position) FROM oc_check_lines l WHERE l.check_id = c.id AND l.kind <> 'ok') AS roznice
       FROM oc_checks c
      WHERE ${match(1, "c.supplier_name")} AND ${match(2, "c.zd_number", "c.oc_number", "c.summary")} AND ($1 <> '%%' OR $2 <> '%%' OR c.resolved_at IS NULL)`,
    `x.rozstrzygnieto IS NOT NULL, x.przyszlo DESC NULLS LAST`, limit, [like(dostawca), like(q)]
  );
}

/** Dziennik przyjęć magazynu: co przyjechało, czym i ile paczek; kurierzy z telefonami. */
async function przyjecia({ dostawca, q, limit }: FirmaParams) {
  const [dziennik, kurierzy] = await Promise.all([
    page(
      `SELECT r.received_date AS data, coalesce(s.name, r.supplier_label) AS dostawca, coalesce(c.label, r.carrier) AS przewoznik, r.shipment_form AS forma, r.package_count AS paczek, r.pallet_count AS palet, r.note AS uwaga, r.created_at AS wpisano
         FROM warehouse_delivery_receipts r LEFT JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN warehouse_carriers c ON c.slug = r.carrier
        WHERE ${match(1, "s.name", "r.supplier_label")} AND ${match(2, "c.label", "r.carrier", "r.note", "r.received_date::text")}`,
      "x.data DESC, x.wpisano DESC", limit, [like(dostawca), like(q)]
    ),
    read(`SELECT c.label AS przewoznik, json_agg(json_build_object('id', p.id, 'opis', p.label, 'telefon', p.phone) ORDER BY p.sort_order) FILTER (WHERE p.id IS NOT NULL) AS telefony
            FROM warehouse_carriers c LEFT JOIN warehouse_carrier_phones p ON p.carrier_slug = c.slug WHERE c.is_active GROUP BY c.slug, c.label, c.sort_order ORDER BY c.sort_order`),
  ]);
  return { ...dziennik, kurierzy };
}

/** Prawdziwy czas dostawy z historii (dni robocze), nie z karty dostawcy. */
async function czasy_dostaw({ dostawca, q, limit }: FirmaParams) {
  return page(
    `SELECT s.name AS dostawca, d.is_teeth AS zeby, count(*)::int AS dostaw, min(d.business_days_full) AS "najkrocejDniRob", percentile_cont(0.5) WITHIN GROUP (ORDER BY d.business_days_full) AS "zwykleDniRob",
            percentile_cont(0.9) WITHIN GROUP (ORDER BY d.business_days_full) AS "9z10DniRob", max(d.business_days_full) AS "najdluzejDniRob", max(d.delivery_date) AS "ostatniaDostawa",
            (array_agg(json_build_object('zamowiono', d.placement_date, 'dostarczono', d.delivery_date, 'dniRob', d.business_days_full) ORDER BY d.delivery_date DESC))[1:5] AS ostatnie
       FROM delivery_stats_samples d JOIN suppliers s ON s.id = d.supplier_id WHERE d.deleted_at IS NULL AND ${match(1, "s.name")} GROUP BY s.name, d.is_teeth`,
    "x.dostawca, x.zeby", limit, [like(dostawca || q)]
  );
}

/** Wczytane cenniki; z filtrem także ceny pozycji przed i po. `dostawca` to nazwa cennika (cecha w Subiekcie). */
async function cenniki({ dostawca, q, limit }: FirmaParams) {
  const lista = await page(
    `SELECT m.id, m.cecha_name AS cennik, m.file_name AS plik, m.valid_from AS "wazneOd", m.created_at AS wczytano, m.threshold_pct AS "progDuzejZmianyProc", m.pricelist_rows AS "pozycjiWPliku", m.pricelist_unmatched AS "bezKartyWSubiekcie",
            (SELECT json_object_agg(z.status, z.ile) FROM (SELECT status, count(*)::int AS ile FROM price_list_items WHERE import_id = m.id GROUP BY status) z) AS pozycje
       FROM price_list_imports m WHERE m.host_kind = 'live' AND ${match(1, "m.cecha_name", "m.file_name")}`,
    "x.wczytano DESC", Math.min(limit, 40), [like(dostawca)]
  );
  if (!dostawca && !q) return { cenniki: lista };
  const pozycje = await page(
    `SELECT m.cecha_name AS cennik, m.valid_from AS "wazneOd", m.created_at AS wczytano, i.tw_id AS "twId", i.tw_symbol AS symbol, i.tw_name AS nazwa, i.pl_name AS "nazwaWCenniku", i.pack_factor AS przelicznik,
            i.old_purchase AS "zakupPrzed", i.new_purchase AS "zakupNowy", i.old_retail AS "detalNettoPrzed", i.new_retail AS "detalNettoNowy", i.list_discount AS rabat, i.vat_subiekt AS vat, i.flags AS flagi, i.status, i.error AS blad, i.applied_at AS zapisano
       FROM price_list_items i JOIN price_list_imports m ON m.id = i.import_id WHERE m.host_kind = 'live' AND ${match(1, "m.cecha_name", "m.file_name")} AND ${match(2, "i.tw_symbol", "i.tw_name", "i.pl_name")}`,
    `x.wczytano DESC, x.symbol`, limit, [like(dostawca), like(q)]
  );
  return { cenniki: lista, pozycje };
}

/** Karty celne towarów (kod CN, opis, VAT) i dokumenty dostawców do odpraw. Treść pliku: widok `plik` z jego id. */
async function karty_celne({ dostawca, q, limit }: FirmaParams) {
  const args = [like(dostawca), like(q)];
  const [karty, dokumenty] = await Promise.all([
    page(
      `SELECT s.name AS dostawca, c.supplier_article_code AS "kodDostawcy", c.subiekt_tw_id AS "twId", c.supplier_name AS "nazwaNaFakturze", c.description_pl AS opis, c.material, c.usage AS przeznaczenie, c.cn_code AS cn,
              c.is_medical_device AS "wyrobMedyczny", c.vat_rate AS vat, d.file_name AS "dokumentDlaVat", c.vat_basis_document_id AS "idDokumentu", CASE c.status WHEN 'confirmed' THEN 'zatwierdzona' ELSE 'propozycja, niezatwierdzona' END AS stan, c.confirmed_at AS zatwierdzono
         FROM customs_product_cards c LEFT JOIN suppliers s ON s.id = c.supplier_id LEFT JOIN supplier_customs_documents d ON d.id = c.vat_basis_document_id
        WHERE ${match(1, "s.name")} AND ${match(2, "c.supplier_article_code", "c.supplier_name", "c.description_pl", "c.cn_code", "c.material")}`,
      `x.dostawca, x."kodDostawcy"`, limit, args
    ),
    page(
      `SELECT d.id, s.name AS dostawca, d.file_name AS plik, d.description AS opis, d.created_at AS dodano, (SELECT json_agg(a.supplier_article_code ORDER BY a.supplier_article_code) FROM customs_document_articles a WHERE a.document_id = d.id) AS "kodyDostawcy"
         FROM supplier_customs_documents d LEFT JOIN suppliers s ON s.id = d.supplier_id
        WHERE ${match(1, "s.name")} AND ($2 = '%%' OR d.file_name ILIKE $2 OR d.description ILIKE $2 OR EXISTS (SELECT 1 FROM customs_document_articles a WHERE a.document_id = d.id AND a.supplier_article_code ILIKE $2))`,
      "x.dodano DESC", limit, args
    ),
  ]);
  return { karty, dokumenty };
}

/** Odprawy z pozycjami, terminami i należnościami oraz wszystkie przesyłki DHL z ostatnich 90 dni. */
export async function odprawySzczegoly({ dostawca, q, limit }: FirmaParams) {
  const args = [like(dostawca), like(q)];
  const [odprawy, przesylkiDhl] = await Promise.all([
    page(
      `SELECT c.id, s.name AS dostawca, c.invoice_number AS faktura, c.invoice_date AS "dataFaktury", c.invoice_total AS "wartoscFaktury", c.currency AS waluta, c.country_of_origin AS "krajPochodzenia", c.zd_number AS zd,
              CASE c.status WHEN 'sent' THEN 'wysłana do agencji' ELSE 'szkic' END AS stan, c.agency_email AS agencja, c.created_at AS utworzono, c.sent_at AS wyslano, c.forwarder AS spedytor, c.transport_ref AS "numerTransportu",
              c.eta, c.arrived_at AS "dotarla", c.free_storage_days AS "dniBezSkladowego", c.duties_amount AS naleznosci, c.duties_paid_at AS "naleznosciZaplacone", c.mrn, c.delivered_at AS dostarczono, c.invoice_file_name AS "plikFaktury",
              c.shipment_description AS opis, (SELECT count(*)::int FROM customs_clearance_lines l WHERE l.clearance_id = c.id) AS pozycji,
              CASE WHEN $1 <> '%%' OR $2 <> '%%' THEN (SELECT json_agg(json_build_object('id', l.id, 'kodDostawcy', l.supplier_article_code, 'nazwa', l.supplier_name, 'ilosc', l.quantity, 'jednostka', l.unit, 'cena', l.unit_price, 'wartosc', l.amount,
                    'iloscWZd', l.zd_quantity, 'cnZFaktury', l.invoice_hs_code, 'cnZKarty', k.cn_code, 'opis', k.description_pl, 'vat', k.vat_rate, 'kartaZatwierdzona', k.status = 'confirmed') ORDER BY l.position)
                    FROM customs_clearance_lines l LEFT JOIN customs_product_cards k ON k.id = l.card_id WHERE l.clearance_id = c.id) END AS linie
         FROM customs_clearances c LEFT JOIN suppliers s ON s.id = c.supplier_id
        WHERE ${match(1, "s.name")} AND ${match(2, "c.invoice_number", "c.zd_number", "c.mrn", "c.transport_ref")}`,
      "x.utworzono DESC", limit, args
    ),
    page(
      `SELECT d.id, d.awb, coalesce(s.name, d.extraction->>'sellerName') AS nadawca, d.stage AS etap, coalesce(d.requested_at, d.first_seen_at) AS "prosbaZ", d.reminder_count AS ponaglen, d.duties_due_at AS "cloDo", d.duties_paid_at AS "cloZaplacone",
              d.mrn, d.delivered_at AS dostarczono, d.note AS uwaga, d.clearance_id AS "idOdprawy", d.last_event_at AS "ostatnieZdarzenie"
         FROM customs_dhl_shipments d LEFT JOIN suppliers s ON s.id = d.supplier_id
        WHERE d.dismissed_at IS NULL AND coalesce(d.last_event_at, d.first_seen_at) > now() - interval '90 days' AND ${match(1, "s.name", "d.extraction->>'sellerName'")} AND ${match(2, "d.awb", "d.ticket", "d.mrn")}`,
      `x."ostatnieZdarzenie" DESC NULLS LAST`, limit, args
    ),
  ]);
  return { odprawy, przesylkiDhl };
}

/** Zęby: kolejka do zamówienia, rytm dostawców i braki u producentów. */
async function zeby({ dostawca, q, limit }: FirmaParams) {
  const args = [like(dostawca), like(q)];
  const [queue, harmonogram, braki] = await Promise.all([
    fetchTeethQueue(),
    page(
      `SELECT s.name AS dostawca, t.order_day_of_week AS "dzienTygodnia", t.interval_weeks AS "coIleTygodni", t.last_order_date AS "ostatnieZamowienie", t.shift_date AS "przesunieteNa", t.computed_next_date AS nastepne, t.vacation_note AS urlop, t.delivery_lead_business_days AS "dostawaDniRob"
         FROM teeth_supplier_schedules t JOIN suppliers s ON s.id = t.supplier_id WHERE ${match(1, "s.name")}`,
      "x.nastepne NULLS LAST", limit, args.slice(0, 1)
    ),
    page(
      `SELECT b.id, s.name AS dostawca, b.manufacturer AS producent, b.product_line AS linia, b.color AS kolor, b.mould AS fason, b.kind AS rodzaj, b.available_from AS "dostepneOd", b.note AS uwaga, b.updated_at AS zmieniono
         FROM teeth_supplier_shortages b LEFT JOIN suppliers s ON s.id = b.supplier_id WHERE b.active AND ${match(1, "s.name")} AND ${match(2, "b.manufacturer", "b.product_line", "b.color", "b.mould", "b.note")}`,
      "x.zmieniono DESC", limit, args
    ),
  ]);
  const kolejka = queue
    .filter((g) => has(dostawca, g.supplierName))
    .flatMap((g) =>
      g.items.flatMap((i) =>
        isScheduledItem(i) || !has(q, i.symbol, i.products, i.sales_person_name, i.sales_client_name)
          ? []
          : [{ id: i.id, dostawca: g.supplierName, handlowiec: i.sales_person_name, klient: i.sales_client_name ?? null, produkt: i.products, ilosc: i.quantity, status: i.status, zlozono: i.created_at ?? null,
               zeby: (i.teeth_details ?? []).map((t) => ({ kolor: t.color, fason: t.mould, rozmiar: t.size, szczeka: t.jaw, rodzaj: t.kind, zamowiono: t.ordered_at ?? null })), dostawaOkolo: g.deliveryEta?.expectedDate ?? null }]
      )
    );
  return { kolejka: cut(kolejka, limit), harmonogram, braki };
}

/** Raporty ROL dla Ivoclar: okresy, stan i pozycje (bez treści maili). */
async function ivoclar({ q, limit }: FirmaParams) {
  return page(
    `SELECT b.id, p.label AS program, b.period AS okres, b.period_end AS "okresDo", b.status AS stan, b.scanned_at AS policzono, b.change_note AS zmiana, b.zd_nr AS zd, (SELECT max(r.sent_at) FROM rol_sends r WHERE r.batch_id = b.id) AS wyslano,
            (SELECT json_agg(json_build_object('fsId', f.fs_dok_id, 'fs', f.fs_nr, 'data', f.fs_date, 'pominieta', f.excluded, 'powod', f.excluded_reason) ORDER BY f.fs_dok_id) FROM rol_batch_invoices f WHERE f.batch_id = b.id) AS faktury,
            (SELECT json_agg(json_build_object('id', l.id, 'symbol', l.symbol, 'numerIvoclar', l.ivoclar_catalog_no, 'nazwa', l.name, 'ilosc', coalesce(l.qty_override, l.qty_fs - l.qty_kfs), 'uwaga', l.note) ORDER BY l.symbol) FROM rol_batch_lines l WHERE l.batch_id = b.id AND NOT l.excluded) AS pozycje
       FROM rol_batches b JOIN rol_programs p ON p.id = b.program_id WHERE ${match(1, "p.label", "b.period::text", "b.zd_nr", "b.status")}`,
    "x.okres DESC, x.program", Math.min(limit, 20), [like(q)]
  );
}

/** Nazwy, których wymagają czynności: flagi próśb, handlowcy, przewoźnicy i otwarte notatki działu. */
async function slowniki() {
  const [flagi, handlowcy, przewoznicy, notatki] = await Promise.all([
    read("SELECT label AS flaga, is_active AS aktywna FROM procurement_flag_definitions ORDER BY sort_order"),
    read("SELECT name FROM sales_people ORDER BY name"),
    read("SELECT label AS nazwa FROM warehouse_carriers WHERE is_active ORDER BY sort_order"),
    read(`SELECT id, title AS tytul, body AS tresc, follow_up_at AS przypomnij, updated_at AS zmieniono FROM operations_notes WHERE department = 'zakupy' AND visibility = 'public' AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 60`),
  ]);
  return { flagi, handlowcy: handlowcy.map((h) => h.name), przewoznicy: przewoznicy.map((p) => p.nazwa), notatki };
}

/** Kto jest nieobecny: handlowcy (z zastępstwem), pracownicy i przerwy dostawców; trwające i przyszłe. */
async function nieobecnosci({ q, limit }: FirmaParams) {
  return page(
    `SELECT NULL::uuid AS id, 'handlowiec' AS kto, p.name AS nazwa, v.start_date AS od, v.end_date AS "do", v.category AS rodzaj,
            (SELECT string_agg(coalesce(z.name, d.email), ', ') FROM sales_vacation_delegations g JOIN profiles d ON d.id = g.delegate_profile_id LEFT JOIN sales_people z ON z.id = d.sales_person_id
              WHERE g.sales_person_id = v.sales_person_id AND g.start_date <= v.end_date AND g.end_date >= v.start_date) AS zastepuje
       FROM sales_vacation_periods v JOIN sales_people p ON p.id = v.sales_person_id WHERE v.end_date >= current_date AND ${match(1, "p.name")}
     UNION ALL SELECT NULL, 'pracownik', coalesce(p.name, f.email), v.start_date, v.end_date, v.category, NULL
       FROM staff_vacation_periods v JOIN profiles f ON f.id = v.user_id LEFT JOIN sales_people p ON p.id = f.sales_person_id WHERE v.end_date >= current_date AND ${match(1, "p.name", "f.email")}
     UNION ALL SELECT v.id, 'dostawca', s.name, v.start_date, v.end_date, 'ostatnie zamówienie: ' || coalesce(v.last_order_date::text, 'nie podano'), NULL
       FROM vacations v JOIN suppliers s ON s.id = v.supplier_id WHERE v.active AND v.end_date >= current_date AND ${match(1, "s.name")}`,
    "x.od, x.nazwa", limit, [like(q)]
  );
}

/** Stan OnTime dla utrzymania: zadania cykliczne, zgłoszenia błędów, wysyłki raportów, poczta dostawców, migracje. */
async function system({ q, limit }: FirmaParams) {
  const [cron, reports, wysylki, poczta, applied] = await Promise.all([
    fetchCronMonitorSnapshot(),
    fetchSalesBugReports("all"),
    page(
      `SELECT l.job_id AS zadanie, l.period_key AS okres, l.attempt_no AS proba, l.status, l.started_at AS start, l.finished_at AS koniec, l.error_message AS blad,
              (SELECT json_agg(json_build_object('waga', i.severity, 'kod', i.code, 'opis', i.message, 'ile', i.count)) FROM mail_send_issues i WHERE i.send_log_id = l.id) AS uwagi
         FROM mail_send_log l WHERE ${match(1, "l.job_id", "l.period_key", "l.status", "l.error_message")}`,
      "x.start DESC NULLS LAST", Math.min(limit, 20), [like(q)]
    ),
    read(`SELECT mailbox AS skrzynka, synced_at AS odczytano, last_error AS blad FROM supplier_mail_sync ORDER BY mailbox`),
    read("SELECT filename FROM schema_migrations"),
  ]);
  const done = new Set(applied.map((r) => r.filename));
  return {
    uwag: cron.issueCount,
    zadania: cron.jobs
      .filter((j) => has(q, j.id, j.label))
      .map((j) => ({ id: j.id, nazwa: j.label, kiedy: j.schedule, stan: j.statusLabel, ostatnio: j.lastAt, zalegle: j.stale, blad: j.error, wynik: j.summaryLines })),
    zgloszenia: cut(
      reports
        .filter((r) => has(q, r.message, r.page_path, r.reporter_name, r.admin_note) && (q || r.status !== "closed"))
        .map((r) => ({ id: r.id, kiedy: r.created_at, kto: r.reporter_name, ekran: r.page_path, tresc: r.message, przegladarka: r.user_agent, stan: r.status, notatka: r.admin_note })),
      limit
    ),
    wysylki,
    pocztaDostawcow: poczta,
    migracjeCzekajace: migrationFiles().map(migrationKey).filter((f) => !done.has(f)),
  };
}

const PLIK_MAX = 6 * 1024 * 1024;
const PLIK_ZNAKOW = 60_000;

/** Jeden plik po id z widoków tablica, odprawy albo karty_celne: PDF jako tekst, obraz w base64. */
async function plik({ id }: FirmaParams) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { uwaga: "Podaj id pliku z widoku tablica, odprawy albo karty_celne." };
  const [file] = await read(
    `SELECT f.* FROM (SELECT id, storage_path AS sciezka, file_name AS nazwa FROM department_board_thread_attachments
       UNION ALL SELECT id, storage_path, file_name FROM supplier_customs_documents
       UNION ALL SELECT id, invoice_storage_path, invoice_file_name FROM customs_clearances WHERE invoice_storage_path IS NOT NULL) f WHERE f.id = $1::uuid`,
    [id]
  );
  if (!file) return { uwaga: "Nie ma pliku o tym id." };
  const nazwa = String(file.nazwa ?? "plik");
  const bytes = await readFile(folderForDbPrefix(String(file.sciezka))).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!bytes) return { nazwa, uwaga: "Wpis jest w OnTime, ale pliku nie ma na dysku serwera." };
  if (bytes.length > PLIK_MAX) return { nazwa, bajtow: bytes.length, uwaga: "Plik jest za duży do odczytu: otwórz go w OnTime." };
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") {
    const { extractText } = await import("unpdf");
    const { text, totalPages } = await extractText(new Uint8Array(bytes), { mergePages: true });
    const tekst = text.trim();
    return { nazwa, typ: "application/pdf", stron: totalPages, ucieto: tekst.length > PLIK_ZNAKOW, tekst: tekst.slice(0, PLIK_ZNAKOW), ...(tekst ? {} : { uwaga: "PDF nie ma tekstu (skan)." }) };
  }
  const typ = imageType(bytes);
  return typ ? { nazwa, typ, obraz: bytes.toString("base64") } : { nazwa, bajtow: bytes.length, uwaga: "Tego rodzaju pliku nie da się odczytać: otwórz go w OnTime." };
}

/** Typ z pierwszych bajtów, nie z nazwy. */
export function imageType(b: Buffer): string | null {
  if (b.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  return b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp" : null;
}

/**
 * Tabele widoku `dane` i kolumna, po której wiersze idą od najnowszych. To zapas na pytania, na które nie ma osobnego widoku, bez nowego wdrożenia.
 * Nie dopisywać tu: kont, sesji, tokenów i połączeń Google, ustawień, logów maili transakcyjnych (kody haseł), skrzynek pracowników,
 * notatek osobistych, ankiet, zleceń serwisu z danymi klientów.
 */
export const FIRMA_TABLES: Record<string, string> = {
  customs_clearance_lines: "id", customs_clearances: "created_at", customs_dhl_events: "received_at", customs_dhl_shipments: "first_seen_at", customs_document_articles: "created_at", customs_product_card_events: "created_at",
  customs_product_cards: "updated_at", delivery_stats: "updated_at", delivery_stats_samples: "delivery_date", department_board_posts: "created_at", department_board_thread_products: "created_at", department_board_threads: "updated_at",
  external_warehouse_change_log: "created_at", external_warehouse_line_meta: "updated_at", external_warehouse_line_pallet_shares: "updated_at", external_warehouse_zk_links: "updated_at", individual_order_teeth_details: "created_at",
  individual_orders: "created_at", mail_job_definitions: "updated_at", mail_send_issues: "id", normal_order_history: "action_at", oc_check_lines: "id", oc_checks: "created_at", price_list_imports: "created_at", price_list_items: "id",
  procurement_flag_definitions: "updated_at", product_events: "created_at", product_purchase_prices: "updated_at", product_supplier_links: "updated_at", prosba_teeth_products: "updated_at", rol_batch_invoices: "fs_date", rol_batch_lines: "id",
  rol_batches: "scanned_at", schema_migrations: "applied_at", stock_daily_history: "day", stock_watch_items: "computed_at", stock_watch_runs: "started_at", stock_watch_supplier_orders: "computed_at", subiekt_product_scope_index: "synced_at",
  subiekt_products: "updated_at", subiekt_purchase_docs: "data_wyst", subiekt_sales_corrections: "dok_date", subiekt_scope_names: "synced_at", subiekt_zd_index: "dok_data_wyst", supplier_customs_documents: "created_at",
  supplier_inquiry_emails: "sent_at", supplier_order_emails: "sent_at", supplier_schedules: "updated_at", supplier_subiekt_kh_aliases: "created_at", suppliers: "updated_at", teeth_order_history: "action_at", teeth_supplier_schedules: "updated_at",
  teeth_supplier_shortages: "updated_at", vacations: "start_date", warehouse_carrier_hints: "last_used_at", warehouse_carrier_phones: "updated_at", warehouse_carriers: "updated_at", warehouse_delivery_receipts: "received_date",
  zd_auto_proposals: "created_at", zd_estimate_exclusions: "updated_at", zd_estimate_min_stock: "updated_at", zd_estimate_on_request: "updated_at", zd_estimate_order_snapshot_lines: "id", zd_estimate_order_snapshots: "linked_at",
  zd_estimate_packaging: "updated_at", zd_estimate_supplier_scopes: "updated_at", zd_kpi_weekly: "week_start", zd_line_decisions: "decided_at", zd_product_bom_components: "created_at", zd_product_boms: "updated_at", zd_product_pairs: "updated_at",
  zd_product_supplier_assignments: "updated_at", zd_purchase_lines: "dok_date", zd_sales_profiles: "computed_at", zd_sku_class: "computed_at", zd_supplier_order_policy: "updated_at",
};

/** Pola uwag, w których mogą być dane logowania. */
const withoutSecretFields = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" && ["extra_info", "notes", "mails"].includes(k) ? withoutCredentials(v) : v]));

/** Surowe wiersze jednej tabeli z listy. Bez `tabela` oddaje spis tabel z kolumnami. */
async function dane({ tabela, dostawca, q, limit }: FirmaParams) {
  if (!tabela) {
    const rows = await read(
      `SELECT table_name AS tabela, string_agg(column_name, ', ' ORDER BY ordinal_position) AS kolumny FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1::text[]) GROUP BY table_name ORDER BY table_name`,
      [Object.keys(FIRMA_TABLES)]
    );
    return { razem: rows.length, tabele: rows };
  }
  if (!Object.hasOwn(FIRMA_TABLES, tabela)) return { uwaga: "Tej tabeli nie ma na liście do odczytu. Bez parametru tabela dostaniesz spis." };
  // Nazwa tabeli i kolumny pochodzi z listy wyżej, nie z zapytania.
  const rows = await read(
    `SELECT row_to_json(x) AS wiersz, (SELECT s.name FROM suppliers s WHERE s.id::text = to_jsonb(x)->>'supplier_id') AS dostawca, count(*) OVER ()::int AS razem
       FROM public.${tabela} x
      WHERE ($1 = '%%' OR to_jsonb(x)::text ILIKE $1)
        AND ($2 = '%%' OR EXISTS (SELECT 1 FROM suppliers s WHERE s.name ILIKE $2 AND s.id::text = coalesce(to_jsonb(x)->>'supplier_id', ${tabela === "suppliers" ? "x.id::text" : "NULL"})))
      ORDER BY x.${FIRMA_TABLES[tabela]} DESC NULLS LAST LIMIT ${limit}`,
    [like(q), like(dostawca)]
  );
  return { tabela, razem: Number(rows[0]?.razem ?? 0), pokazano: rows.length, lista: rows.map((r) => ({ ...(r.dostawca ? { dostawca: r.dostawca } : {}), ...withoutSecretFields(r.wiersz as Row) })) };
}

export const FIRMA_DATA_VIEWS: Record<string, (params: FirmaParams) => Promise<object>> = {
  slowniki, towar, gadki, historia, wyslane, potwierdzenia, przyjecia, czasy_dostaw, cenniki, karty_celne, zeby, ivoclar, nieobecnosci, system, plik, dane,
};
