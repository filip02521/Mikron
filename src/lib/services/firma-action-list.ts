/**
 * Lista czynności, które firma AI może wykonać w OnTime po zgodzie właściciela. Lista jest zamknięta: czego tu nie ma, tego nie zrobi.
 *
 * Celowo poza listą: konta i uprawnienia, ustawienia aplikacji, usuwanie (dostawców, historii, odpraw, dokumentów), przyjęcia towaru
 * (robi je magazyn), sprawy z ekranu handlowca, wysyłka maila z ZD (właściciel robi to sam, decyzja D4-20 w repo firmy AI) i zlecenia serwisu.
 * `stan` czyta tylko to, co czynność zmienia: z niego powstaje podgląd „przed”, odcisk i dowód „po”.
 */
import {
  actionAcknowledgeProcurementSalesCancel, actionAddIndividualOrders, actionCancelOrder, actionCancelVerification, actionCompleteVerification, actionMarkInformacjaArrived, actionMarkOrdered,
  actionProcessIndividual, actionSetProcurementCancelDisposition, actionSetProcurementRequestFlags, actionSetSupplierActive, actionShiftOrder, actionUpdateIndividualRequest,
  actionUpdateProcurementCancelNote, actionUpdateScheduleDates, actionUpsertSupplier, actionUpsertVacation, type UpsertSupplierForm,
} from "@/app/actions/admin";
import { actionCreateCarrierPhone, actionUpdateCarrierPhone } from "@/app/actions/carrier-phones";
import {
  actionConfirmAllCustomsLines, actionCreateCustomsClearance, actionMarkCustomsClearanceSent, actionSaveCustomsLine, actionSendCustomsClearanceEmail, actionSetCustomsDocumentArticles,
  actionUpdateCustomsClearanceHeader, actionUpdateCustomsShipment, actionUploadCustomsInvoice,
} from "@/app/actions/customs-clearance";
import { actionCreateDhlClearance, actionDismissDhlShipment } from "@/app/actions/customs-dhl";
import { actionArchiveAnnouncement, actionArchiveQuestion, actionCreateAnnouncement, actionReopenQuestion } from "@/app/actions/department-board";
import { actionSendSupplierInquiry } from "@/app/actions/department-board-inquiry";
import { actionAddGadkiSiteNote, actionLinkGadkiZk, actionRefreshGadkiZk, actionSetGadkiLineNote, actionSetGadkiLinePallet } from "@/app/actions/external-warehouse-gadki";
import { actionSetOcCheckResolved } from "@/app/actions/oc-check";
import { actionArchiveOperationsNote, actionCreateOperationsNote } from "@/app/actions/operations-notepad";
import { actionApplyPriceListChunk, actionPreparePriceList, actionSetPriceItemsSelected } from "@/app/actions/price-lists";
import { actionAssignProductSupplier } from "@/app/actions/product-catalog";
import { actionRolApprove, actionRolEnsureZd, actionRolPrepareMail, actionRolReopen, actionRolSendMail, actionRolSetInvoice, actionRolSetLine, actionScanRolMonth } from "@/app/actions/rol";
import { actionSetStockWatchRule } from "@/app/actions/stock-watch";
import { actionAddSupplierSubiektKhAlias, actionSetSupplierSubiektKhId } from "@/app/actions/subiekt";
import { actionUploadCustomsDocument } from "@/app/actions/supplier-customs-documents";
import { actionClearTeethDeliveryDateOverride, actionMarkTeethOrdered, actionMarkTeethScheduleOrdered, actionOverrideTeethDeliveryDate, actionShiftTeethSchedule, actionUploadTeethOrderFile } from "@/app/actions/teeth-orders";
import { actionSetTeethShortageActive, actionUpsertTeethShortage } from "@/app/actions/teeth-shortages";
import {
  actionCreateZdAutoProposalNow, actionDeleteZdEstimateMinStock, actionMarkZdAutoProposalSentManually, actionRejectZdAutoProposal, actionSaveZdProductNote, actionSaveZdSupplierOrderPolicy, actionUpsertZdEstimateMinStock,
  actionUpsertZdEstimatePackaging, actionUpsertZdProductPair,
} from "@/app/actions/zd-estimate";
import { loadClearanceView } from "@/lib/customs/customs-data";
import { customsEmailSubject } from "@/lib/customs/customs-email";
import { listCustomsMailAttachments } from "@/lib/customs/customs-mail-attachments";
import { shipmentFromRow, type CustomsShipmentRow } from "@/lib/customs/customs-shipment";
import { fetchZdSupplierOrderPolicy } from "@/lib/data/zd-supplier-order-policy";
import { query } from "@/lib/db/pool";
import { parseInterval } from "@/lib/orders/dates";
import { PRICE_LIST_PROFILES } from "@/lib/price-lists/price-list";
import { czynnosc, odmowa, type Czynnosc, type Product } from "@/lib/services/firma-actions";
import { withoutCredentials } from "@/lib/services/firma-params";
import { createAdminClient } from "@/lib/supabase/admin";
import { FirmaWriteError } from "@/lib/services/firma-write-types";
import { TEETH_PRODUCT_LINES } from "@/lib/teeth/teeth-catalog";
import type { IndividualOrder } from "@/types/database";

type Row = Record<string, unknown>;
const wiersze = async (sql: string, args: unknown[] = []) => (await query<Row>(sql, args)).rows;
const jeden = async (sql: string, args: unknown[] = []) => (await wiersze(sql, args))[0] ?? null;
/** Wiersz, który musi istnieć: inaczej pracownik pomylił id albo sprawę ktoś już zamknął. */
async function musiByc<T extends Row = Row>(co: string, sql: string, args: unknown[]): Promise<T> {
  const r = await jeden(sql, args);
  if (!r) throw new FirmaWriteError(404, `W OnTime nie ma takiej ${co}. Odczytaj listę jeszcze raz.`);
  return r as T;
}
const zle = (message: string) => new FirmaWriteError(400, message);

// --- pola używane w kilku czynnościach ------------------------------------------------------------------------------------------
const DOSTAWCA = { typ: "dostawca", opis: "pełna nazwa dostawcy z OnTime" } as const;
const TOWAR = { typ: "towar", opis: "symbol albo twId" } as const;
/** OnTime rozumie „4 tygodnie”, a „co 4 tygodnie” zapisałby bez liczby i dostawca zostałby bez terminów zamówień. */
function okres(v: string): string | null {
  const bezCo = v.replace(/^co\s+/i, "");
  return /^\d+\s*(tyg|mies)/i.test(bezCo) && parseInterval(bezCo) ? bezCo : null;
}
const PROSBY = { typ: "lista_id", opis: "id próśb z odczytu prosby" } as const;
const PROSBA = { typ: "id", opis: "id prośby z odczytu prosby" } as const;
const NOTATKA = { typ: "tekst", opis: "krótka notatka", opcja: true, max: 500 } as const;
const KARTA = {
  rodzaj: { typ: "tekst", opis: "skąd dostarcza", wybor: ["POLSKA", "ZAGRANICA", "IMPORT"], opcja: true },
  coIle: { typ: "tekst", opis: "rytm zamówień: liczba tygodni albo miesięcy, np. „4 tygodnie” lub „2 miesiące”", opcja: true, czysci: true, max: 120, norma: okres },
  zapasNa: { typ: "tekst", opis: "na jak długo zamawiamy: liczba tygodni albo miesięcy, np. „6 tygodni”", opcja: true, czysci: true, max: 120, norma: okres },
  naZgloszenie: { typ: "tak_nie", opis: "zamawiamy tylko na zgłoszenie", opcja: true },
  sposob: { typ: "tekst", opis: "jak zamawiamy", wybor: ["mail", "telefon", "internet"], opcja: true },
  kontakt: { typ: "tekst", opis: "adresy e-mail do zamówień, telefon albo strona, zgodnie ze sposobem zamawiania", opcja: true, max: 1000 },
  dodatkowe: { typ: "tekst", opis: "dodatkowe informacje na karcie", opcja: true, czysci: true, max: 2000 },
  odbiorWlasny: { typ: "tak_nie", opis: "odbieramy sami", opcja: true },
  odbiorPaleta: { typ: "tak_nie", opis: "odbiór paletą", opcja: true },
  minimum: { typ: "liczba", opis: "minimalna wartość zamówienia", opcja: true, czysci: true, max: 10_000_000 },
  minimumWaluta: { typ: "tekst", opis: "waluta minimum, np. EUR", opcja: true, max: 3 },
  progDarmowejDostawyNettoPln: { typ: "liczba", opis: "od jakiej kwoty netto dostawa jest darmowa", opcja: true, czysci: true, max: 10_000_000 },
} as const;

// --- stany ------------------------------------------------------------------------------------------------------------------------
const kartaDostawcy = (id: string) =>
  jeden(
    `SELECT s.name AS dostawca, s.is_active AS aktywny, s.location AS rodzaj, s.interval_raw AS "coIle", s.stock_raw AS "zapasNa", s.order_on_demand AS "naZgloszenie", s.notes AS sposob, s.mails AS kontakt,
            s.extra_info AS dodatkowe, s.pickup_mikran AS "odbiorWlasny", s.pickup_pallet AS "odbiorPaleta", s.min_order_value AS minimum, s.min_order_currency AS "minimumWaluta",
            s.free_shipping_threshold AS "progDarmowejDostawyNettoPln", s.subiekt_kh_id AS "khId",
            (SELECT json_agg(a.subiekt_kh_id ORDER BY a.subiekt_kh_id) FROM supplier_subiekt_kh_aliases a WHERE a.supplier_id = s.id) AS "khDodatkowe"
       FROM suppliers s WHERE s.id = $1`,
    [id]
  );
const tenSam = (nazwa: string) => jeden("SELECT name AS dostawca, is_active AS aktywny, location AS rodzaj, mails AS kontakt FROM suppliers WHERE lower(btrim(name)) = lower($1) ORDER BY id LIMIT 1", [nazwa]);
const harmonogram = (id: string) =>
  jeden(
    `SELECT s.name AS dostawca, h.order_date::text AS "ostatnieZamowienie", h.shift_date::text AS "przesunieteNa", h.computed_next_date::text AS nastepne
       FROM suppliers s LEFT JOIN supplier_schedules h ON h.supplier_id = s.id WHERE s.id = $1`,
    [id]
  );
async function prosby(ids: string[]) {
  const rows = await wiersze(
    `SELECT o.id, o.status, s.name AS dostawca, p.name AS handlowiec, o.symbol, o.products AS produkt, o.quantity AS ilosc, o.order_type AS "jakZamowiono", o.already_ordered AS "juzZamowione",
            o.sales_request_note AS uwagi, f.label AS flaga, o.procurement_flag_note AS "flagaOpis", o.procurement_cancel_note AS "wiadomoscAnulowania", o.sales_cancelled_at IS NOT NULL AS wycofana,
            o.procurement_sales_cancel_ack_at IS NOT NULL AS "wycofaniePrzyjete", o.procurement_cancel_disposition AS "coZTowarem", o.teeth_delivery_date::text AS "terminZebow"
       FROM individual_orders o LEFT JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN sales_people p ON p.id = o.sales_person_id
       LEFT JOIN procurement_flag_definitions f ON f.id::text = o.procurement_flag::text
      WHERE o.id = ANY($1::uuid[]) ORDER BY o.id`,
    [ids]
  );
  if (rows.length !== ids.length) throw new FirmaWriteError(404, `W OnTime nie ma ${ids.length - rows.length} z ${ids.length} próśb. Odczytaj prosby jeszcze raz.`);
  return rows;
}
const prosba = async (id: string) =>
  musiByc<IndividualOrder & Row>("prośby", "SELECT * FROM individual_orders WHERE id = $1", [id]);
async function watek(id: string) {
  const t = await musiByc("pozycji na tablicy", "SELECT kind, title AS tytul, status, archived_at IS NOT NULL AS zamkniete FROM department_board_threads WHERE id = $1", [id]);
  const wpisy = await jeden("SELECT count(*)::int AS wpisow, max(created_at) AS ostatni FROM department_board_posts WHERE thread_id = $1", [id]);
  const pytania = await wiersze(`SELECT supplier_name AS dostawca, subject AS temat, to_addresses AS "do", sent_at AS wyslano FROM supplier_inquiry_emails WHERE thread_id = $1 ORDER BY sent_at`, [id]);
  return { ...t, ...wpisy, zapytaniaDoDostawcow: pytania };
}
const pytanieNaTablicy = async (id: string) => {
  const w = await watek(id);
  if ((w as Row).kind !== "question") throw new FirmaWriteError(404, "To nie jest pytanie handlowca.");
  return w;
};
const regulyTowaru = (t: Product) =>
  jeden(
    `SELECT $2::text AS symbol, $3::text AS nazwa,
            EXISTS (SELECT 1 FROM zd_estimate_exclusions WHERE subiekt_tw_id = $1) AS wykluczony, EXISTS (SELECT 1 FROM zd_estimate_on_request WHERE subiekt_tw_id = $1) AS "tylkoNaProsbe",
            (SELECT min_stock_szt FROM zd_estimate_min_stock WHERE subiekt_tw_id = $1) AS "zapasMinimalny",
            (SELECT json_build_object('sztuk', units_per_package, 'nazwa', package_label, 'zapis', document_unit_mode, 'wielokrotnosc', order_multiple, 'uwaga', note) FROM zd_estimate_packaging WHERE subiekt_tw_id = $1) AS opakowanie,
            (SELECT note FROM subiekt_products WHERE subiekt_tw_id = $1) AS notatka,
            (SELECT json_agg(json_build_object('opakowanie', pack_symbol, 'sztuka', piece_symbol, 'sztuk', units_per_pack) ORDER BY id) FROM zd_product_pairs WHERE $1 IN (pack_tw_id, piece_tw_id)) AS pary,
            (SELECT s.name FROM subiekt_products p JOIN suppliers s ON s.id = p.manual_supplier_id WHERE p.subiekt_tw_id = $1) AS "dostawcaWskazanyRecznie"`,
    [t.twId, t.symbol, t.nazwa]
  );
const odprawa = (id: string) =>
  musiByc(
    "odprawy",
    `SELECT s.name AS dostawca, c.status AS stan, c.invoice_number AS faktura, c.invoice_date::text AS "dataFaktury", c.currency AS waluta, c.shipment_description AS opis, c.invoice_file_name AS "plikFaktury", c.agency_email AS agencja,
            c.forwarder AS spedytor, c.transport_ref AS "numerTransportu", c.eta::text, c.arrived_at::text AS dotarla, c.free_storage_days AS "dniBezSkladowego", c.duties_amount AS naleznosci, c.duties_paid_at::text AS "naleznosciZaplacone",
            c.mrn, c.delivered_at::text AS dostarczono,
            (SELECT json_agg(json_build_object('id', l.id, 'kod', l.supplier_article_code, 'nazwa', l.supplier_name, 'cn', k.cn_code, 'opis', k.description_pl, 'vat', k.vat_rate, 'zatwierdzona', k.status = 'confirmed') ORDER BY l.position)
               FROM customs_clearance_lines l LEFT JOIN customs_product_cards k ON k.id = l.card_id WHERE l.clearance_id = c.id) AS pozycje
       FROM customs_clearances c LEFT JOIN suppliers s ON s.id = c.supplier_id WHERE c.id = $1`,
    [id]
  );
const zebyHarmonogram = (id: string) =>
  musiByc(
    "pozycji harmonogramu zębów",
    `SELECT s.name AS dostawca, t.last_order_date::text AS "ostatnieZamowienie", t.shift_date::text AS "przesunieteNa", t.computed_next_date::text AS nastepne FROM teeth_supplier_schedules t JOIN suppliers s ON s.id = t.supplier_id WHERE t.supplier_id = $1`,
    [id]
  );
const cennik = (id: string) =>
  musiByc(
    "listy cen",
    `SELECT m.cecha_name AS cennik, m.file_name AS plik, m.valid_from::text AS "wazneOd", count(i.id)::int AS pozycji, count(i.id) FILTER (WHERE i.selected AND i.status = 'pending')::int AS "czekaNaZapis",
            md5(string_agg(concat_ws(':', i.id, i.old_purchase, i.old_retail, i.new_purchase, i.new_retail), ',' ORDER BY i.id) FILTER (WHERE i.selected AND i.status = 'pending')) AS "_zaznaczone",
            (SELECT json_object_agg(z.status, z.ile ORDER BY z.status) FROM (SELECT status, count(*)::int AS ile FROM price_list_items WHERE import_id = m.id GROUP BY status) z) AS wyniki
       FROM price_list_imports m LEFT JOIN price_list_items i ON i.import_id = m.id WHERE m.id = $1 GROUP BY m.id`,
    [id]
  );
const zaznaczone = async (id: string) => (await wiersze("SELECT id::text AS id FROM price_list_items WHERE import_id = $1 AND selected AND status = 'pending'", [id])).map((w) => String((w as Row).id));
const produkt = (t: Product) => ({ subiektTwId: t.twId, twSymbol: t.symbol, twNazwa: t.nazwa });

/** Karta z bazy z naniesionymi zmianami: akcja zapisuje całą kartę, więc pola, których pracownik nie podał, zostają. */
async function karta(id: string, zmiany: Row): Promise<UpsertSupplierForm> {
  const s = (await jeden("SELECT * FROM suppliers WHERE id = $1", [id]))!;
  const z = (k: string, kol: string, pusty: unknown = "") => (zmiany[k] !== undefined ? (zmiany[k] ?? pusty) : (s[kol] ?? pusty));
  return {
    id, name: String(zmiany.nowaNazwa ?? s.name), location: z("rodzaj", "location") as UpsertSupplierForm["location"], pickup_mikran: Boolean(z("odbiorWlasny", "pickup_mikran", false)), pickup_pallet: Boolean(z("odbiorPaleta", "pickup_pallet", false)),
    notes: String(z("sposob", "notes")), mails: String(z("kontakt", "mails")), extra_info: [z("dodatkowe", "extra_info"), zmiany.dopisz].filter(Boolean).join("\n"),
    interval_raw: String(z("coIle", "interval_raw")), stock_raw: String(z("zapasNa", "stock_raw")), stats_mode: s.stats_mode as UpsertSupplierForm["stats_mode"], order_on_demand: Boolean(z("naZgloszenie", "order_on_demand", false)),
    is_active: Boolean(s.is_active), min_order_value: liczbaLubNull(z("minimum", "min_order_value", null)), min_order_currency: z("minimumWaluta", "min_order_currency", null) as string | null,
    free_shipping_threshold: liczbaLubNull(z("progDarmowejDostawyNettoPln", "free_shipping_threshold", null)),
  };
}
const liczbaLubNull = (v: unknown) => (v == null || v === "" ? null : Number(v));

// --- dostawcy ---------------------------------------------------------------------------------------------------------------------
const dostawcy = {
  dostawca_dodaj: czynnosc({
    dzial: "dostawcy", opis: "Zakłada kartę nowego dostawcy.",
    pola: { nazwa: { typ: "tekst", opis: "nazwa dostawcy", max: 120 }, ...KARTA, rodzaj: { typ: "tekst", opis: "skąd dostarcza", wybor: ["POLSKA", "ZAGRANICA", "IMPORT"] }, sposob: { typ: "tekst", opis: "jak zamawiamy", wybor: ["mail", "telefon", "internet"] }, kontakt: { typ: "tekst", opis: "adresy e-mail do zamówień, telefon albo strona, zgodnie ze sposobem zamawiania", max: 1000 }, khId: { typ: "liczba", opis: "id kontrahenta w Subiekcie", opcja: true, calkowita: true, min: 1, max: 2_147_483_647 } },
    // Podobne nazwy widzi właściciel: baza pilnuje tylko identycznego zapisu.
    stan: async (p) => ({ jestJuz: await tenSam(p.nazwa), podobne: await wiersze("SELECT name AS dostawca, is_active AS aktywny FROM suppliers WHERE name ILIKE $1 ORDER BY name LIMIT 8", [`%${(p.nazwa.split(/\s+/)[0] ?? "").replace(/[\\%_]/g, "\\$&")}%`]) }),
    zapisz: async (p) => {
      const jest = await tenSam(p.nazwa);
      if (jest) throw new FirmaWriteError(409, `Dostawca „${jest.dostawca}” już jest w OnTime${jest.aktywny ? "" : " (nieaktywny)"}.`);
      const w = await actionUpsertSupplier({
        name: p.nazwa, location: p.rodzaj as UpsertSupplierForm["location"], pickup_mikran: p.odbiorWlasny ?? false, pickup_pallet: p.odbiorPaleta ?? false, notes: p.sposob, mails: p.kontakt, extra_info: p.dodatkowe ?? "",
        interval_raw: p.coIle ?? "", stock_raw: p.zapasNa ?? "", stats_mode: "LACZNIE", order_on_demand: p.naZgloszenie ?? false, is_active: true, min_order_value: p.minimum ?? null, min_order_currency: p.minimumWaluta ?? null,
        free_shipping_threshold: p.progDarmowejDostawyNettoPln ?? null,
      });
      if (!w.success || p.khId === undefined) return w;
      const nie = odmowa(await actionSetSupplierSubiektKhId(w.id, p.khId).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : "" })));
      return nie ? { ...w, ostrzezenie: `Dostawca jest założony, ale bez połączenia z Subiektem: ${nie}` } : w;
    },
  }),
  dostawca_zmien: czynnosc({
    dzial: "dostawcy", opis: "Zmienia podane pola karty dostawcy; reszta karty zostaje.",
    pola: { dostawca: DOSTAWCA, nowaNazwa: { typ: "tekst", opis: "nowa nazwa", opcja: true, max: 120 }, ...KARTA, dopisz: { typ: "tekst", opis: "tekst dopisany na końcu dodatkowych informacji", opcja: true, max: 1000 } },
    stan: (p) => kartaDostawcy(p.dostawca.id),
    zapisz: async ({ dostawca, ...zmiany }) => {
      if (!Object.values(zmiany).some((v) => v !== undefined)) throw zle("Podaj choć jedno pole do zmiany.");
      const s = (await kartaDostawcy(dostawca.id)) as { kontakt?: string; dodatkowe?: string };
      // Pracownik nie widzi loginów z karty, więc nie może ich nadpisać.
      if ((zmiany.kontakt !== undefined && withoutCredentials(s.kontakt) !== (s.kontakt ?? "")) || (zmiany.dodatkowe !== undefined && withoutCredentials(s.dodatkowe) !== (s.dodatkowe ?? ""))) {
        throw new FirmaWriteError(409, "W tym polu karty są dane logowania, których firma AI nie widzi. Użyj „dopisz” albo zmień kartę w OnTime.");
      }
      const inny = zmiany.nowaNazwa && zmiany.nowaNazwa.toLowerCase() !== dostawca.name.trim().toLowerCase() ? await tenSam(zmiany.nowaNazwa) : null;
      if (inny) throw new FirmaWriteError(409, `Dostawca „${inny.dostawca}” już jest w OnTime.`);
      return actionUpsertSupplier(await karta(dostawca.id, zmiany));
    },
  }),
  dostawca_aktywny: czynnosc({
    dzial: "dostawcy", opis: "Włącza albo wyłącza dostawcę. Karty i historii nie usuwa.",
    pola: { dostawca: DOSTAWCA, aktywny: { typ: "tak_nie", opis: "true: zamawiamy, false: nieaktywny" } },
    stan: async (p) => ({ ...(await kartaDostawcy(p.dostawca.id)), ...(await harmonogram(p.dostawca.id)) }),
    zapisz: (p) => actionSetSupplierActive(p.dostawca.id, p.aktywny),
  }),
  dostawca_subiekt: czynnosc({
    dzial: "dostawcy", opis: "Łączy dostawcę z kontrahentem w Subiekcie.",
    pola: { dostawca: DOSTAWCA, khId: { typ: "liczba", opis: "id kontrahenta w Subiekcie", calkowita: true, min: 1, max: 2_147_483_647 }, dodatkowy: { typ: "tak_nie", opis: "true: to drugi kontrahent tego samego dostawcy", opcja: true } },
    stan: (p) => kartaDostawcy(p.dostawca.id),
    zapisz: async (p): Promise<unknown> => (p.dodatkowy ? actionAddSupplierSubiektKhAlias(p.dostawca.id, p.khId) : actionSetSupplierSubiektKhId(p.dostawca.id, p.khId)),
  }),
  dostawca_urlop: czynnosc({
    dzial: "dostawcy", opis: "Wpisuje przerwę dostawcy albo zmienia istniejącą; OnTime przelicza terminy zamówień.",
    pola: {
      dostawca: DOSTAWCA, od: { typ: "data", opis: "pierwszy dzień przerwy" }, do: { typ: "data", opis: "ostatni dzień przerwy" }, zamowieniaDo: { typ: "data", opis: "do kiedy jeszcze przyjmą zamówienie" },
      urlop: { typ: "id", opis: "id istniejącej przerwy, gdy ją zmieniasz", opcja: true }, aktywny: { typ: "tak_nie", opis: "false: przerwa odwołana", opcja: true },
    },
    stan: async (p) => ({
      ...(await harmonogram(p.dostawca.id)),
      przerwy: await wiersze(`SELECT id, start_date::text AS od, end_date::text AS "do", last_order_date::text AS "zamowieniaDo", active AS aktywna FROM vacations WHERE supplier_id = $1 ORDER BY start_date DESC LIMIT 10`, [p.dostawca.id]),
    }),
    zapisz: (p) => actionUpsertVacation({ id: p.urlop, supplier_id: p.dostawca.id, start_date: p.od, end_date: p.do, last_order_date: p.zamowieniaDo, active: p.aktywny ?? true }),
  }),
  dostawca_zasady: czynnosc({
    dzial: "dostawcy", opis: "Zasady liczenia zamówienia dla dostawcy: Kreator i Automat. Sposób liczenia zmienia się tylko w OnTime, po próbie na historii.",
    pola: {
      dostawca: DOSTAWCA, naIleDni: { typ: "liczba", opis: "na ile dni zamawiamy", opcja: true, czysci: true, calkowita: true, min: 1, max: 365 },
      coIleDni: { typ: "liczba", opis: "co ile dni zamawiamy", opcja: true, czysci: true, calkowita: true, min: 1, max: 365 }, automat: { typ: "tak_nie", opis: "false wyłącza propozycje Automatu; pierwszy raz włącza się je w OnTime po próbie na historii", opcja: true },
      godzinaOdciecia: { typ: "tekst", opis: "do której handlowcy dokładają prośby, GG:MM", opcja: true, max: 5 }, tempo: { typ: "tekst", opis: "tempo sprzedaży", wybor: ["max", "trend"], opcja: true },
    },
    stan: async (p) => {
      const z = await fetchZdSupplierOrderPolicy(p.dostawca.id);
      return { dostawca: p.dostawca.name, strategia: z.strategy, naIleDni: z.targetDays, coIleDni: z.cycleDays, automat: z.autoLevel > 0, godzinaOdciecia: z.cutoffTime, tempo: z.rateMode };
    },
    zapisz: async (p) => {
      const z = await fetchZdSupplierOrderPolicy(p.dostawca.id);
      return actionSaveZdSupplierOrderPolicy({
        supplierId: p.dostawca.id, strategy: z.strategy, targetDays: p.naIleDni === undefined ? z.targetDays : p.naIleDni, cycleDays: p.coIleDni === undefined ? z.cycleDays : p.coIleDni,
        autoLevel: p.automat === undefined ? z.autoLevel : p.automat ? (z.autoLevel || 1) : 0, cutoffTime: p.godzinaOdciecia ?? z.cutoffTime, rateMode: (p.tempo ?? z.rateMode) as typeof z.rateMode,
      });
    },
  }),
} satisfies Record<string, Czynnosc>;

// --- terminy zamówień ---------------------------------------------------------------------------------------------------------------
const terminy = {
  zamowienie_przesun: czynnosc({
    dzial: "terminy zamówień", opis: "Przesuwa następne zamówienie u dostawcy na inny dzień albo o kilka tygodni.",
    pola: { dostawca: DOSTAWCA, data: { typ: "data", opis: "nowy dzień zamówienia", opcja: true }, tygodni: { typ: "liczba", opis: "o ile tygodni", opcja: true, calkowita: true, min: 1, max: 26 } },
    stan: (p) => harmonogram(p.dostawca.id),
    zapisz: (p) => {
      if ((p.data === undefined) === (p.tygodni === undefined)) throw zle("Podaj data albo tygodni.");
      return actionShiftOrder(p.dostawca.id, p.tygodni ?? null, p.data ?? null);
    },
  }),
  zamowienie_oznacz: czynnosc({
    dzial: "terminy zamówień", opis: "Oznacza zamówienie u dostawcy jako złożone dzisiaj i liczy następny termin.",
    pola: { dostawca: DOSTAWCA }, stan: (p) => harmonogram(p.dostawca.id), zapisz: (p) => actionMarkOrdered(p.dostawca.id),
  }),
  harmonogram_popraw: czynnosc({
    dzial: "terminy zamówień", opis: "Poprawia daty w harmonogramie: ostatnie zamówienie albo następny termin.",
    pola: { dostawca: DOSTAWCA, ostatnieZamowienie: { typ: "data", opis: "kiedy naprawdę zamówiono", opcja: true, czysci: true }, nastepne: { typ: "data", opis: "następny termin", opcja: true, czysci: true } },
    stan: (p) => harmonogram(p.dostawca.id),
    zapisz: (p) => {
      if (p.ostatnieZamowienie === undefined && p.nastepne === undefined) throw zle("Podaj ostatnieZamowienie albo nastepne.");
      return actionUpdateScheduleDates(p.dostawca.id, { orderDate: p.ostatnieZamowienie, nextDate: p.nastepne });
    },
  }),
} satisfies Record<string, Czynnosc>;

// --- prośby handlowców --------------------------------------------------------------------------------------------------------------
const JAK = { "główne": "GLOWNE", "uzupełniające": "POBOCZNE", "już zamówione": "JUZ_ZAMOWIONE" } as const;
const prosbyHandlowcow = {
  prosba_dodaj: czynnosc({
    dzial: "prośby", opis: "Dodaje prośbę w imieniu handlowca.",
    pola: {
      handlowiec: { typ: "handlowiec", opis: "imię i nazwisko handlowca z OnTime" }, dostawca: DOSTAWCA, towar: TOWAR, ilosc: { typ: "liczba", opis: "ile sztuk", calkowita: true, min: 1, max: 100_000 },
      zapytanie: { typ: "tak_nie", opis: "true: tylko pytanie o dostępność, bez zamawiania", opcja: true }, klient: { typ: "tekst", opis: "dla którego klienta", opcja: true, max: 120 }, uwagi: NOTATKA, mimoStanu: { typ: "tak_nie", opis: "true: zamawiamy, choć towar jest na stanie", opcja: true },
    },
    stan: async (p) =>
      wiersze(`SELECT o.id, o.status, o.quantity AS ilosc, o.sales_client_name AS klient FROM individual_orders o WHERE o.sales_person_id = $1 AND o.subiekt_tw_id = $2 AND o.status IN ('Nowe', 'Weryfikacja', 'Zamowione') AND o.sales_cancelled_at IS NULL ORDER BY o.id`, [p.handlowiec.id, p.towar.twId]),
    zapisz: (p) =>
      actionAddIndividualOrders({
        acknowledgeSufficientStock: p.mimoStanu,
        entries: [{ supplierId: p.dostawca.id, salesPersonId: p.handlowiec.id, symbol: p.towar.symbol ?? undefined, product: p.towar.nazwa, quantity: String(p.ilosc), requestKind: p.zapytanie ? "informacja" : "zamowienie", clientName: p.klient, requestNote: p.uwagi, subiektTwId: p.towar.twId, source: "catalog" }],
      }),
  }),
  prosba_zmien: czynnosc({
    dzial: "prośby", opis: "Zmienia prośbę, której jeszcze nie zamówiono: dostawcę, towar, ilość albo uwagi.", mail: true,
    pola: { prosba: PROSBA, dostawca: { ...DOSTAWCA, opcja: true }, towar: { ...TOWAR, opcja: true }, ilosc: { typ: "liczba", opis: "ile sztuk", opcja: true, calkowita: true, min: 1, max: 100_000 }, uwagi: { ...NOTATKA, czysci: true }, mimoStanu: { typ: "tak_nie", opis: "true: zamawiamy, choć towar jest na stanie", opcja: true } },
    stan: (p) => prosby([p.prosba]),
    zapisz: async (p) => {
      const o = await prosba(p.prosba);
      if (o.is_teeth) throw new FirmaWriteError(409, "Prośbę o zęby zmienia się w panelu zębów w OnTime.");
      if (!p.dostawca && !o.supplier_id) throw zle("Ta prośba nie ma dostawcy: podaj go.");
      const t = p.towar;
      return actionUpdateIndividualRequest([o.id], {
        supplierId: p.dostawca?.id ?? o.supplier_id!, salesPersonId: o.sales_person_id!, requestKind: o.request_kind ?? "zamowienie", requestNote: p.uwagi, acknowledgeSufficientStock: p.mimoStanu,
        lines: [{
          id: o.id, symbol: t ? (t.symbol ?? "") : (o.symbol ?? ""), mikranCode: t ? "" : (o.mikran_code ?? ""), product: t?.nazwa ?? o.products ?? "", quantity: p.ilosc === undefined ? (o.quantity ?? "") : String(p.ilosc),
          clientName: o.sales_client_name ?? undefined, clientKhId: o.sales_client_kh_id ?? null, subiektTwId: t?.twId ?? o.subiekt_tw_id ?? null,
        }],
      });
    },
  }),
  prosba_zweryfikuj: czynnosc({
    dzial: "prośby", opis: "Kończy weryfikację prośby: wskazuje dostawcę i towar, prośba trafia do zamówienia.",
    pola: { prosba: PROSBA, dostawca: DOSTAWCA, towar: TOWAR, ilosc: { typ: "liczba", opis: "ile sztuk", opcja: true, calkowita: true, min: 1, max: 100_000 }, mimoStanu: { typ: "tak_nie", opis: "true: zamawiamy, choć towar jest na stanie", opcja: true } },
    stan: (p) => prosby([p.prosba]),
    zapisz: async (p) => {
      const o = await prosba(p.prosba);
      return actionCompleteVerification(o.id, { supplierId: p.dostawca.id, salesPersonId: o.sales_person_id!, symbol: p.towar.symbol ?? undefined, product: p.towar.nazwa, quantity: p.ilosc === undefined ? (o.quantity ?? undefined) : String(p.ilosc), requestKind: o.request_kind ?? "zamowienie", subiektTwId: p.towar.twId, acknowledgeSufficientStock: p.mimoStanu });
    },
  }),
  prosba_zamowiona: czynnosc({
    dzial: "prośby", opis: "Oznacza prośby jako zamówione: z głównym zamówieniem, uzupełniająco albo jako zamówione wcześniej.",
    pola: { prosby: PROSBY, jak: { typ: "tekst", opis: "rodzaj zamówienia", wybor: Object.keys(JAK) } },
    stan: (p) => prosby(p.prosby),
    zapisz: (p) => actionProcessIndividual(p.prosby, JAK[p.jak as keyof typeof JAK]),
  }),
  prosba_anuluj: czynnosc({
    dzial: "prośby", opis: "Anuluje prośbę; handlowiec dostaje maila z wiadomością.", mail: true,
    pola: { prosba: PROSBA, wiadomosc: { typ: "tekst", opis: "powód dla handlowca", max: 500 } },
    stan: (p) => prosby([p.prosba]),
    zapisz: async (p) => ((await prosba(p.prosba)).status === "Weryfikacja" ? actionCancelVerification(p.prosba, p.wiadomosc) : actionCancelOrder(p.prosba, p.wiadomosc)),
  }),
  prosba_powod_anulowania: czynnosc({
    dzial: "prośby", opis: "Poprawia wiadomość przy anulowanej prośbie; handlowiec dostaje maila.", mail: true,
    pola: { prosba: PROSBA, wiadomosc: { typ: "tekst", opis: "nowa wiadomość dla handlowca", max: 500 } },
    stan: (p) => prosby([p.prosba]), zapisz: (p) => actionUpdateProcurementCancelNote(p.prosba, p.wiadomosc),
  }),
  prosba_flaga: czynnosc({
    dzial: "prośby", opis: "Ustawia albo zdejmuje flagę zakupów na prośbach.",
    pola: { prosby: PROSBY, flaga: { typ: "tekst", opis: "nazwa flagi z odczytu slowniki; null zdejmuje", czysci: true, max: 60 }, opis: { ...NOTATKA, max: 200 } },
    stan: (p) => prosby(p.prosby),
    zapisz: async (p) => {
      if (p.flaga === null) return actionSetProcurementRequestFlags(p.prosby, null);
      const f = await wiersze("SELECT id::text AS id FROM procurement_flag_definitions WHERE lower(label) = lower($1)", [p.flaga]);
      if (f.length !== 1) throw new FirmaWriteError(404, `W OnTime nie ma flagi „${p.flaga}”.`);
      return actionSetProcurementRequestFlags(p.prosby, String(f[0]!.id), p.opis);
    },
  }),
  prosba_dostepne: czynnosc({
    dzial: "prośby", opis: "Zapytanie o dostępność: towar już jest. Handlowiec dostaje maila.", mail: true,
    pola: { prosby: PROSBY }, stan: (p) => prosby(p.prosby), zapisz: (p) => actionMarkInformacjaArrived(p.prosby),
  }),
  wycofanie_przyjmij: czynnosc({
    dzial: "prośby", opis: "Przyjmuje do wiadomości, że handlowiec wycofał prośbę; można od razu wskazać, co z towarem.",
    pola: { prosby: PROSBY, towarem: { typ: "tekst", opis: "co z towarem, gdy już go mamy", wybor: ["na stan", "zwrot"], opcja: true }, opis: NOTATKA },
    stan: (p) => prosby(p.prosby),
    zapisz: (p) => (p.towarem ? actionSetProcurementCancelDisposition(p.prosby.map((orderId) => ({ orderId, disposition: p.towarem === "zwrot" ? "return" : "to_stock", note: p.opis }))) : actionAcknowledgeProcurementSalesCancel(p.prosby)),
  }),
} satisfies Record<string, Czynnosc>;

// --- tablica ------------------------------------------------------------------------------------------------------------------------
const tablica = {
  tablica_zapytaj_dostawce: czynnosc({
    dzial: "tablica", opis: "Wysyła do dostawcy zapytanie przypięte do pytania handlowca, z Gmaila osoby, która włączyła zapis. Odpowiedź wraca na tablicę.", mail: true,
    pola: {
      watek: { typ: "id", opis: "id pytania z odczytu tablica" }, dostawca: DOSTAWCA, do: { typ: "tekst", opis: "adres dostawcy z jego karty" }, dw: { typ: "tekst", opis: "kopia", opcja: true }, temat: { typ: "tekst", opis: "temat maila" }, tresc: { typ: "tekst", opis: "cała treść maila", max: 8000 },
      ponownie: { typ: "tak_nie", opis: "true: poprzednie zapytanie nadal czeka, pytamy jeszcze raz", opcja: true },
    },
    stan: (p) => pytanieNaTablicy(p.watek),
    zapisz: (p) => actionSendSupplierInquiry({ threadId: p.watek, supplierId: p.dostawca.id, to: p.do, cc: p.dw, subject: p.temat, body: p.tresc, resend: p.ponownie }),
  }),
  tablica_zakoncz: czynnosc({
    dzial: "tablica", opis: "Zamyka pytanie handlowca, które jest załatwione.",
    pola: { watek: { typ: "id", opis: "id pytania z odczytu tablica" } }, stan: (p) => pytanieNaTablicy(p.watek), zapisz: (p) => actionArchiveQuestion(p.watek),
  }),
  tablica_otworz: czynnosc({
    dzial: "tablica", opis: "Otwiera ponownie zamknięte pytanie.",
    pola: { watek: { typ: "id", opis: "id pytania z odczytu tablica" } }, stan: (p) => pytanieNaTablicy(p.watek), zapisz: (p) => actionReopenQuestion(p.watek),
  }),
  ogloszenie_dodaj: czynnosc({
    dzial: "tablica", opis: "Publikuje ogłoszenie zakupów dla wszystkich handlowców.",
    pola: { tytul: { typ: "tekst", opis: "tytuł", max: 120 }, tresc: { typ: "tekst", opis: "treść", max: 4000 }, wygasa: { typ: "data", opis: "do kiedy widoczne", opcja: true }, przypiete: { typ: "tak_nie", opis: "na górze tablicy", opcja: true } },
    stan: (p) => wiersze("SELECT id, title AS tytul, expires_at::text AS wygasa FROM department_board_threads WHERE kind = 'announcement' AND archived_at IS NULL AND lower(btrim(title)) = lower($1) ORDER BY id", [p.tytul]),
    zapisz: (p) => actionCreateAnnouncement(p.tytul, p.tresc, { pinned: p.przypiete ?? false, expires_at: p.wygasa ?? null }),
  }),
  ogloszenie_zakoncz: czynnosc({
    dzial: "tablica", opis: "Zdejmuje ogłoszenie z tablicy.",
    pola: { ogloszenie: { typ: "id", opis: "id ogłoszenia z odczytu tablica" } }, stan: (p) => watek(p.ogloszenie), zapisz: (p) => actionArchiveAnnouncement(p.ogloszenie),
  }),
} satisfies Record<string, Czynnosc>;

// --- potwierdzenia, Kreator i towary --------------------------------------------------------------------------------------------------
const kreator = {
  potwierdzenie_rozstrzygnij: czynnosc({
    dzial: "zamówienia", opis: "Oznacza porównanie potwierdzenia z ZD jako załatwione albo otwiera je ponownie.",
    pola: { potwierdzenie: { typ: "id", opis: "id z odczytu potwierdzenia" }, zalatwione: { typ: "tak_nie", opis: "false: otwórz ponownie" }, opis: NOTATKA },
    stan: (p) => musiByc("kontroli potwierdzenia", `SELECT supplier_name AS dostawca, zd_number AS zd, oc_number AS potwierdzenie, status AS wynik, resolved_at IS NOT NULL AS zalatwione, resolution_note AS opis FROM oc_checks WHERE id = $1`, [p.potwierdzenie]),
    zapisz: (p) => actionSetOcCheckResolved({ id: p.potwierdzenie, resolved: p.zalatwione, note: p.opis }),
  }),
  automat_przygotuj: czynnosc({
    dzial: "zamówienia", opis: "Każe Automatowi przygotować teraz propozycję zamówienia u dostawcy. ZD z tego nie powstaje.",
    pola: { dostawca: DOSTAWCA },
    stan: (p) => wiersze(`SELECT id, status AS stan, line_count AS pozycji, created_at AS utworzona FROM zd_auto_proposals WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 3`, [p.dostawca.id]),
    zapisz: (p) => actionCreateZdAutoProposalNow({ supplierId: p.dostawca.id }),
  }),
  automat_odrzuc: czynnosc({
    dzial: "zamówienia", opis: "Odrzuca propozycję Automatu z powodem.",
    pola: { propozycja: { typ: "id", opis: "id propozycji z odczytu automat" }, powod: { typ: "tekst", opis: "dlaczego", max: 500 } },
    stan: (p) => musiByc("propozycji Automatu", `SELECT s.name AS dostawca, a.status AS stan, a.line_count AS pozycji, a.decision_note AS powod FROM zd_auto_proposals a JOIN suppliers s ON s.id = a.supplier_id WHERE a.id = $1`, [p.propozycja]),
    zapisz: async (p) => actionRejectZdAutoProposal({ id: p.propozycja, supplierId: String((await jeden("SELECT supplier_id FROM zd_auto_proposals WHERE id = $1", [p.propozycja]))!.supplier_id), note: p.powod }),
  }),
  zd_wyslane: czynnosc({
    dzial: "zamówienia", opis: "Oznacza ZD z propozycji Automatu jako wysłane do dostawcy, gdy mail poszedł poza OnTime.",
    pola: { zdId: { typ: "liczba", opis: "dok_Id ZD w Subiekcie", calkowita: true, min: 1, max: 2_147_483_647 } },
    stan: (p) => musiByc("propozycji z tym ZD", `SELECT s.name AS dostawca, a.status AS stan, a.sent_at IS NOT NULL AS wyslane, a.sent_via AS jak FROM zd_auto_proposals a JOIN suppliers s ON s.id = a.supplier_id WHERE a.dok_id = $1`, [p.zdId]),
    zapisz: async (p) => actionMarkZdAutoProposalSentManually({ dokId: p.zdId, supplierId: String((await jeden("SELECT supplier_id FROM zd_auto_proposals WHERE dok_id = $1", [p.zdId]))!.supplier_id) }),
  }),
  towar_regula: czynnosc({
    dzial: "towary", opis: "Czy Kreator zamawia towar: zwykle, tylko na prośbę albo wcale.",
    pola: { towar: TOWAR, regula: { typ: "tekst", opis: "zasada", wybor: ["zwykły", "tylko na prośbę", "wykluczony"] }, opis: NOTATKA },
    stan: (p) => regulyTowaru(p.towar),
    zapisz: (p) => actionSetStockWatchRule({ ...produkt(p.towar), rule: p.regula === "wykluczony" ? "excluded" : p.regula === "zwykły" ? "standard" : "on_request", note: p.opis }),
  }),
  towar_minimum: czynnosc({
    dzial: "towary", opis: "Zapas minimalny, poniżej którego Kreator zamawia.",
    pola: { towar: TOWAR, sztuk: { typ: "liczba", opis: "ile sztuk; null usuwa zasadę", czysci: true, calkowita: true, min: 1 }, opis: NOTATKA },
    stan: (p) => regulyTowaru(p.towar),
    zapisz: (p) => (p.sztuk === null ? actionDeleteZdEstimateMinStock(p.towar.twId) : actionUpsertZdEstimateMinStock({ ...produkt(p.towar), minStockSzt: p.sztuk, note: p.opis })),
  }),
  towar_opakowanie: czynnosc({
    dzial: "towary", opis: "Ile sztuk ma opakowanie i jak zapisuje się je na ZD.",
    pola: {
      towar: TOWAR, sztuk: { typ: "liczba", opis: "sztuk w opakowaniu", calkowita: true, min: 1, max: 100_000 }, nazwa: { typ: "tekst", opis: "np. karton", opcja: true, max: 40 }, naZd: { typ: "tekst", opis: "jednostka na ZD", wybor: ["opakowania", "sztuki"] },
      wielokrotnosc: { typ: "liczba", opis: "zamawiamy wielokrotność tylu opakowań", opcja: true, calkowita: true, min: 1, max: 10_000 }, opis: NOTATKA,
    },
    stan: (p) => regulyTowaru(p.towar),
    zapisz: (p) => actionUpsertZdEstimatePackaging({ ...produkt(p.towar), unitsPerPackage: p.sztuk, packageLabel: p.nazwa, documentUnitMode: p.naZd === "opakowania" ? "packages" : "pieces_multiple", orderMultiple: p.wielokrotnosc ?? null, note: p.opis }),
  }),
  towar_para: czynnosc({
    dzial: "towary", opis: "Łączy kartę opakowania z kartą sztuki: zamawia się opakowanie.",
    pola: { opakowanie: { typ: "towar", opis: "symbol albo twId opakowania" }, sztuka: { typ: "towar", opis: "symbol albo twId sztuki" }, sztuk: { typ: "liczba", opis: "ile sztuk w opakowaniu", calkowita: true, min: 1, max: 100_000 }, opis: NOTATKA },
    stan: async (p) => [await regulyTowaru(p.opakowanie), await regulyTowaru(p.sztuka)],
    zapisz: (p) => actionUpsertZdProductPair({ packTwId: p.opakowanie.twId, pieceTwId: p.sztuka.twId, unitsPerPack: p.sztuk, packSymbol: p.opakowanie.symbol, packNazwa: p.opakowanie.nazwa, pieceSymbol: p.sztuka.symbol, pieceNazwa: p.sztuka.nazwa, note: p.opis }),
  }),
  towar_notatka: czynnosc({
    dzial: "towary", opis: "Notatka zakupów przy towarze, widoczna w Kreatorze.",
    pola: { towar: TOWAR, tresc: { typ: "tekst", opis: "cała nowa treść; null czyści", czysci: true, max: 500 } },
    stan: (p) => regulyTowaru(p.towar), zapisz: (p) => actionSaveZdProductNote({ twId: p.towar.twId, note: p.tresc ?? "", symbol: p.towar.symbol, name: p.towar.nazwa }),
  }),
  towar_dostawca: czynnosc({
    dzial: "towary", opis: "Wskazuje dostawcę towaru; czekające weryfikacje tego towaru dostają go od razu.",
    pola: { towar: TOWAR, dostawca: DOSTAWCA }, stan: (p) => regulyTowaru(p.towar), zapisz: (p) => actionAssignProductSupplier(p.towar.twId, p.dostawca.id),
  }),
} satisfies Record<string, Czynnosc>;

// --- cenniki --------------------------------------------------------------------------------------------------------------------------
const CENNIK = { typ: "id", opis: "id cennika z odczytu cenniki" } as const;
const cenniki = {
  cennik_wgraj: czynnosc({
    dzial: "cenniki", opis: "Wczytuje cennik dostawcy i porównuje go z cenami w Subiekcie. Cen jeszcze nie zmienia.",
    pola: { rodzaj: { typ: "tekst", opis: "rodzaj cennika", wybor: PRICE_LIST_PROFILES.map((x) => x.id) }, plik: { typ: "plik", opis: "plik Excel albo CSV od dostawcy" } },
    stan: (p) => wiersze("SELECT id, valid_from::text AS \"wazneOd\", upload_count AS wczytano, updated_at AS zmieniono FROM price_list_imports WHERE file_name = $1 ORDER BY created_at DESC LIMIT 3", [p.plik.name]),
    zapisz: (p) => { const f = new FormData(); f.set("file", p.plik); f.set("profile", p.rodzaj); return actionPreparePriceList(f); },
  }),
  cennik_zaznacz: czynnosc({
    dzial: "cenniki", opis: "Zaznacza albo odznacza pozycje cennika do zapisu.",
    pola: { cennik: CENNIK, symbole: { typ: "tekst", opis: "symbole towarów rozdzielone przecinkami", max: 8000 }, zapisac: { typ: "tak_nie", opis: "false: pomiń te pozycje" } },
    stan: (p) => cennik(p.cennik),
    zapisz: async (p) => {
      const s = [...new Set(p.symbole.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))];
      const r = await wiersze("SELECT id, lower(tw_symbol) AS symbol FROM price_list_items WHERE import_id = $1 AND lower(tw_symbol) = ANY($2::text[])", [p.cennik, s]);
      const brak = s.filter((x) => !r.some((y) => y.symbol === x));
      if (brak.length) throw new FirmaWriteError(404, `W cenniku nie ma: ${brak.slice(0, 10).join(", ")}.`);
      const w = await actionSetPriceItemsSelected(p.cennik, r.map((x) => Number(x.id)), p.zapisac);
      return w.ok && w.skipped.length ? { ...w, ostrzezenie: `Pominięto: ${w.skipped.slice(0, 10).map((x) => `${x.symbol} (${x.reason})`).join("; ")}` } : w;
    },
  }),
  cennik_zapisz: czynnosc({
    dzial: "cenniki", opis: "Zapisuje zaznaczone ceny w Subiekcie. OnTime robi kopię cen i sprawdza każdą po zapisie.",
    pola: { cennik: CENNIK, pozycji: { typ: "liczba", opis: "ile pozycji czeka na zapis, z odczytu cenniki", calkowita: true, min: 1 } },
    stan: (p) => cennik(p.cennik),
    zapisz: async (p) => {
      const czeka = Number(((await cennik(p.cennik)) as Row).czekaNaZapis);
      if (czeka !== p.pozycji) throw new FirmaWriteError(409, `Na zapis czeka ${czeka} pozycji, a nie ${p.pozycji}.`);
      // Partie jak na ekranie; po 4 minutach oddaje wynik, a resztę zapisuje następna zgoda.
      const zgodzone = new Set(await zaznaczone(p.cennik));
      for (const koniec = Date.now() + 240_000; ; ) {
        // Ktoś mógł w tym czasie zaznaczyć na ekranie inne ceny, a na nie nie było zgody.
        if ((await zaznaczone(p.cennik)).some((id) => !zgodzone.has(id))) return { ok: true, ostrzezenie: "W trakcie zapisu ktoś zmienił zaznaczenie, więc zapis się zatrzymał. Sprawdź wynik w cenniku." };
        const w = await actionApplyPriceListChunk(p.cennik);
        if (!w.ok || w.remaining === 0) return w;
        if (w.processed === 0 || Date.now() > koniec) return { ...w, ostrzezenie: `Zostało ${w.remaining} pozycji.` };
      }
    },
  }),
} satisfies Record<string, Czynnosc>;

// --- odprawy celne --------------------------------------------------------------------------------------------------------------------
const ODPRAWA = { typ: "id", opis: "id odprawy z odczytu odprawy" } as const;
const przesylka = (id: string) => musiByc<CustomsShipmentRow & Row>("odprawy", "SELECT forwarder, transport_ref, eta::text, arrived_at::text, free_storage_days, duties_amount, duties_paid_at::text, mrn, delivered_at::text FROM customs_clearances WHERE id = $1", [id]);
const odprawy = {
  odprawa_zaloz: czynnosc({
    dzial: "odprawy", opis: "Zakłada odprawę z faktury dostawcy spoza Unii.",
    pola: {
      dostawca: DOSTAWCA, faktura: { typ: "tekst", opis: "numer faktury", max: 120 }, dataFaktury: { typ: "data", opis: "data faktury", opcja: true }, waluta: { typ: "tekst", opis: "np. USD", max: 3 }, opis: { typ: "tekst", opis: "opis przesyłki dla agencji", opcja: true, max: 500 },
      pozycje: { typ: "tekst", opis: "pozycje faktury, każda w osobnym wierszu: kod; nazwa; ilość; cena; HS", max: 60_000 }, zdId: { typ: "liczba", opis: "dok_Id ZD w Subiekcie", opcja: true, calkowita: true, min: 1, max: 2_147_483_647 }, wartosc: { typ: "liczba", opis: "suma faktury", opcja: true, max: 100_000_000 }, kraj: { typ: "tekst", opis: "kraj pochodzenia", opcja: true, max: 60 },
    },
    stan: (p) => wiersze(`SELECT c.id, c.status AS stan, c.invoice_number AS faktura FROM customs_clearances c WHERE c.supplier_id = $1 AND lower(btrim(c.invoice_number)) = lower($2) ORDER BY c.id`, [p.dostawca.id, p.faktura]),
    zapisz: async (p) => {
      const w = await actionCreateCustomsClearance({ supplierId: p.dostawca.id, invoiceNumber: p.faktura, invoiceDate: p.dataFaktury ?? null, currency: p.waluta, shipmentDescription: p.opis ?? "", zdId: p.zdId ?? null, pastedLines: p.pozycje, invoiceTotal: p.wartosc ?? null, countryOfOrigin: p.kraj ?? null });
      return w.ok && w.warnings.length ? { ...w, ostrzezenie: w.warnings.join(" ") } : w;
    },
  }),
  odprawa_naglowek: czynnosc({
    dzial: "odprawy", opis: "Poprawia dane faktury i opis przesyłki.",
    pola: { odprawa: ODPRAWA, faktura: { typ: "tekst", opis: "numer faktury", opcja: true, max: 120 }, dataFaktury: { typ: "data", opis: "data faktury", opcja: true, czysci: true }, waluta: { typ: "tekst", opis: "np. USD", opcja: true, max: 3 }, opis: { typ: "tekst", opis: "opis przesyłki dla agencji", opcja: true, max: 500 } },
    stan: (p) => odprawa(p.odprawa),
    zapisz: async (p) => {
      const o = await odprawa(p.odprawa);
      return actionUpdateCustomsClearanceHeader(p.odprawa, { invoiceNumber: p.faktura ?? String(o.faktura ?? ""), invoiceDate: p.dataFaktury === undefined ? ((o.dataFaktury as string | null) ?? null) : p.dataFaktury, currency: p.waluta ?? String(o.waluta ?? "EUR"), shipmentDescription: p.opis ?? String(o.opis ?? "") });
    },
  }),
  odprawa_przesylka: czynnosc({
    dzial: "odprawy", opis: "Wpisuje przebieg przesyłki: spedytor, terminy, należności, MRN, doręczenie.",
    pola: {
      odprawa: ODPRAWA, spedytor: { typ: "tekst", opis: "kto wiezie", opcja: true, max: 120 }, numerTransportu: { typ: "tekst", opis: "AWB, CMR albo numer przesyłki", opcja: true, max: 120 }, eta: { typ: "data", opis: "kiedy ma dotrzeć", opcja: true, czysci: true }, dotarla: { typ: "data", opis: "dzień przyjęcia na terminal", opcja: true, czysci: true },
      dniBezSkladowego: { typ: "liczba", opis: "ile dni składowania jest darmowych", opcja: true, calkowita: true, max: 60 }, naleznosci: { typ: "liczba", opis: "cło i VAT w zł", opcja: true, czysci: true, max: 100_000_000 }, naleznosciZaplacone: { typ: "data", opis: "dzień zapłaty należności", opcja: true, czysci: true }, mrn: { typ: "tekst", opis: "numer zgłoszenia celnego", opcja: true, max: 40 }, dostarczono: { typ: "data", opis: "dzień doręczenia", opcja: true, czysci: true },
    },
    stan: (p) => odprawa(p.odprawa),
    zapisz: async (p) => {
      const s = shipmentFromRow(await przesylka(p.odprawa));
      const z = <T>(nowe: T | undefined, stare: T) => (nowe === undefined ? stare : nowe);
      return actionUpdateCustomsShipment(p.odprawa, {
        forwarder: z(p.spedytor, s.forwarder), transportRef: z(p.numerTransportu, s.transportRef), eta: z(p.eta, s.eta), arrivedAt: z(p.dotarla, s.arrivedAt), freeStorageDays: z(p.dniBezSkladowego, s.freeStorageDays), dutiesAmount: z(p.naleznosci, s.dutiesAmount),
        dutiesPaidAt: z(p.naleznosciZaplacone, s.dutiesPaidAt), mrn: z(p.mrn, s.mrn), deliveredAt: z(p.dostarczono, s.deliveredAt),
      });
    },
  }),
  odprawa_pozycja: czynnosc({
    dzial: "odprawy", opis: "Uzupełnia kartę celną pozycji: polski opis, materiał, kod CN, VAT.",
    pola: {
      pozycja: { typ: "id", opis: "id pozycji z odczytu odprawy (linie)" }, opis: { typ: "tekst", opis: "polski opis towaru", max: 500 }, material: { typ: "tekst", opis: "z czego jest", max: 300 }, cn: { typ: "tekst", opis: "kod CN, 8 cyfr", max: 12 }, vat: { typ: "liczba", opis: "0, 5, 8 albo 23", calkowita: true, max: 23 },
      wyrobMedyczny: { typ: "tak_nie", opis: "czy to wyrób medyczny" }, dokumentVat: { typ: "id", opis: "id dokumentu, z którego wynika stawka 8%", opcja: true }, zatwierdz: { typ: "tak_nie", opis: "true: karta gotowa do odpraw" },
    },
    stan: (p) => musiByc("pozycji odprawy", `SELECT l.supplier_article_code AS kod, l.supplier_name AS nazwa, k.description_pl AS opis, k.material, k.cn_code AS cn, k.vat_rate AS vat, k.is_medical_device AS "wyrobMedyczny", k.vat_basis_document_id AS "dokumentVat", k.status = 'confirmed' AS zatwierdzona FROM customs_clearance_lines l LEFT JOIN customs_product_cards k ON k.id = l.card_id WHERE l.id = $1`, [p.pozycja]),
    zapisz: async (p) => {
      const l = (await jeden("SELECT supplier_article_code FROM customs_clearance_lines WHERE id = $1", [p.pozycja]))!;
      return actionSaveCustomsLine({ lineId: p.pozycja, supplierArticleCode: String(l.supplier_article_code ?? ""), descriptionPl: p.opis, material: p.material, cnCode: p.cn, isMedicalDevice: p.wyrobMedyczny, vatRate: p.vat, vatBasisDocumentId: p.dokumentVat ?? null, confirm: p.zatwierdz });
    },
  }),
  odprawa_zatwierdz_pozycje: czynnosc({
    dzial: "odprawy", opis: "Zatwierdza wszystkie kompletne karty celne w odprawie.",
    pola: { odprawa: ODPRAWA }, stan: (p) => odprawa(p.odprawa), zapisz: (p) => actionConfirmAllCustomsLines(p.odprawa),
  }),
  odprawa_faktura: czynnosc({
    dzial: "odprawy", opis: "Dołącza plik faktury do odprawy.",
    pola: { odprawa: ODPRAWA, plik: { typ: "plik", opis: "PDF albo zdjęcie faktury" } },
    stan: (p) => odprawa(p.odprawa), zapisz: (p) => { const f = new FormData(); f.set("file", p.plik); return actionUploadCustomsInvoice(p.odprawa, f); },
  }),
  odprawa_wyslij: czynnosc({
    dzial: "odprawy", opis: "Wysyła odprawę do agencji z Gmaila osoby, która włączyła zapis: gotowa treść z OnTime, faktura i dokumenty w załączniku.", mail: true,
    pola: { odprawa: ODPRAWA, do: { typ: "tekst", opis: "adres agencji" }, dw: { typ: "tekst", opis: "kopia", opcja: true }, excel: { typ: "tak_nie", opis: "dołącz zestawienie w Excelu", opcja: true } },
    // Dokładnie ten mail, który pójdzie: treść i lista plików z tej samej drogi co wysyłka. `_wersje` łapie plik podmieniony pod tą samą nazwą.
    stan: async (p) => {
      const stan = await odprawa(p.odprawa);
      const db = createAdminClient();
      const view = await loadClearanceView(db, p.odprawa);
      if (!view) throw new FirmaWriteError(404, "W OnTime nie ma tej odprawy.");
      const pliki = await listCustomsMailAttachments(db, view, p.excel ?? true);
      return {
        ...stan, temat: view.dhlReply?.subject ?? customsEmailSubject(view), tresc: view.emailText, pliki: pliki.map((f) => f.filename),
        _wersje: await wiersze(
          `SELECT invoice_storage_path AS plik FROM customs_clearances WHERE id = $1
           UNION ALL SELECT storage_path FROM supplier_customs_documents WHERE id = ANY($2::uuid[]) ORDER BY 1`, [p.odprawa, view.attachments.map((a) => a.id)]),
      };
    },
    zapisz: (p) => actionSendCustomsClearanceEmail(p.odprawa, { to: p.do, cc: p.dw, includeExcel: p.excel ?? true }),
  }),
  odprawa_wyslana: czynnosc({
    dzial: "odprawy", opis: "Oznacza odprawę jako wysłaną, gdy mail poszedł poza OnTime.",
    pola: { odprawa: ODPRAWA }, stan: (p) => odprawa(p.odprawa), zapisz: (p) => actionMarkCustomsClearanceSent(p.odprawa),
  }),
  odprawa_dhl: czynnosc({
    dzial: "odprawy", opis: "Zakłada odprawę z prośby DHL albo chowa prośbę, która nas nie dotyczy.",
    pola: { przesylka: { typ: "id", opis: "id przesyłki z odczytu odprawy (przesylkiDhl)" }, dostawca: { ...DOSTAWCA, opcja: true }, schowaj: { typ: "tak_nie", opis: "true: nie dotyczy nas", opcja: true } },
    stan: (p) => musiByc("przesyłki DHL", `SELECT awb, stage AS etap, clearance_id AS "idOdprawy", dismissed_at IS NOT NULL AS schowana FROM customs_dhl_shipments WHERE id = $1`, [p.przesylka]),
    zapisz: async (p): Promise<unknown> => {
      if (p.schowaj !== undefined) return actionDismissDhlShipment(p.przesylka, p.schowaj);
      if (!p.dostawca) throw zle("Podaj dostawcę albo schowaj.");
      return actionCreateDhlClearance(p.przesylka, p.dostawca.id);
    },
  }),
  dokument_celny_dodaj: czynnosc({
    dzial: "odprawy", opis: "Dodaje dokument dostawcy do odpraw, np. deklarację zgodności, i artykuły, których dotyczy.",
    pola: { dostawca: DOSTAWCA, plik: { typ: "plik", opis: "PDF albo zdjęcie" }, opis: { typ: "tekst", opis: "co to za dokument", max: 300 }, kody: { typ: "tekst", opis: "kody artykułów dostawcy, każdy w osobnym wierszu", opcja: true, max: 40_000 } },
    stan: (p) => wiersze(`SELECT id, file_name AS plik, description AS opis FROM supplier_customs_documents WHERE supplier_id = $1 AND file_name = $2 ORDER BY created_at`, [p.dostawca.id, p.plik.name]),
    zapisz: async (p) => {
      const w = await actionUploadCustomsDocument(p.dostawca.id, p.plik, p.opis);
      if (!w.success || !p.kody) return w;
      const d = await jeden("SELECT id::text AS id FROM supplier_customs_documents WHERE supplier_id = $1 AND file_name = $2 ORDER BY created_at DESC LIMIT 1", [p.dostawca.id, p.plik.name]);
      const nie = odmowa(await actionSetCustomsDocumentArticles(String(d?.id), p.kody));
      return nie ? { ...w, ostrzezenie: `Plik jest dodany, ale bez kodów: ${nie}` } : w;
    },
  }),
} satisfies Record<string, Czynnosc>;

// --- raport ROL dla Ivoclar --------------------------------------------------------------------------------------------------------------
const ROL = { typ: "id", opis: "id zgłoszenia z odczytu ivoclar" } as const;
const zgloszenieRol = (id: string) =>
  musiByc(
    "listy ROL",
    `SELECT p.label AS program, b.period::text AS okres, b.period_end::text AS "okresDo", b.status AS stan, b.zd_nr AS zd, (SELECT max(sent_at) FROM rol_sends WHERE batch_id = b.id) AS wyslano,
            (SELECT json_agg(json_build_object('id', l.id, 'symbol', l.symbol, 'numerIvoclar', l.ivoclar_catalog_no, 'ilosc', coalesce(l.qty_override, l.qty_fs - l.qty_kfs), 'pominieta', l.excluded) ORDER BY l.id) FROM rol_batch_lines l WHERE l.batch_id = b.id) AS pozycje,
            (SELECT json_agg(json_build_object('fsId', f.fs_dok_id, 'fs', f.fs_nr, 'pominieta', f.excluded, 'powod', f.excluded_reason) ORDER BY f.fs_dok_id) FROM rol_batch_invoices f WHERE f.batch_id = b.id) AS faktury
       FROM rol_batches b JOIN rol_programs p ON p.id = b.program_id WHERE b.id = $1`,
    [id]
  );
const rol = {
  rol_policz: czynnosc({
    dzial: "ROL", opis: "Liczy zgłoszenia ROL za miesiąc z faktur sprzedaży w Subiekcie.",
    pola: { miesiac: { typ: "tekst", opis: "RRRR-MM", max: 7 } },
    stan: (p) => wiersze(`SELECT p.label AS program, b.status AS stan, b.fs_checked_count AS faktur, b.content_hash AS wersja FROM rol_batches b JOIN rol_programs p ON p.id = b.program_id WHERE b.period::text LIKE $1 || '%' ORDER BY p.label`, [p.miesiac]),
    zapisz: (p) => actionScanRolMonth(p.miesiac),
  }),
  rol_faktura: czynnosc({
    dzial: "ROL", opis: "Pomija fakturę w zgłoszeniu ROL, przywraca ją albo dołącza spóźnioną.",
    pola: { zgloszenie: ROL, fsId: { typ: "liczba", opis: "dok_Id faktury", calkowita: true, min: 1, max: 2_147_483_647 }, co: { typ: "tekst", opis: "co zrobić", wybor: ["pomiń", "przywróć", "dołącz"] }, powod: { ...NOTATKA, max: 200 } },
    stan: (p) => zgloszenieRol(p.zgloszenie), zapisz: (p) => actionRolSetInvoice({ batchId: p.zgloszenie, fsDokId: p.fsId, mode: p.co === "pomiń" ? "exclude" : p.co === "przywróć" ? "include" : "assign", reason: p.powod }),
  }),
  rol_pozycja: czynnosc({
    dzial: "ROL", opis: "Poprawia pozycję zgłoszenia ROL: ilość, numer katalogowy albo pominięcie.",
    pola: { zgloszenie: ROL, pozycja: { typ: "liczba", opis: "id pozycji z odczytu ivoclar", calkowita: true, min: 1, max: Number.MAX_SAFE_INTEGER }, ilosc: { typ: "liczba", opis: "ile sztuk", opcja: true, calkowita: true, max: 100_000 }, numerIvoclar: { typ: "tekst", opis: "numer katalogowy", opcja: true, max: 40 }, pomin: { typ: "tak_nie", opis: "true: pomiń tę pozycję", opcja: true } },
    stan: (p) => zgloszenieRol(p.zgloszenie), zapisz: (p) => actionRolSetLine({ batchId: p.zgloszenie, lineId: p.pozycja, excluded: p.pomin, qty: p.ilosc === undefined ? undefined : String(p.ilosc), catalogNo: p.numerIvoclar }),
  }),
  rol_zatwierdz: czynnosc({
    dzial: "ROL", opis: "Zatwierdza zgłoszenie ROL albo otwiera je ponownie do poprawek.",
    pola: { zgloszenie: ROL, otworz: { typ: "tak_nie", opis: "true: otwórz do poprawek", opcja: true } }, stan: (p) => zgloszenieRol(p.zgloszenie), zapisz: (p) => (p.otworz ? actionRolReopen(p.zgloszenie) : actionRolApprove(p.zgloszenie)),
  }),
  rol_zd: czynnosc({
    dzial: "ROL", opis: "Tworzy w Subiekcie ZD do zatwierdzonego zgłoszenia ROL.", pola: { zgloszenie: ROL }, stan: (p) => zgloszenieRol(p.zgloszenie), zapisz: (p) => actionRolEnsureZd(p.zgloszenie),
  }),
  rol_wyslij: czynnosc({
    dzial: "ROL", opis: "Wysyła zgłoszenie ROL do Ivoclar z Gmaila osoby, która włączyła zapis, z arkuszem i fakturami. Bez podanych pól bierze gotowy mail z OnTime; podgląd pokazuje go w całości.", mail: true,
    pola: { zgloszenie: ROL, do: { typ: "tekst", opis: "adres", opcja: true }, dw: { typ: "tekst", opis: "kopia", opcja: true }, temat: { typ: "tekst", opis: "temat", opcja: true }, tresc: { typ: "tekst", opis: "cała treść", opcja: true, max: 8000 } },
    stan: async (p) => ({ ...(await zgloszenieRol(p.zgloszenie)), mail: await mailRol(p) }),
    zapisz: async (p) => {
      const { brakPdf, do: to, dw: cc, temat: subject, tresc: body } = await mailRol(p);
      if (brakPdf.length) throw new FirmaWriteError(409, `Brakuje PDF faktur: ${brakPdf.slice(0, 5).join(", ")}.`);
      return actionRolSendMail(p.zgloszenie, { to, cc, subject, body });
    },
  }),
} satisfies Record<string, Czynnosc>;
async function mailRol(p: { zgloszenie: string; do?: string; dw?: string; temat?: string; tresc?: string }) {
  const w = await actionRolPrepareMail(p.zgloszenie);
  if (!w.ok) throw new FirmaWriteError(409, w.error);
  const { draft, files, missingPdf } = w.preview;
  return { do: p.do ?? draft.to, dw: p.dw ?? draft.cc, temat: p.temat ?? draft.subject, tresc: p.tresc ?? draft.body, pliki: files.map((f) => f.name), brakPdf: missingPdf.map(String) };
}

// --- zęby, Gądki, kurierzy, notatnik ------------------------------------------------------------------------------------------------
const pozostale = {
  zeby_plik: czynnosc({
    dzial: "zęby", opis: "Dołącza plik zamówienia zębów; jeden wystarcza na całą kolejkę dostawcy.",
    pola: { prosba: { typ: "id", opis: "id prośby z odczytu zeby (kolejka)" }, plik: { typ: "plik", opis: "Excel, PDF albo XML" } },
    stan: (p) => musiByc("prośby o zęby", "SELECT teeth_order_file_name AS plik, status FROM individual_orders WHERE id = $1 AND is_teeth", [p.prosba]), zapisz: (p) => actionUploadTeethOrderFile(p.prosba, p.plik),
  }),
  zeby_zamowione: czynnosc({
    dzial: "zęby", opis: "Oznacza prośby o zęby jako zamówione; wymaga kompletnej listy zębów i pliku zamówienia.", pola: { prosby: { typ: "lista_id", opis: "id próśb z odczytu zeby (kolejka)" } }, stan: (p) => prosby(p.prosby), zapisz: (p) => actionMarkTeethOrdered(p.prosby),
  }),
  zeby_termin: czynnosc({
    dzial: "zęby", opis: "Ustawia dzień dostawy zębów, który widzi handlowiec.", pola: { prosby: { typ: "lista_id", opis: "id próśb z odczytu zeby" }, data: { typ: "data", opis: "dzień dostawy; null wraca do terminu z harmonogramu", czysci: true } },
    stan: (p) => prosby(p.prosby), zapisz: (p) => (p.data === null ? actionClearTeethDeliveryDateOverride(p.prosby) : actionOverrideTeethDeliveryDate(p.prosby, p.data)),
  }),
  zeby_zamowienie: czynnosc({
    dzial: "zęby", opis: "Harmonogram zębów u dostawcy: zamówione dzisiaj albo przesunięte na inny dzień.",
    pola: { dostawca: DOSTAWCA, przesunNa: { typ: "data", opis: "nowy dzień; bez tego pola oznacza zamówienie jako złożone dzisiaj", opcja: true, czysci: true } },
    stan: (p) => zebyHarmonogram(p.dostawca.id), zapisz: (p) => (p.przesunNa === undefined ? actionMarkTeethScheduleOrdered(p.dostawca.id) : actionShiftTeethSchedule(p.dostawca.id, p.przesunNa)),
  }),
  zeby_brak: czynnosc({
    dzial: "zęby", opis: "Zapisuje brak zębów u producenta; handlowcy widzą go przy zamawianiu.",
    pola: {
      dostawca: DOSTAWCA, linia: { typ: "tekst", opis: "linia produktu", wybor: TEETH_PRODUCT_LINES.map((l) => l.id) }, kolor: { typ: "tekst", opis: "kolor", max: 40 }, fason: { typ: "tekst", opis: "fason", opcja: true, max: 40 }, rodzaj: { typ: "tekst", opis: "przody albo boki, jak w katalogu", opcja: true, max: 40 },
      dostepneOd: { typ: "data", opis: "od kiedy znów będą", opcja: true }, opis: NOTATKA,
    },
    stan: (p) => wiersze(`SELECT id, color AS kolor, mould AS fason, kind AS rodzaj, available_from::text AS "dostepneOd", note AS opis FROM teeth_supplier_shortages WHERE supplier_id = $1 AND product_line = $2 AND lower(color) = lower($3) AND active ORDER BY id`, [p.dostawca.id, p.linia, p.kolor]),
    zapisz: (p) => actionUpsertTeethShortage({ supplierId: p.dostawca.id, productLine: p.linia, color: p.kolor, mould: p.fason, kind: p.rodzaj, availableFrom: p.dostepneOd, dateUndetermined: !p.dostepneOd, note: p.opis }),
  }),
  zeby_brak_zakoncz: czynnosc({
    dzial: "zęby", opis: "Zdejmuje brak, gdy zęby są znów dostępne.", pola: { brak: { typ: "id", opis: "id z odczytu zeby (braki)" } },
    stan: (p) => musiByc("pozycji braków", "SELECT product_line AS linia, color AS kolor, mould AS fason, active AS aktywny FROM teeth_supplier_shortages WHERE id = $1", [p.brak]), zapisz: (p) => actionSetTeethShortageActive({ id: p.brak, active: false }),
  }),
  gadki_zk_dodaj: czynnosc({
    dzial: "Gądki", opis: "Podpina ZK do widoku magazynu w Gądkach.", pola: { zkId: { typ: "liczba", opis: "dok_Id ZK w Subiekcie", calkowita: true, min: 1, max: 2_147_483_647 }, etykieta: { typ: "tekst", opis: "krótka nazwa", opcja: true, max: 80 } },
    stan: (p) => wiersze(`SELECT id, zk_number AS zk, label AS etykieta FROM external_warehouse_zk_links WHERE subiekt_dok_id = $1`, [p.zkId]), zapisz: (p) => actionLinkGadkiZk({ subiektDokId: p.zkId, label: p.etykieta }),
  }),
  gadki_odswiez: czynnosc({
    dzial: "Gądki", opis: "Odczytuje z Subiekta aktualny stan ZK w Gądkach.", pola: { zk: { typ: "id", opis: "idZk z odczytu gadki; bez niego wszystkie", opcja: true } },
    stan: (p) => wiersze(`SELECT zk_number AS zk, last_synced_at AS odczyt, last_sync_error AS blad FROM external_warehouse_zk_links WHERE $1::uuid IS NULL OR id = $1::uuid ORDER BY zk_number`, [p.zk ?? null]), zapisz: async (p) => {
      const { results } = await actionRefreshGadkiZk(p.zk ? { linkId: p.zk } : undefined);
      const nie = results.filter((r) => !["synced", "unchanged", "debounced"].includes(r.status));
      if (nie.length && nie.length === results.length) throw new FirmaWriteError(409, "Subiekt nie oddał teraz stanu ZK. Spróbuj później.");
      return { ok: true, ...(nie.length ? { ostrzezenie: `Nie odczytano: ${nie.map((r) => r.zkNumber).join(", ")}.` } : {}) };
    },
  }),
  gadki_pozycja: czynnosc({
    dzial: "Gądki", opis: "Wpisuje paletę albo uwagę przy towarze w Gądkach.",
    pola: { zk: { typ: "id", opis: "idZk z odczytu gadki" }, pozycja: { typ: "tekst", opis: "klucz z odczytu gadki", max: 120 }, paleta: { typ: "tekst", opis: "oznaczenie palety", opcja: true, czysci: true, max: 60 }, uwaga: { typ: "tekst", opis: "uwaga", opcja: true, czysci: true, max: 500 } },
    stan: (p) => jeden("SELECT pallet_label AS paleta, note AS uwaga FROM external_warehouse_line_meta WHERE zk_link_id = $1 AND line_key = $2", [p.zk, p.pozycja]),
    zapisz: async (p) => {
      if (p.paleta === undefined && p.uwaga === undefined) throw zle("Podaj paleta albo uwaga.");
      const w = p.paleta === undefined ? null : await actionSetGadkiLinePallet({ linkId: p.zk, lineKey: p.pozycja, palletLabel: p.paleta });
      return odmowa(w) || p.uwaga === undefined ? w : actionSetGadkiLineNote({ linkId: p.zk, lineKey: p.pozycja, note: p.uwaga });
    },
  }),
  gadki_notatka: czynnosc({
    dzial: "Gądki", opis: "Dodaje notatkę o magazynie w Gądkach.", pola: { tresc: { typ: "tekst", opis: "treść", max: 2000 }, zk: { typ: "id", opis: "idZk z odczytu gadki", opcja: true } },
    stan: (p) => wiersze("SELECT id FROM external_warehouse_notes WHERE btrim(body) = $1 ORDER BY id", [p.tresc]), zapisz: (p) => actionAddGadkiSiteNote({ body: p.tresc, zkLinkId: p.zk }),
  }),
  kurier_telefon: czynnosc({
    dzial: "kurierzy", opis: "Dodaje telefon kuriera albo zmienia istniejący.",
    pola: { przewoznik: { typ: "tekst", opis: "nazwa przewoźnika z odczytu przyjecia (kurierzy)", max: 80 }, opis: { typ: "tekst", opis: "czyj to numer", max: 80 }, telefon: { typ: "tekst", opis: "numer", max: 40 }, zamiast: { typ: "id", opis: "id numeru, który zmieniasz", opcja: true } },
    stan: (p) => wiersze("SELECT p.id, p.label AS opis, p.phone AS telefon FROM warehouse_carriers c JOIN warehouse_carrier_phones p ON p.carrier_slug = c.slug WHERE lower(c.label) = lower($1) ORDER BY p.sort_order, p.id", [p.przewoznik]),
    zapisz: async (p) => {
      if (p.zamiast) return actionUpdateCarrierPhone({ id: p.zamiast, label: p.opis, phone: p.telefon });
      const c = await musiByc("firmy kurierskiej", "SELECT slug FROM warehouse_carriers WHERE lower(label) = lower($1)", [p.przewoznik]);
      return actionCreateCarrierPhone({ carrierSlug: String(c.slug), label: p.opis, phone: p.telefon });
    },
  }),
  notatka_dodaj: czynnosc({
    dzial: "notatnik", opis: "Dodaje notatkę działu zakupów, widoczną dla całego działu.", pola: { tytul: { typ: "tekst", opis: "tytuł", opcja: true, max: 120 }, tresc: { typ: "tekst", opis: "treść", max: 4000 }, przypomnij: { typ: "data", opis: "kiedy wrócić do sprawy", opcja: true } },
    stan: (p) => wiersze("SELECT id FROM operations_notes WHERE archived_at IS NULL AND btrim(body) = $1 ORDER BY id", [p.tresc]), zapisz: (p) => actionCreateOperationsNote("zakupy", "public", p.tresc, { title: p.tytul, follow_up_at: p.przypomnij }),
  }),
  notatka_zakoncz: czynnosc({
    dzial: "notatnik", opis: "Odkłada notatkę działu do archiwum.", pola: { notatka: { typ: "id", opis: "id notatki z odczytu slowniki" } },
    stan: (p) => musiByc("notatki", "SELECT title AS tytul, body AS tresc, archived_at IS NOT NULL AS wArchiwum FROM operations_notes WHERE id = $1 AND visibility = 'public'", [p.notatka]), zapisz: (p) => actionArchiveOperationsNote(p.notatka),
  }),
} satisfies Record<string, Czynnosc>;

export const FIRMA_CZYNNOSCI: Record<string, Czynnosc> = { ...dostawcy, ...terminy, ...prosbyHandlowcow, ...tablica, ...kreator, ...cenniki, ...odprawy, ...rol, ...pozostale };
