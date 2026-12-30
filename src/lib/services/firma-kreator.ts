/**
 * Kreator ZD dla firmy AI. Odczyt `kreator` liczy jednego dostawcę tym samym silnikiem co ekran i niczego nie zapisuje.
 * `zd_sprawdz` też nie zapisuje. `zd_utworz` i `zd_oznacz` idą dopiero po zgodzie właściciela w biurze firmy AI:
 * ZD powstaje drogą Kreatora, a potem prośby i plan dostawcy są oznaczane jak z ekranu.
 */
import { fetchProcurementFlagDefinitions, fetchSuppliersOnVacationNow, fetchSuppliersPlannedVacation, fetchSuppliersWithSchedules } from "@/lib/data/queries";
import { fetchTeethProductTwIdSet } from "@/lib/data/teeth-products";
import { fetchLatestZdAutoProposal } from "@/lib/data/zd-auto-proposals";
import { fetchZdEstimateExclusions } from "@/lib/data/zd-estimate-exclusions";
import { fetchZdEstimateOnRequests } from "@/lib/data/zd-estimate-on-request";
import { fetchZdEstimatePackaging } from "@/lib/data/zd-estimate-packaging";
import { groupZdEstimateScopesBySupplier, listZdEstimateSupplierScopes } from "@/lib/data/zd-estimate-supplier-scopes";
import { fetchZdProductBoms, type ZdProductBomRow } from "@/lib/data/zd-product-boms";
import { fetchZdProductPairs } from "@/lib/data/zd-product-pairs";
import { listSuppliersWithZdLinkedToday } from "@/lib/data/zd-today-suppliers";
import { query } from "@/lib/db/pool";
import { checkFirmaZdLines, setRule, wrongCardReason, zdDocumentUnit, type FirmaZdLineInput } from "@/lib/orders/firma-zd-lines";
import { buildZdCreateInputFromAutoProposal } from "@/lib/orders/zd-auto-proposal-create";
import { bomRowsToRefs } from "@/lib/orders/zd-estimate-bom";
import { ZD_CREATE_MAX_LINES, ZD_CREATE_MAX_QTY } from "@/lib/orders/zd-estimate-create-zd";
import { previewZdServiceNotes, requestIdsWithoutCard } from "@/lib/orders/zd-estimate-individual";
import { explainZdOrderQty } from "@/lib/orders/zd-estimate-explain";
import { isZdNameAutoExcluded } from "@/lib/orders/zd-estimate-name-exclude";
import { buildZdPackagingLookup, computeZdPackOrderQty } from "@/lib/orders/zd-estimate-packaging";
import { zdDocumentUnitsToPieces } from "@/lib/orders/zd-estimate-units";
import { fetchZdEstimatePendingIndividualOrders } from "@/lib/orders/zd-order-engine";
import { isPlnCurrency } from "@/lib/orders/zd-proposal-minimum-notice";
import { zdLineAtReorderPoint, zdLineCanWait, zdReorderPointDays } from "@/lib/orders/zd-reorder-point";
import { isZdPlanDueForMark } from "@/lib/orders/zd-schedule-mark";
import { requestKey, oncePerRequest } from "@/lib/once-per-request";
import { gadkiLines } from "@/lib/services/firma-data-views";
import { daneTowarow, kroki, numerObliczenia, numerOdczytu, partia, pozycjaSilnika, prosbaDoPlanu, prosbaWstrzymana, rezerwacjeTowarow, sprzedazDokumentow, teSameProsby, type PelnaPozycja, type PelnyArkusz } from "@/lib/services/firma-kreator-pelny";
import { cut, has, withoutCredentials, type FirmaParams } from "@/lib/services/firma-params";
import { loadOpenRequestDecisions, mapRequest, openRequests, requestAwaitsDecision, type ProductSupply } from "@/lib/services/firma-requests";
import { FirmaWriteError, type FirmaWriter } from "@/lib/services/firma-write-types";
import { createZdFromEstimate, getZdScheduleMarkContext, markZdIndividualsGlowne, markZdSupplierOrdered } from "@/lib/services/zd-create";
import { unitPricePerPiece } from "@/lib/stock-watch/analysis";
import { resolveStockWatchLineFigures } from "@/lib/stock-watch/bom-stock";
import { listStockWatchItems } from "@/lib/stock-watch/data";
import { listaZdZWyliczenia, loadSupplierOrderContext, runSupplierZdOrder } from "@/lib/stock-watch/worker";
import { classifySubiektException, feedbackFromException } from "@/lib/subiekt/feedback";
import { searchSubiektOrdersZd } from "@/lib/subiekt/api";
import { warsawNowParts } from "@/lib/time/warsaw";

type Input = Record<string, unknown>;
type SupplierRow = Awaited<ReturnType<typeof fetchSuppliersWithSchedules>>[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MARK_RE = /^\[AI-\d{1,18}\]$/;
const round = (v: number, digits = 0) => Math.round(v * 10 ** digits) / 10 ** digits;

// --- odczyt: arkusz zamówienia -------------------------------------------------------------------------------------------
type Sheet = {
  supplierId: string;
  policzono: string;
  /** Ile dzisiejszych ZD do tego dostawcy było przed liczeniem. */
  zdDzis: number;
  /** twId → ilość na ZD z Kreatora. */
  proposed: Map<number, number>;
  supply: Map<number, ProductSupply>;
  view: { ostrzezenia: string[]; dostawca: object; suma: object; pozycje: SheetLine[] };
  /** Towary zakresu, których Kreator teraz nie zamawia, z powodem. */
  inne: Array<{ symbol: string; nazwa: string; twId: number; dlaczegoNie: string; dostepne: number; wDrodzeSztuk: number; sprzedazDziennie: number }>;
  /** Składniki pełnego odczytu; dokumenty sprzedaży i historia dochodzą dopiero, gdy ktoś o niego zapyta. */
  zrodlo: { ctx: SupplierContext; calc: SupplierCalc; figuresOf: Map<number, ReturnType<typeof resolveStockWatchLineFigures>>; extras: ReturnType<typeof buildZdCreateInputFromAutoProposal>["extras"]; gadki: Map<string, number>; requests: OpenRequests; decisions: Awaited<ReturnType<typeof loadOpenRequestDecisions>> };
};
type SupplierContext = Extract<Awaited<ReturnType<typeof loadSupplierOrderContext>>, { status: "ok" }>;
type SupplierCalc = Extract<Awaited<ReturnType<typeof runSupplierZdOrder>>, { ok: true }>;
type OpenRequests = Awaited<ReturnType<typeof openRequests>>;
type SheetLine = { symbol: string; nazwa: string; twId: number; ilosc: number; jednostka: string; sztuk: number; ostrzezenia: string[] } & Record<string, unknown>;

/** Karta dostawcy do zamówienia: rytm, termin, minimum i to, czy zamówienie dziś byłoby główne. */
async function supplierTerms(s: SupplierRow, today: string) {
  const [now, planned] = await Promise.all([fetchSuppliersOnVacationNow(today), fetchSuppliersPlannedVacation(today)]);
  const next = s.schedule?.computed_next_date?.slice(0, 10) ?? null;
  return {
    nazwa: s.name,
    zapasNa: s.stock_raw,
    coIle: s.interval_raw ?? (s.interval_weeks != null ? `${s.interval_weeks} tyg.` : null),
    naZgloszenie: s.order_on_demand,
    nastepneZamowienie: next,
    zamowienieDzis: next && isZdPlanDueForMark(next, today) ? "główne" : "uzupełniające",
    minimum: s.min_order_value ?? null,
    minimumWaluta: s.min_order_value ? (s.min_order_currency ?? "PLN") : null,
    progDarmowejDostawyNettoPln: s.free_shipping_threshold ?? null,
    urlopTeraz: now[s.id] ?? null,
    planowanyUrlop: planned[s.id] ?? null,
    notatki: withoutCredentials(s.notes),
  };
}

/** Czego brakuje do minimum i darmowej dostawy; null = nie da się policzyć (brak ceny albo obca waluta). */
export function missingTo(value: number, unpriced: number, terms: { minimum: number | null; minimumWaluta: string | null; progDarmowejDostawyNettoPln: number | null }) {
  const gap = (limit: number | null) => (limit && limit > 0 && unpriced === 0 ? round(Math.max(0, limit - value), 2) : null);
  return { doMinimum: isPlnCurrency(terms.minimumWaluta) ? gap(terms.minimum) : null, doDarmowejDostawy: gap(terms.progDarmowejDostawyNettoPln) };
}

/** Na ile dni starczy zapasu, gdy zamówienie przyjedzie; null = towar się nie sprzedaje albo nie ma danych. */
const coverDays = (s: ProductSupply | null, ordered: number) => (s && s.velocityDaily > 0 ? Math.floor(Math.max(0, s.available + s.incoming + ordered) / s.velocityDaily) : null);

async function computeSheet(supplierId: string): Promise<Sheet> {
  const ctx = await loadSupplierOrderContext(supplierId);
  if (ctx.status !== "ok") throw new Error(ctx.status === "no_scope" ? "Dostawca nie ma grupy ani cechy w Kreatorze." : "OnTime nie ma połączenia z Subiektem.");
  // Przed liczeniem: ZD albo prośba z czasu liczenia ma unieważnić ten arkusz, a nie wyglądać na policzone.
  const zdDzis = (await listSuppliersWithZdLinkedToday(ctx.todayKey)).find((s) => s.id === supplierId)?.zd ?? 0;
  const przed = await openRequests();
  const calc = await runSupplierZdOrder({ ...ctx, salesProfileRefresh: "readonly" });
  if (!calc.ok) throw new Error(calc.message);
  const { engine, list } = calc;
  const [open, gadki, terms] = await Promise.all([openRequests(), gadkiLines(), supplierTerms(ctx.supplier, ctx.todayKey)]);
  const cardPackaging = new Map(engine.packaging.map((p) => [p.subiektTwId, p]));
  const supply = new Map<number, ProductSupply>();
  const figuresOf = new Map(
    engine.result.pozycje.map((line) => {
      const f = resolveStockWatchLineFigures(line, null, cardPackaging.get(line.tw_Id) ?? null);
      supply.set(line.tw_Id, { available: f.availableQty, incoming: f.openZdQty, velocityDaily: f.velocityDaily });
      return [line.tw_Id, f] as const;
    })
  );
  const decisions = await loadOpenRequestDecisions(open, supply);
  const extras = buildZdCreateInputFromAutoProposal({
    lines: list.lines.map((l) => ({ twId: l.line.tw_Id, symbol: l.line.tw_Symbol, nazwa: l.line.tw_Nazwa, zdUnits: l.zdUnits, plu: l.line.tw_PLU ?? null }) as never),
    scope: ctx.scope,
    pendingOrders: engine.pendingIndividuals ?? [],
    serviceOrderIds: list.serviceOrderIds,
    pairs: engine.productPairs,
    boms: engine.bomRefs,
    teethTwIds: engine.teethTwIds,
  }).extras;
  const gadkiBySymbol = new Map<string, number>();
  for (const g of gadki) {
    if (g.wydane || !g.symbol) continue;
    const key = g.symbol.trim().toLocaleLowerCase("pl");
    gadkiBySymbol.set(key, (gadkiBySymbol.get(key) ?? 0) + (Number(g.ilosc) || 0));
  }

  let value = 0;
  let unpriced = 0;
  const pozycje: SheetLine[] = list.lines
    .filter((l) => l.zdUnits > 0)
    .map((l) => {
      const { line, qty } = l;
      const tw = line.tw_Id;
      const f = figuresOf.get(tw)!;
      const pack = engine.packagingLookup.get(tw);
      const unit = zdDocumentUnit(pack);
      const price = unitPricePerPiece(ctx.prices.get(tw)?.priceNet ?? null, pack ?? null);
      if (price == null) unpriced += 1;
      else value += price * l.piecesArriving;
      const ostrzezenia: string[] = [];
      const wGadkach = gadkiBySymbol.get(line.tw_Symbol.trim().toLocaleLowerCase("pl")) ?? 0;
      let iloscPoGadkach: number | null = null;
      if (wGadkach > 0) {
        iloscPoGadkach = computeZdPackOrderQty(Math.max(0, l.piecesNeeded - wGadkach), pack?.unitsPerPackage ?? 1, pack?.packageLabel ?? "op.", pack?.documentUnitMode ?? "packages", pack?.orderMultiple ?? null).zdUnits;
        ostrzezenia.push(`w Gądkach leży nasze ${wGadkach} szt., Kreator widzi je jako rezerwację; po ich odjęciu wystarczy ${iloscPoGadkach} ${unit.jednostka}`);
      }
      if (line.staleOpenZd?.docs.length) ostrzezenia.push(`zaległe ZD nie liczą się jako towar w drodze: ${line.staleOpenZd.docs.map((d) => `${d.dokNr ?? d.dokId} (termin ${d.termin ?? "brak"})`).join(", ")}`);
      const last = engine.historyByTwId?.get(tw);
      if (last && last.lastOrderedQty > 0 && (l.zdUnits >= 3 * last.lastOrderedQty || 3 * l.zdUnits <= last.lastOrderedQty)) ostrzezenia.push(`ostatnio na ZD było ${last.lastOrderedQty} ${unit.jednostka} (${last.linkedAt.slice(0, 10)}), teraz ${l.zdUnits}`);
      if (line.salesTrackQtyReview) ostrzezenia.push("Kreator oznacza tę ilość do weryfikacji");
      if (line.salesProfile?.kind === "spike") ostrzezenia.push("sprzedaż skoczyła wobec typowego miesiąca: sprawdź, czy to nie jednorazowe zamówienie");
      if (line.salesProfile?.kind === "rare") ostrzezenia.push("towar sprzedaje się rzadko");
      const requests = extras.byTwId.get(tw)?.requests ?? [];
      const prosby = requests.map((r) => ({ id: r.orderId, handlowiec: r.salesPersonName, sztuk: r.qty, klient: r.salesClientName ?? null, wynik: decisions.get(r.orderId)?.wynik ?? null }));
      const held = prosby.filter((p) => p.wynik === "czekaj" || p.wynik === "wyjaśnij" || p.wynik === "nie zamawiaj");
      if (held.length) ostrzezenia.push(`w ilości są prośby, których teraz nie zamawiamy: ${held.map((h) => `${h.sztuk} szt. dla ${h.handlowiec} (${h.wynik})`).join(", ")}`);
      const pair = line.pair?.role === "pack" && !line.pair.partnerMissing;
      return {
        symbol: line.tw_Symbol,
        nazwa: String(line.tw_Nazwa ?? "").trim(),
        twId: tw,
        ilosc: l.zdUnits,
        jednostka: unit.jednostka,
        sztuk: l.piecesArriving,
        zapis: `${l.zdUnits} ${unit.jednostka}${unit.sztuk > 1 ? ` po ${unit.sztuk} szt.` : ""} = ${l.piecesArriving} szt.`,
        wielokrotnosc: unit.wielokrotnosc > 1 ? unit.wielokrotnosc : null,
        potrzebaSztuk: l.piecesNeeded,
        starczyNaDni: coverDays({ available: f.availableQty, incoming: f.openZdQty, velocityDaily: f.velocityDaily }, l.piecesArriving),
        stan: line.tw_Stan,
        zarezerwowane: line.tw_StanRez,
        dostepne: f.availableQty,
        wDrodzeSztuk: f.openZdQty,
        celSztuk: round(line.celZapasuTracked, 1),
        sprzedazDziennie: round(f.velocityDaily, 2),
        minimumStanu: engine.minStockByTwId.get(tw) ?? null,
        tylkoNaProsbe: list.extraOnlyTwIds.has(tw),
        zProsbSztuk: l.individualExtraPieces,
        prosby,
        kartaTowaru: pair ? "opakowanie z pary: popyt i stan sztuk są już wliczone" : line.bom?.role === "purchased_kit" ? setRule(line.bom.purchaseTarget) : line.bom?.role === "component" ? "składnik zestawu: popyt zestawu jest wliczony" : null,
        cenaZaSztukeNettoPln: price,
        wartoscNettoPln: price == null ? null : round(price * l.piecesArriving, 2),
        ...(iloscPoGadkach != null ? { wGadkachSztuk: wGadkach, iloscPoGadkach } : {}),
        dlaczegoTyle: explainZdOrderQty({
          line,
          qty,
          openZdPieces: zdDocumentUnitsToPieces(Math.max(0, Number(line.otwarteZd) || 0), pack?.unitsPerPackage, pack?.documentUnitMode ?? "packages"),
          extraPieces: l.individualExtraPieces,
          extraOnly: list.extraOnlyTwIds.has(tw),
          extrasPolicy: engine.extrasPolicy,
          minStockSzt: engine.minStockByTwId.get(tw) ?? null,
        }).map((s) => (s.kind === "note" ? s.label : `${s.label}: ${s.kind === "minus" ? "−" : ""}${round(s.value, 1)} ${s.unit}`.trim())),
        ostrzezenia,
      };
    });

  const ordered = new Set(pozycje.map((p) => p.twId));
  const sets = bomSets(engine.productBoms);
  const ostrzezenia: string[] = [];
  if (engine.fetch.truncated) ostrzezenia.push("NIEPEŁNE: Subiekt nie oddał całej listy towarów, części pozycji brakuje");
  if (list.explodeBomIncomplete) ostrzezenia.push("NIEPEŁNE: zestaw bez kompletu danych, więc Kreator nie podaje żadnej ilości");
  if (engine.pendingIndividualsError || engine.pendingIndividualsTruncated) ostrzezenia.push("NIEPEŁNE: nie wszystkie prośby handlowców są w ilościach");
  if (engine.historyFetchFailed) ostrzezenia.push("nie udało się porównać z ostatnimi ZD");
  if (engine.incompleteProsbyCount) ostrzezenia.push(`próśb do uzupełnienia, których Kreator nie liczy: ${engine.incompleteProsbyCount}`);
  if (engine.assignedElsewhere.length) ostrzezenia.push(`towary ze wspólnej grupy przypisane innemu dostawcy: ${engine.assignedElsewhere.length}`);
  return {
    supplierId,
    policzono: new Date().toISOString(),
    zdDzis,
    proposed: new Map(pozycje.map((p) => [p.twId, p.ilosc])),
    supply,
    view: {
      ostrzezenia,
      dostawca: {
        ...terms,
        kontrahentId: ctx.supplier.subiekt_kh_id ?? null,
        dniCelu: engine.dniZapasuUsed,
        strategia: engine.orderPolicy.strategy,
        czasDostawyDni: ctx.horizon?.leadDays ?? null,
        czasDostawyZHistorii: ctx.horizon ? ctx.horizon.leadSource !== "default" : false,
        sprzedazOd: calc.window.dataOd,
        sprzedazDo: calc.window.dataDo,
      },
      suma: { pozycji: pozycje.length, wartoscNettoPln: round(value, 2), bezCeny: unpriced, ...missingTo(value, unpriced, terms) },
      pozycje,
    },
    inne: engine.result.pozycje
      .filter((l) => !ordered.has(l.tw_Id))
      .map((l) => {
        const f = figuresOf.get(l.tw_Id)!;
        const pairPiece = l.pair?.role === "piece" && !l.pair.partnerMissing;
        const dlaczegoNie =
          wrongCardReason(l.tw_Id, { pairs: engine.productPairs, sets }) ??
          (list.explodeBomIncomplete ? "nie policzono: zestaw bez kompletu danych" : engine.hardExcludedTwIds.has(l.tw_Id) ? "wykluczony z zamówień" : engine.onRequestTwIds.has(l.tw_Id) ? "zamawiamy tylko na prośbę, a prośby nie ma" : "zapasu starczy");
        return { symbol: l.tw_Symbol, nazwa: String(l.tw_Nazwa ?? "").trim(), twId: l.tw_Id, dlaczegoNie, dostepne: pairPiece ? 0 : f.availableQty, wDrodzeSztuk: pairPiece ? 0 : f.openZdQty, sprzedazDziennie: round(f.velocityDaily, 2) };
      }),
    zrodlo: { ctx, calc, figuresOf, extras, gadki: gadkiBySymbol, requests: przed.filter((o) => o.supplier_id === supplierId), decisions },
  };
}

/** Pełny arkusz z tego samego wyliczenia co lista: każdy towar zakresu, także spoza „Do ZD”, z rachunkiem, dokumentami i historią. */
async function pelnyArkusz(sheet: Sheet): Promise<PelnyArkusz> {
  const { ctx, calc, figuresOf, extras, gadki, requests, decisions } = sheet.zrodlo;
  const { engine, list } = calc;
  const listed = new Map(list.lines.map((l) => [l.line.tw_Id, l]));
  const shown = new Map(sheet.view.pozycje.map((p) => [p.twId, p]));
  const skipped = new Map(sheet.inne.map((x) => [x.twId, x]));
  const lines = [...engine.result.pozycje].sort((a, b) => a.tw_Id - b.tw_Id);
  const ids = lines.map((l) => l.tw_Id);
  const cards = new Map(engine.packaging.map((p) => [p.subiektTwId, p]));
  const toOrder = lines.filter((l) => (listed.get(l.tw_Id)?.zdUnits ?? 0) > 0).map((l) => l.tw_Id);
  const more = await daneTowarow(ids, ctx.todayKey);
  const sales = await sprzedazDokumentow(toOrder, { dataOd: calc.window.dataOd, dataDo: calc.window.dataDo });
  const held = lines.filter((l) => Number(l.tw_StanRez) > 0).map((l) => l.tw_Id);
  const reserved = await rezerwacjeTowarow(held);
  const h = ctx.horizon;
  const reorderDays = h ? zdReorderPointDays(h.nextOrderDays, h.automatLeadDays) : null;
  // Ilość bez próśb, których teraz nie kupujemy: ta sama lista policzona od nowa. Odjęcie ich od zaokrąglonej ilości dałoby zły wynik.
  // Prośba pokryta z półki zostaje: jej sztuki wyjdą z magazynu, więc zapas i tak trzeba uzupełnić.
  const wstrzymana = (id: string) => prosbaWstrzymana(decisions.get(id));
  const bezWstrzymanych = (engine.pendingIndividuals ?? []).some((o) => wstrzymana(o.id))
    ? new Map(listaZdZWyliczenia(engine, (engine.pendingIndividuals ?? []).filter((o) => !wstrzymana(o.id))).lines.map((l) => [l.line.tw_Id, l]))
    : null;
  const pozycje: PelnaPozycja[] = lines.map((line) => {
    const tw = line.tw_Id;
    const f = figuresOf.get(tw)!;
    const l = listed.get(tw) ?? null;
    const card = cards.get(tw) ?? null;
    const pack = engine.packagingLookup.get(tw);
    const unit = zdDocumentUnit(pack);
    const piecesOf = (units: number, inPieces: boolean) => (inPieces ? units : zdDocumentUnitsToPieces(units, card?.unitsPerPackage, card?.documentUnitMode ?? "packages"));
    const zakupy = more.zakupy.get(tw) ?? [];
    const open = (more.otwarteZd.get(tw) ?? []).map((z) => {
      const own = zakupy.find((x) => x.dokId === Number(z.dokId));
      return { zd: z.zd, data: z.data, termin: z.termin, zamowionoSztuk: own ? round(piecesOf(Number(z.naZd), own.qtyInPieces === true), 3) : null, faktury: own ? (own.fzCount ?? 0) : null, zalegle: Boolean(line.staleOpenZd?.docs.some((d) => d.dokId === Number(z.dokId))) };
    });
    const extra = extras.byTwId.get(tw);
    const min = engine.minStockByTwId.get(tw) ?? null;
    const price = unitPricePerPiece(ctx.prices.get(tw)?.priceNet ?? null, pack ?? null);
    const inGadki = gadki.get(line.tw_Symbol.trim().toLocaleLowerCase("pl")) ?? 0;
    const facts = { positionPieces: f.availableQty + f.openZdQty, ratePerDay: f.velocityDaily, minStockPieces: min ?? 0, prosbaPieces: l?.individualExtraPieces ?? 0 };
    return {
      twId: tw, symbol: line.tw_Symbol, nazwa: String(line.tw_Nazwa ?? "").trim(), kodMikran: line.tw_PLU ?? null, grupa: line.grt_Nazwa || null,
      naLiscie: (l?.zdUnits ?? 0) > 0, dlaczegoNie: skipped.get(tw)?.dlaczegoNie ?? null,
      ...pozycjaSilnika(line),
      przyjetaDziennie: round(f.velocityDaily, 4), celSztuk: round(f.targetQty, 2), dniCelu: engine.dniZapasuUsed,
      sprzedazDokumenty: sales.get(tw) ?? null,
      zapas: {
        stan: line.tw_Stan, zarezerwowane: line.tw_StanRez, dostepne: f.availableQty, wDrodzeSztuk: f.openZdQty, zkBezRezerwacji: round(line.otwarteZkBezRez, 3), wGadkachSztuk: inGadki || null, zGadekIlosc: (shown.get(tw)?.iloscPoGadkach as number | undefined) ?? null,
        zalegleZdJednostek: line.staleOpenZd?.units ?? null,
      },
      rezerwacje: reserved.get(tw) ?? null, otwarteZd: open, dniBezTowaru90: more.dniBezTowaru.get(tw)?.[0] ?? null,
      minimumStanu: min, wykluczony: engine.hardExcludedTwIds.has(tw), tylkoNaProsbe: engine.onRequestTwIds.has(tw), zeby: engine.teethTwIds.includes(tw),
      opakowanie: { jednostka: unit.jednostka, sztukWJednostce: unit.sztuk, wielokrotnosc: unit.wielokrotnosc, tryb: card ? (pack?.documentUnitMode ?? null) : null, ...kroki(l?.qty ?? null, pack) },
      ilosc: l && l.zdUnits > 0 ? {
        naZd: l.zdUnits, sztuk: l.piecesArriving, potrzebaSztuk: l.piecesNeeded, nadwyzkaSztuk: round(l.piecesArriving - l.piecesNeeded, 3), zProsbSztuk: l.individualExtraPieces, prosbyZPolkiSztuk: l.qty.prosbaFromSupplyPieces ?? 0,
        dlaczegoTyle: shown.get(tw)?.dlaczegoTyle ?? [], ostrzezenia: shown.get(tw)?.ostrzezenia ?? [],
      } : null,
      prosby: (extra?.requests ?? []).map((x) => ({ id: x.orderId, sztuk: x.qty, wynik: decisions.get(x.orderId)?.wynik ?? null, wstrzymana: wstrzymana(x.orderId) })),
      bezWstrzymanychProsb: bezWstrzymanych && (extra?.requests ?? []).some((x) => wstrzymana(x.orderId)) ? { naZd: bezWstrzymanych.get(tw)?.zdUnits ?? 0, sztuk: bezWstrzymanych.get(tw)?.piecesArriving ?? 0, potrzebaSztuk: bezWstrzymanych.get(tw)?.piecesNeeded ?? 0 } : null,
      rezerwacjeProsb: engine.prosbaReservedByTwId?.get(tw)?.length ?? 0,
      mozePoczekac: l ? zdLineCanWait({ ...facts, orderPieces: l.piecesArriving, reorderDays }) : null, naPunkcieZamowienia: reorderDays == null ? null : zdLineAtReorderPoint(facts, reorderDays),
      cenaZaSztukeNettoPln: price, cenaZ: ctx.prices.get(tw)?.dokNr ? { zd: ctx.prices.get(tw)!.dokNr, data: ctx.prices.get(tw)!.dokDate } : null,
      ostatnieZakupy: zakupy.slice(0, 6).map((z) => ({ zd: z.dokNr, data: z.dokDate, sztuk: round(piecesOf(z.qty, z.qtyInPieces === true), 3), cenaNettoPln: z.priceNet, faktura: z.fzNr ?? null, fakturaZ: z.fzDate ?? null, faktur: z.fzCount ?? 0 })),
      decyzjeOIlosci: more.decyzje.get(tw) ?? [], klasa: more.klasa.get(tw)?.[0] ?? null, dostawcy: more.inniDostawcy.get(tw) ?? [], innyDostawcaOstatnio: engine.otherSupplierHintByTwId[tw] ?? null, prosbyUInnych: engine.prosbyElsewhereByTwId[tw]?.length ?? 0,
      zgloszonyBrak: Boolean(engine.stockOutByTwId[tw]), czekaSerwis: more.serwis.get(tw) ?? [],
    };
  });
  const known = new Set(ids);
  const naglowek = {
    policzono: sheet.policzono, ...sheet.view, pozycje: undefined,
    okno: { od: calc.window.dataOd, do: calc.window.dataDo, dniCelu: engine.dniZapasuUsed, dniZKarty: calc.dniZapasu },
    reguly: { strategia: engine.orderPolicy, prosbyIMinimum: engine.extrasPolicy, podbicia: engine.boostPreset, wygladzenie: Boolean(engine.salesSmoothing) },
    dostawa: h ? { pelnaDni: h.fullLeadDays, pierwszaDni: h.automatLeadDays, zrodlo: h.leadSource, probek: h.leadSampleCount, nastepneZamowienie: h.nextOrderDate, nastepneZaDni: h.nextOrderDays, nastepneZrodlo: h.nextOrderSource, przezUrlop: h.nextOrderVacation, punktZamowieniaDni: reorderDays, linie: h.lineLead ? { mediana: h.lineLead.p50, p90: h.lineLead.p90, probek: h.lineLead.count } : null } : null,
    kompletnosc: {
      zSubiekta: engine.fetch.totalCountApi, wWyliczeniu: ids.length, uciete: engine.fetch.truncated, zestawBezDanych: list.explodeBomIncomplete, prosbyUciete: engine.pendingIndividualsTruncated, bladProsb: engine.pendingIndividualsError, historiaZd: !engine.historyFetchFailed, zakupyUciete: more.zakupyUciete,
      brakPartnera: [...engine.missingPartnerTwIds], brakSkladnika: [...engine.missingBomTwIds], sprzedazDokumentow: { potrzebne: toOrder.length, odczytane: [...sales.values()].filter((x) => x !== "blad").length }, rezerwacje: { potrzebne: held.length, odczytane: [...reserved.values()].filter((x) => x !== "blad").length }, prosbyNiekompletne: engine.incompleteProsbyCount,
    },
    prosbyPozaLista: requests.filter((o) => requestAwaitsDecision(o) && !(o.subiekt_tw_id != null && known.has(Number(o.subiekt_tw_id)))).map((o) => o.id),
    prosbyJakoUslugi: list.serviceOrderIds, uInnegoDostawcy: engine.assignedElsewhere.map((x) => ({ twId: x.twId, symbol: x.twSymbol, nazwa: x.twNazwa })),
  };
  return { obliczenie: numerObliczenia(sheet.supplierId, sheet.policzono, pozycje), naglowek, pozycje };
}

const pelne = new WeakMap<Sheet, Promise<PelnyArkusz>>();
/** `?dostawca=&strona=&limit=&obliczenie=&tw=`: cały zakres dostawcy partiami, z tego samego wyliczenia co `kreator`. */
export async function kreator_pelny(p: FirmaParams) {
  const znaleziony = await znajdzDostawce(p.dostawca); // raz: nazwa zmieniona między dwoma szukaniami skleiłaby dane dwóch dostawców
  const wstep = await kreator({ ...p, q: "", limit: 1 }, znaleziony);
  if (!("policzono" in wstep)) return wstep;
  const sheet = znaleziony.supplier && freshSheet(znaleziony.supplier.id);
  if (!sheet) return { stan: "liczy się", uwaga: "Poprzednie wyliczenie wygasło w trakcie odczytu. Zapytaj jeszcze raz od pierwszej partii." };
  // Arkusz żyje do 20 minut. Prośba albo ZD z tego czasu zmienia ilości, więc liczymy od nowa, zamiast oddać stare ilości obok nowych próśb.
  const zmieniony = { stan: "liczy się", uwaga: "Od ostatniego wyliczenia zmieniła się prośba albo doszło ZD. Zapytaj jeszcze raz za minutę od pierwszej partii." };
  const { requests, decisions } = sheet.zrodlo;
  if (sheet.zdDzis !== wstep.zdDzisIle || !teSameProsby(requests.filter(requestAwaitsDecision).map((o) => mapRequest(o, [], decisions.get(o.id))), wstep.prosby)) {
    if (jobs.get(sheet.supplierId)?.sheet === sheet) jobs.delete(sheet.supplierId);
    sheetJob(sheet.supplierId); // od razu, żeby następne pytanie zastało wynik
    return zmieniony;
  }
  if (!pelne.has(sheet)) pelne.set(sheet, pelnyArkusz(sheet));
  const gotowy = await Promise.race([pelne.get(sheet)!.catch((e: unknown) => { pelne.delete(sheet); throw e; }), new Promise<null>((ok) => setTimeout(() => ok(null), WAIT_MS))]);
  if (!gotowy) return { stan: "liczy się", uwaga: "Trwa zbieranie dokumentów i historii. Zapytaj jeszcze raz za minutę." };
  if (jobs.get(sheet.supplierId)?.sheet !== sheet) return zmieniony; // inny odczyt unieważnił ten arkusz, gdy czekaliśmy na dokumenty
  const { zdDzisUtworzone, propozycjaAutomatu, prosby } = wstep;
  const w = partia({ ...gotowy, obliczenie: numerOdczytu(gotowy.obliczenie, wstep) }, p);
  return { ...w, ...(w.stan === "policzone" && p.strona === 1 ? { zdDzisUtworzone, propozycjaAutomatu, prosby: prosby.map(prosbaDoPlanu) } : {}) };
}

const bomSets = (rows: readonly ZdProductBomRow[]) =>
  rows.map((b) => ({ parentTwId: b.parentTwId, parentSymbol: b.parentSymbol, demandAllocation: b.demandAllocation, purchaseTarget: b.purchaseTarget, components: b.components.map((c) => ({ componentTwId: c.componentTwId, componentSymbol: c.componentSymbol })) }));

// Liczenie trwa od kilku sekund do kilku minut, dłużej niż żądanie: pierwsze pytanie je uruchamia, następne odbiera wynik.
// shortcut: pamięć procesu (jeden serwer OnTime, jak `oncePerRequest`); przy kilku instancjach wynik do bazy.
const FRESH_MS = 20 * 60_000;
const WAIT_MS = 25_000;
/** Do tylu pozycji każda od razu z wyjaśnieniem ilości; dłuższa lista nie zmieściłaby się pracownikowi. */
const DETAILS_MAX = 20;
type Job = { startedAt: number; promise: Promise<void>; sheet: Sheet | null; error: string | null };
const jobs = new Map<string, Job>();
let queue: Promise<unknown> = Promise.resolve();

function sheetJob(supplierId: string): Job {
  const old = jobs.get(supplierId);
  if (old && !old.error && (!old.sheet || Date.now() - Date.parse(old.sheet.policzono) < FRESH_MS)) return old;
  const job: Job = { startedAt: Date.now(), promise: Promise.resolve(), sheet: null, error: null };
  // Jeden dostawca naraz: Subiekt i ekrany mają pierwszeństwo.
  job.promise = queue.then(async () => {
    try {
      job.sheet = await computeSheet(supplierId);
    } catch (e) {
      console.error("[firma-kreator]", supplierId, e);
      job.error = classifySubiektException(e) === "unknown" ? (e instanceof Error ? e.message.slice(0, 200) : "Liczenie nie udało się.") : feedbackFromException(e).message;
    }
  });
  queue = job.promise;
  jobs.set(supplierId, job);
  return job;
}

/** Świeży arkusz dostawcy, jeśli ktoś go właśnie policzył. */
const freshSheet = (supplierId: string) => {
  const sheet = jobs.get(supplierId)?.sheet;
  return sheet && Date.now() - Date.parse(sheet.policzono) < FRESH_MS ? sheet : null;
};

/** Pełna nazwa albo fragment, który pasuje do jednego aktywnego dostawcy. */
async function znajdzDostawce(dostawca: string) {
  const hits = (await fetchSuppliersWithSchedules(undefined, { activeOnly: true })).filter((s) => has(dostawca, s.name));
  return { hits, supplier: hits.find((s) => s.name.trim().toLocaleLowerCase("pl") === dostawca) ?? (hits.length === 1 ? hits[0]! : null) };
}

/** `?dostawca=&q=&limit=`: całe zamówienie u jednego dostawcy, policzone teraz silnikiem Kreatora, z prośbami i powodem każdej ilości. */
export async function kreator({ dostawca, q, limit }: FirmaParams, znaleziony?: Awaited<ReturnType<typeof znajdzDostawce>>) {
  if (!dostawca) return { stan: "podaj dostawcę", uwaga: "Podaj dostawca: Kreator liczy jednego dostawcę naraz." };
  const { supplier, hits } = znaleziony ?? (await znajdzDostawce(dostawca));
  if (!supplier) return { stan: "podaj dostawcę", uwaga: hits.length ? "Pasuje kilku dostawców, podaj pełną nazwę." : "W OnTime nie ma takiego aktywnego dostawcy.", dostawcy: hits.slice(0, 20).map((s) => s.name) };
  const today = warsawNowParts().dateKey;
  const [open, flags, latest, scopes, zdToday] = await Promise.all([
    openRequests(),
    fetchProcurementFlagDefinitions(),
    fetchLatestZdAutoProposal(supplier.id),
    listZdEstimateSupplierScopes(),
    listSuppliersWithZdLinkedToday(today),
  ]);
  const automat = latest && ["pending", "deferred"].includes(latest.status) ? { propozycja: latest.id, stan: latest.status === "pending" ? "czeka na zatwierdzenie" : "odłożona", utworzona: latest.createdAt, pozycji: latest.lineCount } : null;
  const zdDzisIle = zdToday.find((s) => s.id === supplier.id)?.zd ?? 0;
  const common = { zdDzisUtworzone: zdDzisIle > 0, zdDzisIle, propozycjaAutomatu: automat };
  const requestsOf = async (supply?: Map<number, ProductSupply>) => {
    const decisions = await loadOpenRequestDecisions(open, supply);
    return open.filter((o) => o.supplier_id === supplier.id && requestAwaitsDecision(o)).map((o) => mapRequest(o, flags, decisions.get(o.id)));
  };
  if (!scopes.some((s) => s.supplierId === supplier.id)) {
    return {
      stan: "poza Kreatorem",
      uwaga: "Ten dostawca nie ma grupy ani cechy w Kreatorze, więc OnTime nie policzy ilości. Zamawiamy tylko to, o co ktoś prosi; opakowania, pary i zestawy sprawdź w odczycie towar.",
      dostawca: await supplierTerms(supplier, today),
      ...common,
      prosby: await requestsOf(),
    };
  }
  const job = sheetJob(supplier.id);
  await Promise.race([job.promise, new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);
  if (job.error) return { stan: "nie policzono", uwaga: `${job.error} Bez wyniku Kreatora nie podawaj ilości.`, ...common, prosby: await requestsOf() };
  if (!job.sheet) return { stan: "liczy się", odSekund: Math.round((Date.now() - job.startedAt) / 1000), uwaga: "Duży dostawca liczy się kilka minut. Zapytaj jeszcze raz za minutę." };
  const { view, inne, policzono, supply } = job.sheet;
  const compact = (l: SheetLine) => Object.fromEntries(Object.entries(l).filter(([k, v]) => v != null && !(Array.isArray(v) && !v.length) && (q || view.pozycje.length <= DETAILS_MAX || k !== "dlaczegoTyle")));
  const match = (x: { symbol: string; nazwa: string; twId: number }) => has(q, x.symbol, x.nazwa, String(x.twId));
  return {
    stan: "policzone",
    policzono,
    ...common,
    ...view,
    ...(view.pozycje.length > DETAILS_MAX && !q ? { wskazowka: "Długa lista: skąd dana ilość (dlaczegoTyle), pokaże ten sam odczyt z q." } : {}),
    pozycje: cut(view.pozycje.filter(match).map(compact), limit),
    prosby: await requestsOf(supply),
    // Bez szukania sama liczba: cały zakres dostawcy ma setki towarów.
    nieZamawiane: q ? cut(inne.filter(match), Math.min(limit, 20)) : { razem: inne.length },
  };
}

// --- zapis: kontrola, ZD, oznaczenia -------------------------------------------------------------------------------------
type ZdOrder = {
  supplier: SupplierRow;
  scope: { mode: "grupa" | "cecha"; grupaId: number | null; cechaId: number | null } | null;
  lines: Array<FirmaZdLineInput & { nazwa: string; cenaNetto: number | null }>;
  requestIds: string[];
  main: boolean;
};

function field(input: Input, key: string, max: number): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new FirmaWriteError(400, `Złe pole „${key}”.`);
  return value.trim();
}

/** Dostawca OnTime po kontrahencie z Subiekta (karta albo dodatkowy identyfikator). */
async function supplierByKh(raw: unknown): Promise<SupplierRow | null> {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw <= 0) throw new FirmaWriteError(400, "Złe pole „kontrahent”.");
  const { rows } = await query<{ id: string }>(
    `SELECT s.id FROM suppliers s WHERE s.is_active AND (s.subiekt_kh_id = $1 OR EXISTS (SELECT 1 FROM supplier_subiekt_kh_aliases a WHERE a.supplier_id = s.id AND a.subiekt_kh_id = $1))`,
    [raw]
  );
  if (!rows.length) return null;
  if (rows.length > 1) throw new FirmaWriteError(409, "Ten kontrahent to w OnTime kilku dostawców. Utwórz ZD w Kreatorze.");
  return (await fetchSuppliersWithSchedules(undefined, { activeOnly: false, supplierIds: [rows[0]!.id] }))[0] ?? null;
}

/** ZD powstaje po numerze towaru, a właściciel czyta symbol: oba muszą mówić o tym samym. Nazwa z kartoteki, bo po niej poznajemy wykluczenia. */
async function checkSymbols(lines: Array<{ twId: number; symbol: string; nazwa: string }>) {
  const { rows } = await query<{ id: number; symbol: string | null; name: string | null }>("SELECT subiekt_tw_id AS id, symbol, name FROM subiekt_products WHERE subiekt_tw_id = ANY($1::int[])", [lines.map((l) => l.twId)]);
  const card = new Map(rows.map((r) => [Number(r.id), r]));
  const wrong = lines.filter((l) => card.get(l.twId)?.symbol && card.get(l.twId)!.symbol!.trim().toUpperCase() !== l.symbol.toUpperCase());
  if (wrong.length) throw new FirmaWriteError(400, wrong.slice(0, 8).map((l) => `${l.symbol}: numer ${l.twId} to w Subiekcie ${card.get(l.twId)!.symbol}`).join("; "));
  for (const l of lines) l.nazwa = card.get(l.twId)?.name || l.nazwa;
}

/** ZD z tym znakiem w uwagach. Pamięć procesu ginie przy restarcie OnTime, a dokument w Subiekcie zostaje. */
async function findByMark(mark: string): Promise<{ dokId: number; numer: string } | null> {
  const today = warsawNowParts().dateKey;
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
  for (let page = 1, pages = 1; page <= pages; page++) {
    const res = await searchSubiektOrdersZd({ dataOd: from, dataDo: today, page, pageSize: 200 });
    const hit = (res.data ?? []).find((d) => String(d.dok_Uwagi ?? "").includes(mark));
    if (hit) return { dokId: Number(hit.dok_Id), numer: String(hit.dok_NrPelny ?? `ZD/${hit.dok_Id}`) };
    pages = Math.max(1, Math.trunc(Number(res.pagination?.totalPages) || 1));
  }
  return null;
}

async function parseOrder(input: Input): Promise<ZdOrder | null> {
  const supplier = await supplierByKh(input.kontrahent);
  if (!Array.isArray(input.pozycje) || !input.pozycje.length || input.pozycje.length > ZD_CREATE_MAX_LINES) throw new FirmaWriteError(400, "Podaj pozycje zamówienia.");
  const qty = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= ZD_CREATE_MAX_QTY;
  const lines = (input.pozycje as Input[]).map((p) => {
    const symbol = field(p ?? {}, "symbol", 60);
    if (!qty(p.twId) && !(typeof p.twId === "number" && Number.isSafeInteger(p.twId) && p.twId > 0)) throw new FirmaWriteError(400, `${symbol}: zły numer towaru.`);
    if (!qty(p.ilosc) || !qty(p.sztuk)) throw new FirmaWriteError(400, `${symbol}: podaj ilosc (tyle wpisuje się na ZD), jednostka i sztuk (tyle przyjedzie), jako liczby całkowite.`);
    const cenaNetto = p.cenaNetto == null ? null : Number(p.cenaNetto);
    if (cenaNetto != null && !(cenaNetto >= 0 && cenaNetto <= 1_000_000)) throw new FirmaWriteError(400, `${symbol}: zła cena.`);
    return { twId: p.twId as number, symbol, nazwa: typeof p.nazwa === "string" ? p.nazwa.slice(0, 300) : "", ilosc: p.ilosc as number, jednostka: field(p, "jednostka", 30), sztuk: p.sztuk as number, powod: typeof p.powod === "string" ? p.powod.slice(0, 300) : null, cenaNetto };
  });
  if (new Set(lines.map((l) => l.twId)).size !== lines.length) throw new FirmaWriteError(400, "Ten sam towar jest na liście dwa razy.");
  const ids = Array.isArray(input.prosby) ? input.prosby : [];
  if (ids.length > 200 || !ids.every((id) => typeof id === "string" && UUID_RE.test(id))) throw new FirmaWriteError(400, "Zły numer prośby: przepisz id z odczytu prosby albo kreator.");
  if (input.zamowienie !== "główne" && input.zamowienie !== "uzupełniające") throw new FirmaWriteError(400, "zamowienie: główne (przesuwa harmonogram dostawcy) albo uzupełniające (nie przesuwa).");
  if (!supplier) return null;
  await checkSymbols(lines);
  // Kreator wystawia ZD na głównego kontrahenta dostawcy; na dodatkowego, na którego była zgoda, tworzy je firma AI wprost w Subiekcie.
  const scope = supplier.subiekt_kh_id !== input.kontrahent ? null : groupZdEstimateScopesBySupplier(await listZdEstimateSupplierScopes()).get(supplier.id)?.[0] ?? null;
  return { supplier, scope, lines, requestIds: [...new Set((ids as string[]).map((id) => id.toLowerCase()))], main: input.zamowienie === "główne" };
}

async function checkOrder(o: ZdOrder) {
  const today = warsawNowParts().dateKey;
  const [packaging, pairs, boms, exclusions, onRequests, teeth, pending, plan, latest, zdToday] = await Promise.all([
    fetchZdEstimatePackaging(), fetchZdProductPairs(), fetchZdProductBoms(), fetchZdEstimateExclusions(), fetchZdEstimateOnRequests(), fetchTeethProductTwIdSet(),
    fetchZdEstimatePendingIndividualOrders(o.supplier.id), getZdScheduleMarkContext(o.supplier.id), fetchLatestZdAutoProposal(o.supplier.id), listSuppliersWithZdLinkedToday(today),
  ]);
  if (latest?.createAttemptedAt && ["pending", "deferred"].includes(latest.status)) {
    throw new FirmaWriteError(409, `U tego dostawcy ktoś właśnie tworzy ZD z propozycji Automatu (${latest.id}). Sprawdź w Subiekcie, czy powstało, zanim zamówisz.`);
  }
  if (latest?.status === "pending") {
    throw new FirmaWriteError(409, `U tego dostawcy czeka propozycja Automatu (${latest.id}). Popraw w niej ilości zamiast tworzyć drugie ZD.`);
  }
  const waiting = new Map(pending.orders.map((r) => [r.id.toLowerCase(), r]));
  const gone = o.requestIds.filter((id) => !waiting.has(id));
  if (gone.length) throw new FirmaWriteError(409, `Prośby, które już nie czekają u tego dostawcy: ${gone.join(", ")}. Odczytaj prośby jeszcze raz.`);
  const chosen = o.requestIds.map((id) => waiting.get(id)!);
  const input = buildZdCreateInputFromAutoProposal({
    lines: o.lines.map((l) => ({ twId: l.twId, symbol: l.symbol, nazwa: l.nazwa, zdUnits: l.ilosc }) as never),
    scope: o.scope ?? { mode: "grupa", grupaId: null, cechaId: null },
    pendingOrders: chosen,
    serviceOrderIds: chosen.map((r) => r.id),
    pairs,
    boms: bomRowsToRefs(boms),
    teethTwIds: teeth,
  });
  // Ilość z Kreatora: z arkusza policzonego przed chwilą, a bez niego z nocnej analizy.
  const sheet = freshSheet(o.supplier.id);
  const night = sheet || !o.scope ? [] : (await listStockWatchItems()).filter((i) => i.supplierId === o.supplier.id);
  const proposed = sheet?.proposed ?? (night.length ? new Map(night.filter((i) => i.orderZdUnits > 0).map((i) => [i.subiektTwId, i.orderZdUnits])) : null);
  const { bledy, pozycje } = checkFirmaZdLines(o.lines, {
    packaging: buildZdPackagingLookup(packaging, pairs),
    pairs,
    sets: bomSets(boms),
    excluded: new Set([...exclusions.map((x) => x.subiektTwId), ...teeth, ...o.lines.filter((l) => isZdNameAutoExcluded(l.nazwa)).map((l) => l.twId)]),
    onRequest: new Set(onRequests.map((x) => x.subiektTwId)),
    requested: new Map([...input.extras.byTwId].map(([tw, x]) => [tw, x.extraPieces])),
    proposed,
  });
  if (bledy.length) throw new FirmaWriteError(400, bledy.slice(0, 12).join("; ") + (bledy.length > 12 ? `; i ${bledy.length - 12} innych` : ""));
  const onZd = new Set([...input.individualCatalogOrderIds, ...input.individualServiceOrderIds]);
  const outside = chosen.filter((r) => !onZd.has(r.id));
  if (outside.length) throw new FirmaWriteError(400, `Prośby bez swojego towaru w tym zamówieniu: ${outside.map((r) => r.symbol || r.products).join(", ")}.`);

  const canMark = plan.ok && plan.canMark;
  const due = plan.ok && plan.canMark && plan.due === true;
  const ostrzezenia: string[] = [];
  if (o.main && !canMark) ostrzezenia.push(`harmonogram się nie przesunie: ${plan.message}`);
  if (o.main && canMark && !due) ostrzezenia.push(`zamówienie główne przed terminem ${plan.nextDate}: następny termin policzy się od dziś`);
  if (!o.main && due) ostrzezenia.push("termin głównego zamówienia jest dziś albo minął, a to zamówienie go nie zamknie");
  if (zdToday.some((s) => s.id === o.supplier.id)) ostrzezenia.push("dziś jest już ZD u tego dostawcy");
  const left = pending.orders.filter((r) => !o.requestIds.includes(r.id.toLowerCase()));
  if (left.length) ostrzezenia.push(`prośby u tego dostawcy, które zostają na później: ${left.slice(0, 8).map((r) => `${r.symbol || r.products} ${r.qty} szt. (${r.salesPersonName})`).join(", ")}${left.length > 8 ? ` i ${left.length - 8} innych` : ""}`);
  const supplyOf = (tw: number): ProductSupply | null => {
    const n = night.find((i) => i.subiektTwId === tw);
    return sheet?.supply.get(tw) ?? (n ? { available: n.availableQty, incoming: n.openZdQty, velocityDaily: n.velocityDaily } : null);
  };
  const packPrice = new Set(pairs.map((p) => p.packTwId));
  // Prośby bez pozycji na ZD OnTime dopisuje do uwag dokumentu, obok znaku zamówienia (tu zastępczego, o typowej długości).
  const withoutCard = requestIdsWithoutCard(input.extras.serviceLines);
  const notes = previewZdServiceNotes(input.extras.serviceLines, "[AI-99999]");
  if (!notes.markFits) ostrzezenia.push("za dużo próśb bez pozycji na zamówieniu: uwagi ZD są za długie i dokument nie powstanie; zostaw część próśb na później");
  else if (notes.omittedCount) ostrzezenia.push(`w uwagach ZD nie zmieści się ${notes.omittedCount} próśb bez pozycji na zamówieniu: podaj je dostawcy w mailu`);
  return {
    input,
    left,
    proposed,
    plan: {
      dostawca: o.supplier.name,
      // Bez grupy ani cechy ZD tworzy firma AI wprost w Subiekcie; prośby i plan i tak oznaczy OnTime.
      tworzyKreator: o.scope != null,
      kreatorZ: sheet ? `na żądanie, ${sheet.policzono}` : night[0] ? `z nocnej analizy, ${night[0].computedAt}` : null,
      zamowienie: o.main ? "główne" : "uzupełniające",
      nastepnyTermin: plan.ok ? (plan.nextDate ?? null) : null,
      przesunieHarmonogram: o.main && canMark,
      // Cena w Subiekcie jest za jednostkę karty: przy opakowaniu za sztukę, tylko karta paczki z pary ma cenę za paczkę.
      pozycje: pozycje.map((p) => ({ ...p, starczyNaDni: coverDays(supplyOf(p.twId), p.sztuk), sztukWCenie: packPrice.has(p.twId) ? p.sztukWJednostce : 1 })),
      prosby: chosen.map((r) => ({ id: r.id, handlowiec: r.salesPersonName, klient: r.salesClientName ?? null, produkt: r.symbol || r.products, sztuk: r.qty, bezKartoteki: withoutCard.has(r.id) })),
      doUwag: notes.text || null,
      minimum: o.supplier.min_order_value ?? null,
      minimumWaluta: o.supplier.min_order_value ? (o.supplier.min_order_currency ?? "PLN") : null,
      progDarmowejDostawyNettoPln: o.supplier.free_shipping_threshold ?? null,
      ostrzezenia,
    },
  };
}

/** Kontrola zamówienia przed zgodą i tuż przed zapisem; niczego nie zapisuje. */
export async function zdSprawdz(input: Input) {
  const order = await parseOrder(input);
  return order ? { plan: (await checkOrder(order)).plan } : { plan: null, powod: "Tego kontrahenta nie ma wśród aktywnych dostawców OnTime." };
}

/** ZD drogą Kreatora: ta sama kontrola, historia, dziennik ilości i zamknięcie zgłoszeń „brak na stanie”. Jeden znak = jedno ZD. */
export async function zdUtworz(input: Input, writer: FirmaWriter) {
  const mark = field(input, "znak", 24);
  if (!MARK_RE.test(mark)) throw new FirmaWriteError(400, "Zły znak zamówienia.");
  return oncePerRequest("firma-zd", requestKey(mark.slice(1, -1).padStart(8, "0")), async () => {
    const jest = await findByMark(mark);
    if (jest) return { ...jest, zamknietychBrakow: 0, juzBylo: true };
    const order = await parseOrder(input);
    if (!order?.scope) throw new FirmaWriteError(409, "Tego dostawcy nie ma w Kreatorze.");
    const { input: base, left, proposed } = await checkOrder(order);
    const uwagi = typeof input.uwagi === "string" ? input.uwagi.trim().slice(0, 300) : "";
    const byTw = new Map(order.lines.map((l) => [l.twId, l]));
    const res = await createZdFromEstimate(
      {
        supplierId: order.supplier.id,
        scopeMode: base.scopeMode,
        grtId: base.grtId,
        cechaId: base.cechaId,
        lines: base.lines.map((l) => ({ ...l, nazwa: byTw.get(l.twId)?.nazwa, cenaNetto: byTw.get(l.twId)?.cenaNetto ?? null, proposedUnits: proposed ? (proposed.get(l.twId) ?? 0) : null })),
        individualCatalogOrderIds: base.individualCatalogOrderIds,
        individualServiceOrderIds: base.individualServiceOrderIds,
        // Prośby zostawione na później nie mogą podbić ilości.
        consumedOrderIds: left.map((r) => r.id),
        uwagi: `${mark}${uwagi ? ` ${uwagi}` : ""}`,
        exact: { mark },
        confirmLiveCreate: true,
      },
      { id: writer.id, email: writer.email }
    );
    if (!res.ok) {
      if (res.code === "validation") throw new FirmaWriteError(409, res.message);
      throw new Error(res.message);
    }
    jobs.delete(order.supplier.id);
    return { dokId: res.dokId, numer: res.dokNrPelny, zamknietychBrakow: res.stockOutClosedCount ?? 0 };
  });
}

/** Prośby zmienione po zgodzie. `stanProsb` to ich stan z planu, który widział właściciel; starsza firma AI go nie podaje i wtedy nie ma z czym porównać. */
async function changedRequests(o: ZdOrder, raw: unknown) {
  const seen = new Map((Array.isArray(raw) ? (raw as Input[]) : []).map((r) => [String(r?.id).toLowerCase(), r]));
  if (!seen.size) return [];
  const { orders } = await fetchZdEstimatePendingIndividualOrders(o.supplier.id);
  return orders.filter((r) => {
    const s = o.requestIds.includes(r.id.toLowerCase()) ? seen.get(r.id.toLowerCase()) : undefined;
    return s && (s.produkt !== (r.symbol || r.products) || s.sztuk !== r.qty);
  });
}

/** Po utworzeniu ZD: prośby jako zamówione i plan dostawcy. Ponowienie nic nie psuje: oznaczone prośby i plan z dziś zostają. */
export async function zdOznacz(input: Input, writer: FirmaWriter) {
  const order = await parseOrder(input);
  if (!order) throw new FirmaWriteError(404, "Tego kontrahenta nie ma wśród aktywnych dostawców OnTime.");
  const user = { id: writer.id, email: writer.email };
  const uwagi: string[] = [];
  let oznaczone = 0;
  const zmienione = order.requestIds.length ? await changedRequests(order, input.stanProsb) : [];
  if (zmienione.length) uwagi.push(`prośby zmienione po zamówieniu, więc dalej czekają: ${zmienione.map((r) => `${r.symbol || r.products} ${r.qty} szt. (${r.salesPersonName})`).join(", ")}`);
  const doOznaczenia = order.requestIds.filter((id) => !zmienione.some((r) => r.id.toLowerCase() === id));
  if (doOznaczenia.length) {
    const res = await markZdIndividualsGlowne({ supplierId: order.supplier.id, orderIds: doOznaczenia }, user);
    if (!res.ok) uwagi.push(`prośby: ${res.message}`);
    else {
      oznaczone = res.processedIds.length;
      if (res.incompleteIds.length) uwagi.push(`${res.incompleteIds.length} próśb bez kompletu danych czeka na uzupełnienie`);
    }
  }
  let harmonogram = "bez zmian";
  if (order.main) {
    const res = await markZdSupplierOrdered({ supplierId: order.supplier.id }, user);
    if (res.ok) harmonogram = res.message;
    else uwagi.push(`harmonogram: ${res.message}`);
  }
  return { oznaczone, harmonogram, uwagi };
}
