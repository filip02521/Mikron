import { fetchAllRows } from "@/lib/data/fetch-all-rows";
import { fetchDepartmentBoardAnnouncements, fetchDepartmentBoardQuestions } from "@/lib/data/department-board";
import type { DepartmentBoardQuestion } from "@/lib/data/department-board-shared";
import { fetchSummaryWorkspace, fetchSuppliersPlannedVacation, fetchSuppliersWithSchedules } from "@/lib/data/queries";
import { fetchUpcomingDeliveries } from "@/lib/data/upcoming-deliveries";
import { fetchZdSupplierOrderPolicy } from "@/lib/data/zd-supplier-order-policy";
import { listSuppliersWithZdLinkedToday } from "@/lib/data/zd-today-suppliers";
import { loadDhlShipments } from "@/lib/customs/dhl-data";
import { query } from "@/lib/db/pool";
import { inquiryNeedsAttention } from "@/lib/department-board/supplier-inquiry";
import type { WeekDayPlan } from "@/lib/orders/summary-workspace";
import { getLatestStockWatchRun, listStockWatchItems, listStockWatchSupplierOrders } from "@/lib/stock-watch/data";
import { createAdminClient } from "@/lib/supabase/admin";
import { warsawNowParts } from "@/lib/time/warsaw";
import type { IndividualOrder } from "@/types/database";

/**
 * Widoki `/api/firma/<widok>` dla organizacji AI działu dostaw (repo mikran-firma-ai): wyłącznie odczyt.
 * Nie wołać stąd funkcji ekranów, które przy okazji zapisują: `fetchVerificationOrders`, `fetchDepartmentBoard` (zamyka
 * stare pytania), `ensureGadkiSite`, `runOrderMaintenanceBeforePageLoad`. Pilnuje tego `scripts/verify-firma-readonly.ts`.
 */
export type FirmaParams = { dostawca: string; q: string; limit: number };

const LIMIT_DEFAULT = 40;
const LIMIT_MAX = 200;

export function parseFirmaParams(search: URLSearchParams): FirmaParams {
  const text = (key: string) => (search.get(key) ?? "").trim().slice(0, 100).toLocaleLowerCase("pl");
  const limit = Number(search.get("limit"));
  return {
    dostawca: text("dostawca"),
    q: text("q"),
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, LIMIT_MAX) : LIMIT_DEFAULT,
  };
}

const has = (needle: string, ...values: Array<string | null | undefined>) =>
  !needle || values.some((v) => v?.toLocaleLowerCase("pl").includes(needle));

/** Ucięta lista zawsze mówi, ile było całości: inaczej brak na liście wygląda jak brak w systemie. */
const cut = <T>(rows: T[], limit: number) => ({ razem: rows.length, pokazano: Math.min(rows.length, limit), lista: rows.slice(0, limit) });

const warsawTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", dateStyle: "short", timeStyle: "short" });

/** Każdy znacznik czasu jako „RRRR-MM-DD GG:MM” w Warszawie: baza oddaje raz UTC, raz przesunięcie, a model porównuje je jak tekst. */
export function withWarsawTimes<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, v) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/.test(v) ? warsawTime.format(new Date(v)) : v
  );
}

const addDays = (dateKey: string, days: number) =>
  new Date(Date.parse(`${dateKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

type BoardAuthorLike = { role?: string | null; sales_person?: { name: string } | null } | null | undefined;
const author = (a: BoardAuthorLike) => a?.sales_person?.name ?? (a?.role ? `konto: ${a.role}` : null);

export function mapBoardQuestion(q: DepartmentBoardQuestion) {
  const inquiries = q.supplierInquiries ?? [];
  return {
    id: q.id,
    tytul: q.title,
    tresc: q.body,
    handlowiec: q.sales_person?.name ?? author(q.author),
    produkty: [q, ...(q.extraProducts ?? [])]
      .map((p) => ({ symbol: p.product_symbol, nazwa: p.product_name, kodMikran: p.mikran_code, twId: p.subiekt_tw_id }))
      .filter((p) => p.symbol || p.nazwa || p.kodMikran || p.twId),
    zadane: q.created_at,
    ostatniaZmiana: q.updated_at,
    stan:
      q.archived_at != null
        ? "zamknięte"
        : q.status === "open"
          ? "czeka na odpowiedź zakupów"
          : inquiries.some(inquiryNeedsAttention)
            ? "dostawca odpisał, handlowiec czeka na odpowiedź"
            : inquiries.some((i) => !i.resolvedAt)
              ? "czeka na dostawcę"
              : "odpowiedziane",
    zapytaniaDoDostawcow: inquiries.map((i) => ({ dostawca: i.supplierName, wyslano: i.sentAt, odpowiedz: i.replyAt ?? null, zwrot: Boolean(i.bounced) })),
    wpisy: q.posts.map((p) => ({ kiedy: p.created_at, kto: author(p.author), tresc: p.body, zdjecia: p.attachments?.length ?? 0 })),
    zdjecia: q.attachments.length,
  };
}

/** Pytania handlowców i ogłoszenia. Zamknięte tylko przy wyszukiwaniu albo jako kilka ostatnich (wzór odpowiedzi). */
async function tablica({ q, limit }: FirmaParams) {
  const [{ questions, closedQuestions }, { announcements }] = await Promise.all([
    fetchDepartmentBoardQuestions({ autoClose: false }),
    fetchDepartmentBoardAnnouncements(null),
  ]);
  const match = (x: DepartmentBoardQuestion) =>
    has(q, x.id, x.title, x.body, x.product_symbol, x.product_name, x.mikran_code, x.sales_person?.name, ...x.posts.map((p) => p.body),
      ...(x.extraProducts ?? []).flatMap((p) => [p.product_symbol, p.product_name, p.mikran_code]));
  return {
    otwarte: cut(questions.filter(match).map(mapBoardQuestion), limit),
    zamkniete: cut(closedQuestions.filter(match).map(mapBoardQuestion), q ? limit : 5),
    ogloszenia: announcements.map((a) => ({ id: a.id, tytul: a.title, tresc: a.body, opublikowano: a.published_at, wygasa: a.expires_at })),
  };
}

const OPEN_STATUSES = ["Nowe", "Weryfikacja", "Zamowione", "Czesciowo_zrealizowane"] as const;

export function mapRequest(o: IndividualOrder) {
  return {
    id: o.id,
    dostawca: o.supplier?.name ?? null,
    handlowiec: o.sales_person?.name ?? null,
    rodzaj: o.request_kind,
    zeby: Boolean(o.is_teeth),
    status: o.status,
    symbol: o.symbol,
    kodMikran: o.mikran_code ?? null,
    twId: o.subiekt_tw_id ?? null,
    produkt: o.products,
    ilosc: o.quantity,
    dostarczono: o.delivered_quantity,
    klient: o.sales_client_name ?? null,
    uwagi: o.sales_request_note ?? null,
    flagaZakupow: o.procurement_flag ?? null,
    flagaOpis: o.procurement_flag_note ?? null,
    zlozono: o.created_at ?? null,
    zamowiono: o.ordered_at,
    zd: o.zd_fulfillment_dok_nr ?? null,
    terminZd: o.zd_fulfillment_deadline ?? null,
    zk: o.source_zk_number ?? null,
    wycofane: o.sales_cancelled_at ?? null,
  };
}

async function openRequests(): Promise<IndividualOrder[]> {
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

/** Otwarte prośby handlowców: nowe, do weryfikacji, zamówione i częściowo dostarczone. */
async function prosby({ dostawca, q, limit }: FirmaParams) {
  const rows = (await openRequests()).filter(
    (o) =>
      has(dostawca, o.supplier?.name) &&
      has(q, o.id, o.symbol, o.products, o.mikran_code, o.status, o.sales_person?.name, o.sales_client_name, o.zd_fulfillment_dok_nr, o.source_zk_number)
  );
  const statusy: Record<string, number> = {};
  for (const o of rows) statusy[o.status] = (statusy[o.status] ?? 0) + 1;
  return { statusy, ...cut(rows.map(mapRequest), limit) };
}

/** Panel dzienny: u kogo zamawiamy dziś i zaległe, plan tygodni, dostawcy na zgłoszenie. */
async function harmonogram({ dostawca }: FirmaParams) {
  const today = warsawNowParts().dateKey;
  const [{ workspace }, orders, zdToday] = await Promise.all([
    fetchSummaryWorkspace(),
    listStockWatchSupplierOrders(),
    listSuppliersWithZdLinkedToday(today),
  ]);
  const toOrder = new Map(orders.map((o) => [o.supplierId, o]));
  const doneToday = new Set(zdToday.map((s) => s.id));
  const requests = new Map<string, number>();
  for (const g of workspace.forSomeoneLeft) requests.set(g.supplierId, (requests.get(g.supplierId) ?? 0) + g.lines.length);
  const day = (d: WeekDayPlan) => ({
    data: d.dateKey,
    dzien: d.weekdayLabel,
    dostawcy: d.items.filter((i) => has(dostawca, i.supplierName)).map((i) => ({ dostawca: i.supplierName, uwagi: i.notes })),
  });
  return {
    dzis: today,
    doZamowieniaTeraz: workspace.left.flatMap((i) => {
      if (i.kind !== "standard" || !has(dostawca, i.supplierName)) return [];
      const meta = workspace.supplierMeta[i.supplierId];
      const calc = toOrder.get(i.supplierId);
      return [
        {
          dostawca: i.supplierName,
          termin: meta?.computed_next_date ?? null,
          poTerminie: Boolean(meta?.computed_next_date && meta.computed_next_date < today),
          zdDzisUtworzone: doneToday.has(i.supplierId),
          noweProsbyPozycji: requests.get(i.supplierId) ?? 0,
          wgAnalizyBrakow: calc ? { pozycji: calc.lineCount, wartoscNettoPln: calc.orderValue, policzono: calc.computedAt } : null,
          minimum: meta?.min_order_value ?? null,
          minimumWaluta: meta?.min_order_currency ?? null,
          progDarmowejDostawyNettoPln: meta?.free_shipping_threshold ?? null,
          urlopDostawcy: Boolean(meta?.on_vacation_now),
          notatki: meta?.notes ?? "",
        },
      ];
    }),
    plan: [...workspace.thisWeekDays, ...workspace.nextWeekDays, ...workspace.weekAfterNextDays].filter((d) => d.dateKey >= today).map(day),
    naZgloszenie: workspace.onDemandSuppliers.filter((s) => has(dostawca, s.supplierName)).map((s) => s.supplierName),
  };
}

/** Nocna analiza silnika Kreatora ZD: ile zamówić u dostawcy i czego zabraknie. Niczego nie przelicza. */
async function braki({ dostawca, q, limit }: FirmaParams) {
  const [run, orders, items] = await Promise.all([getLatestStockWatchRun(), listStockWatchSupplierOrders(), listStockWatchItems()]);
  const przebieg = run && { data: run.runDate, status: run.status, sprzedazDo: run.salesEndDate, dostawcyZBledem: run.scopesFailed.map((f) => f.supplierName) };
  const suppliers = orders.filter((o) => o.lineCount > 0 && has(dostawca, o.supplierName)).sort((a, b) => b.orderValue - a.orderValue);
  // Bez filtra: tylko to, czego zabraknie przed dostawą. Z filtrem: także pozycje do zamówienia i reszta trafień.
  const rows = items
    .filter((i) => has(dostawca, i.supplierName) && has(q, i.twSymbol, i.twNazwa) && (q || i.deliveryRisk || (dostawca && i.inOrder)))
    .sort((a, b) => Number(b.inOrder) - Number(a.inOrder) || (a.daysOfCover ?? 9999) - (b.daysOfCover ?? 9999));
  return {
    przebieg,
    dostawcy: cut(
      suppliers.map((o) => ({
        dostawca: o.supplierName, pozycji: o.lineCount, wartoscNettoPln: o.orderValue, bezCeny: o.unpricedCount, dniZapasu: o.dniZapasu,
        czasDostawyDni: o.leadDays, nastepneZamowienie: o.nextOrderDate, policzono: o.computedAt,
        niepelne: o.truncated || o.historyFetchFailed || o.explodeBomIncomplete || Boolean(o.pendingIndividualsError),
      })),
      limit
    ),
    towary: cut(
      rows.map((i) => ({
        symbol: i.twSymbol, nazwa: i.twNazwa, twId: i.subiektTwId, dostawca: i.supplierName, stan: i.stockQty, zarezerwowane: i.reservedQty,
        dostepne: i.availableQty, wZd: i.openZdQty, sprzedazDziennie: i.velocityDaily, starczyNaDni: i.daysOfCover, skonczySie: i.runOutDate,
        doZamowienia: i.inOrder ? { ilosc: i.orderZdUnits, jednostka: i.orderUnitLabel, sztuk: i.orderPieces, zProsb: i.orderIndividualPieces } : null,
        cenaZakupuNettoPln: i.unitPriceNet, cenaZ: i.priceDokNr, ryzyko: i.deliveryRisk, status: i.status, regula: i.rule, regulaOpis: i.ruleNote,
      })),
      limit
    ),
  };
}

/** Terminy ZD: zaległe i na najbliższe dwa tygodnie, z pozycjami dla handlowców. */
async function dostawy({ dostawca, q, limit }: FirmaParams) {
  const today = warsawNowParts().dateKey;
  const days = await fetchUpcomingDeliveries(today, addDays(today, 14));
  const rows = days.flatMap((d) =>
    d.suppliers
      .filter((s) => has(dostawca, s.supplierName) && has(q, s.zdDocNumber, ...s.zdOnlyDocNumbers, ...s.orders.flatMap((o) => [o.symbol, o.products, o.zd_fulfillment_dok_nr])))
      .map((s) => ({
        termin: s.overdueDeadlineKey ?? d.dateKey,
        poTerminie: Boolean(s.isOverdueDeadline) || d.isOverdue,
        dostawca: s.supplierName,
        zd: [...new Set([s.zdDocNumber, ...s.zdOnlyDocNumbers, ...s.orders.map((o) => o.zd_fulfillment_dok_nr)].filter(Boolean))],
        przewoznikZwykle: s.carrierLabel,
        pozycjeDlaHandlowcow: s.orders.slice(0, 20).map((o) => ({
          symbol: o.symbol, produkt: o.products, ilosc: o.quantity, dostarczono: o.delivered_quantity, handlowiec: o.sales_person?.name ?? null, zd: o.zd_fulfillment_dok_nr ?? null,
        })),
        pozycjiRazem: s.orders.length,
      }))
  );
  return { dzis: today, ...cut(rows, limit) };
}

/** Odprawy celne z OnTime i prośby agencji DHL, które czekają na odpowiedź. */
async function odprawy({ dostawca, q, limit }: FirmaParams) {
  const [{ rows }, dhl] = await Promise.all([
    query<{ id: string; supplier: string | null; invoice_number: string; invoice_date: string | null; zd_number: string | null; status: string; created_at: Date; sent_at: Date | null; pozycji: number }>(
      `SELECT c.id, s.name AS supplier, c.invoice_number, c.invoice_date::text AS invoice_date, c.zd_number, c.status, c.created_at, c.sent_at,
              (SELECT count(*)::int FROM customs_clearance_lines l WHERE l.clearance_id = c.id) AS pozycji
         FROM customs_clearances c LEFT JOIN suppliers s ON s.id = c.supplier_id
        ORDER BY c.created_at DESC LIMIT 200`
    ),
    loadDhlShipments(),
  ]);
  return {
    odprawy: cut(
      rows
        .filter((r) => has(dostawca, r.supplier) && has(q, r.invoice_number, r.zd_number))
        .map((r) => ({ id: r.id, dostawca: r.supplier, faktura: r.invoice_number, dataFaktury: r.invoice_date, zd: r.zd_number, stan: r.status === "sent" ? "wysłana do agencji" : "szkic", pozycji: r.pozycji, utworzono: r.created_at, wyslano: r.sent_at })),
      limit
    ),
    dhlDoOdpowiedzi: (dhl ?? [])
      .filter((s) => has(dostawca, s.sellerName) && has(q, s.awb, s.ticket))
      .map((s) => ({ awb: s.awb, nadawca: s.sellerName, prosbaZ: s.requestedAt, ponaglen: s.reminderCount, uwaga: s.note, fakturaWMailu: s.hasInvoice, etap: s.stage, cloDo: s.dutiesDueAt, cloZaplacone: s.dutiesPaidAt })),
  };
}

/** Karty dostawców: rytm zamówień, minima, kontakt, urlopy; reguły Kreatora i Automatu przy najwyżej 5 trafieniach. */
async function dostawcy({ dostawca, q, limit }: FirmaParams) {
  const [all, vacations] = await Promise.all([fetchSuppliersWithSchedules(undefined, { activeOnly: false }), fetchSuppliersPlannedVacation()]);
  const rows = all.filter((s) => has(dostawca || q, s.name));
  if (!dostawca && !q) {
    const nazwy = rows.filter((s) => s.is_active).map((s) => s.name);
    return { razem: nazwy.length, nazwy };
  }
  const withPolicy = rows.length <= 5;
  return cut(
    await Promise.all(
      rows.slice(0, limit).map(async (s) => ({
        dostawca: s.name, aktywny: s.is_active, rodzaj: s.location, naZgloszenie: s.order_on_demand, coIle: s.interval_raw ?? (s.interval_weeks != null ? `${s.interval_weeks} tyg.` : null), zapasNa: s.stock_raw,
        ostatnieZamowienie: s.schedule?.order_date ?? null, przesunieteNa: s.schedule?.shift_date ?? null, nastepne: s.schedule?.computed_next_date ?? null,
        minimum: s.min_order_value ?? null, minimumWaluta: s.min_order_currency ?? null, progDarmowejDostawyNettoPln: s.free_shipping_threshold ?? null,
        odbiorWlasny: s.pickup_mikran, odbiorPaleta: s.pickup_pallet, khId: s.subiekt_kh_id ?? null, kraj: s.subiekt_country_name ?? null, maile: s.mails, notatki: s.notes, dodatkowe: s.extra_info,
        planowanyUrlop: vacations[s.id] ?? null, reguly: withPolicy ? await fetchZdSupplierOrderPolicy(s.id) : null,
      }))
    ).then((list) => [...list, ...rows.slice(limit).map((s) => ({ dostawca: s.name }))]),
    limit
  );
}

export const FIRMA_VIEWS: Record<string, (params: FirmaParams) => Promise<object>> = { tablica, prosby, harmonogram, braki, dostawy, odprawy, dostawcy };
