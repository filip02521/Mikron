/**
 * Kreator listy do zamówienia ZD — tryb „jak ręcznie”.
 *
 * Proces ręczny (zakupy):
 * 1. Wybór zakresu w Subiekcie — grupa towarowa (np. Falcon) albo cecha (np. Ivoclar).
 * 2. Dla każdego produktu: sprzedaż w okresie ≈ zapas dostawcy (OnTime).
 * 3. Porównanie ze stanem dostępnym.
 * 4. Odjęcie ilości już na otwartych ZD.
 *
 * Formuła qty (bez otwartych ZK — ZK tylko informacyjnie):
 *   doZamowieniaReczne = max(0, ceil(celŚledzony − dostepne − otwarteZd))
 *   `dostepne` może być ujemne (stan − rezerwacje) — dług rezerwacji
 *   powiększa zamówienie (cel − (−28) = cel + 28).
 *   `otwarteZd` nadal clamp ≥ 0.
 *
 * celZapasu liczy API: (sprzedazOkres / dniOkresu) × dniZapasu + zapasMin
 * celŚledzony = celZapasu ± korekta „podążania za sprzedażą”
 *   (cienkie/grube pokrycie, sell-through, martwy SKU — zd-estimate-sales-track).
 * Gdy dniOkresu ≈ dniZapasu, cel ≈ sprzedaż w oknie zapasu.
 */

import type { OrderInterval } from "@/lib/orders/dates";
import { resolveSupplierInterval } from "@/lib/orders/dates";
import {
  computeSalesTrackedCel,
  floorCelTrackedAtZapasMin,
  reconcileSalesTrackQtyMetaAfterHistory,
  resolveSprzedazDziennie,
  type SalesTrackReason,
  resolveSignalDniZapasu,
} from "@/lib/orders/zd-estimate-sales-track";
import { applyZdEstimateHistoryCuts } from "@/lib/orders/zd-estimate-history-track";
import type { ZdSalesProfileLineMeta } from "@/lib/orders/zd-sales-profile";
import {
  isPackagingPackagesMode,
  normalizeOrderMultiple,
  normalizePackagingDocumentUnitMode,
  normalizeUnitsPerPackage,
  zdDocumentUnitsToPieces,
} from "@/lib/orders/zd-estimate-units";
import {
  applyBomPurchaseTargetFinalize,
  applyZdEstimateBoms,
  type ZdProductBomRef,
} from "@/lib/orders/zd-estimate-bom";
import {
  applyZdEstimatePairs,
  effectiveUnitsPerPackageForTwId,
} from "@/lib/orders/zd-estimate-pairs";
import {
  indexZdProductPairs,
  type ZdProductPairRef,
} from "@/lib/orders/zd-product-pair-units";
import type {
  SubiektZdEstimateLine,
  SubiektZdEstimateParams,
} from "@/lib/subiekt/types";

/** Domyślny zapas w dniach, gdy brak ustawienia dostawcy. */
export const DEFAULT_DNI_ZAPASU = 30;

/** Bezpieczny limit stron przy dociąganiu całego zakresu z API. */
export const ZD_ESTIMATE_MAX_PAGES = 40;

/** pageSize przy dociąganiu (max API = 200). */
export const ZD_ESTIMATE_PAGE_SIZE = 200;

/**
 * Równoległe strony estimate po echu filtra (strona 1 zawsze solo).
 * Limit chroni host ORDERS przed floodem (wyższe wartości potrafiły odmawiać połączeń).
 */
export const ZD_ESTIMATE_PAGE_FETCH_CONCURRENCY = 4;

/** Równoległe dociąganie brakujących towarId (pary / BOM / prośby) po głównym zakresie. */
export const ZD_ESTIMATE_MISSING_SKU_FETCH_CONCURRENCY = 4;

export type ManualZdEstimateLine = {
  /** Profil sprzedaży 12 × 30 dni (znacznik skok / rzadki, wygładzenie). */
  salesProfile?: ZdSalesProfileLineMeta;
  /** Strategia testowa: średnia 90 d podniosła tempo (szt / dzień przed i po). */
  demandFloor?: { sales90: number; rateBefore: number; rateAfter: number };
  /** Tryb tempa „trend” (mig. 223): górka z okna ograniczona do średniej 60 d (szt / dzień przed i po). */
  demandCap?: { sales60: number; sales90: number; rateBefore: number; rateAfter: number };
  /** Dni braku w oknie (historia stanów): sprzedaż przeliczona na dni ze stanem. */
  stockoutAdjust?: import("@/lib/stock-watch/stock-history").StockoutAdjustMeta;
  /** Zaległe otwarte ZD (po terminie) odjęte od „w drodze” — jednostki dokumentu i dokumenty. */
  staleOpenZd?: import("@/lib/data/zd-stale-open-zd").ZdStaleOpenZd;
  /** Zwroty (KFS) odjęte od sprzedaży w oknie. */
  salesCorrections?: import("@/lib/data/subiekt-sales-corrections").SalesCorrectionsMeta;
  /** Pełny brak w oknie: tempo przyjęte z profilu sprzed okna. */
  stockoutFallback?: import("@/lib/orders/zd-sales-profile").ZdStockoutFallbackMeta;
  /** Pamięć korekt: wzorzec z Twoich ostatnich decyzji na tym towarze (dziennik, mig. 203). */
  userPattern?: import("@/lib/data/zd-line-decisions").ZdLineDecisionPattern;
  tw_Id: number;
  tw_Symbol: string;
  tw_Nazwa: string;
  /** Kod Mikran / PLU z Subiekta (gdy API zwraca). */
  tw_PLU?: string | null;
  tw_IdGrupa: number | null;
  grt_Nazwa: string;
  tw_Stan: number;
  tw_StanRez: number;
  dostepne: number;
  /**
   * Sprzedaż w oknie — te same jednostki co API na linii (karta SKU).
   * Po merge pary: na **paczce** sztuki złączone (piece + pack × ratio);
   * na **piece** 0 (suma kolumny / TSV bez 2×; meta `pair.sprzedazSzt` ma total).
   * API: FS + PA + WZ niepowiązane (nie doliczać `wzNiepowiazaneOkres`).
   */
  sprzedazOkres: number;
  /**
   * Breakdown WZ niepowiązanych w oknie — te same jednostki co `sprzedazOkres`
   * na tej linii (po map: clamp ≤ sprzedaż; po parze: sztuki złączone).
   */
  wzNiepowiazaneOkres: number;
  sprzedazDziennie: number;
  /** Cel z API Subiekta (bez podbicia). */
  celZapasu: number;
  /** Cel po podążaniu za sprzedażą — używany do qty. */
  celZapasuTracked: number;
  /** Signed delta celu ze śledzenia sprzedaży (+/−). */
  salesTrackDelta: number;
  salesTrackReasons: SalesTrackReason[];
  /** 0..1 — pewność dokupu sztuk z boostu. */
  salesTrackConfidence: number;
  /** Wątpliwa ilość — filtr „Do weryfikacji”. */
  salesTrackQtyReview: boolean;
  /** Sztuki wstrzymane względem pełnego boostu. */
  salesTrackHeldExtraQty: number;
  /** Sztuki Do ZD dozwolone ponad bazę z boostu. */
  salesTrackAllowedExtraQty: number;
  otwarteZkBezRez: number;
  otwarteZkZarezerwowane: number;
  otwarteZd: number;
  /** Surowy wynik API (z ZK) — nie używany jako qty zamówienia. */
  doZamowieniaApi: number;
  /**
   * Ilość do wrzucenia na listę — jak ręcznie:
   * max(0, ceil(celTracked − dostepne − otwarteZd)); dostepne może być ujemne.
   */
  doZamowieniaReczne: number;
  /** Różnica API − ręcznie (= wkład otwartych ZK bez rez. przy typowych danych). */
  wkladZk: number;
  /** Meta pary montaż/demontaż (gdy SKU w zd_product_pairs). */
  pair?: import("@/lib/orders/zd-estimate-pairs").ZdEstimatePairMeta | null;
  /** Meta składu/promocji (BOM). */
  bom?: import("@/lib/orders/zd-estimate-bom").ZdEstimateBomMeta | null;
};

export type ManualZdEstimateResult = {
  parametry: SubiektZdEstimateParams;
  pozycje: ManualZdEstimateLine[];
  /**
   * Linie 1:1 z Subiekta (sales-track solo), **przed** BOM i parami.
   * UI trzyma to do natychmiastowego przeliczenia po zmianie BOM/par/opakowań
   * bez ponownego API (o ile partnerzy/komponenty są już w zakresie).
   */
  pozycjeBase: ManualZdEstimateLine[];
  /** Wszystkie pozycje z odpowiedzi Subiekta (po ewentualnym filtrze UI). */
  totalFromSubiekt: number;
  /** Pozycje z doZamowieniaReczne > 0. */
  doZamowieniaCount: number;
  /** Suma doZamowieniaReczne. */
  doZamowieniaSuma: number;
};

function asFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asOptionalInt(value: unknown): number | null {
  const n = asFiniteNumber(value, NaN);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

/**
 * Zapas dostawcy (stock_raw / stock) → dni na parametr `dniZapasu`.
 * Tygodnie × 7, miesiące × 30 (jak „zapas na miesiąc” w praktyce zakupów).
 * „W razie potrzeby” / brak → null (UI wymaga ręcznego dniZapasu).
 */
export function stockPeriodToDniZapasu(
  stockRaw: string | null | undefined,
  stockWeeks: number | null | undefined
): number | null {
  const raw = stockRaw?.trim() ?? "";
  if (/w razie potrzeby/i.test(raw)) return null;

  const interval: OrderInterval | null = resolveSupplierInterval(
    stockRaw,
    stockWeeks
  );
  if (!interval) return null;
  if (interval.unit === "weeks") {
    const days = interval.value * 7;
    return days > 0 ? days : null;
  }
  const days = interval.value * 30;
  return days > 0 ? days : null;
}

/**
 * Ilość do zamówienia jak w procesie ręcznym (bez ZK).
 * Zaokrąglenie w górę — nie zamawiamy ułamków z API.
 * `otwarteZd` clamp ≥ 0.
 * `dostepne` bez dolnego clampu: ujemne (rezerwacje > stan) zwiększa
 * potrzebę, żeby Do ZD pokryło dług rezerwacji względem celu.
 * `celZapasu` tu = cel już po ewentualnym śledzeniu sprzedaży.
 */
export function computeManualOrderQty(input: {
  celZapasu: number;
  dostepne: number;
  otwarteZd: number;
  /**
   * Minimum stanów w sztukach fizycznych — dobija cel z max(cel, minStock).
   * Gdy brak sprzedaży (cel = 0), minimum wymusza dokup do zadanego poziomu.
   */
  minStockSzt?: number;
}): number {
  const celBase = asFiniteNumber(input.celZapasu);
  const minStock = Math.max(0, asFiniteNumber(input.minStockSzt));
  const cel = Math.max(celBase, minStock);
  const dostepne = asFiniteNumber(input.dostepne);
  const otwarteZd = Math.max(0, asFiniteNumber(input.otwarteZd));
  const raw = cel - dostepne - otwarteZd;
  if (!(raw > 0)) return 0;
  // Tolerancja błędów zmiennoprzecinkowych: raw=1.0000000001 → 1, nie 2.
  const rounded = Math.round(raw * 1e6) / 1e6;
  if (!(rounded > 0)) return 0;
  return Math.ceil(rounded - 1e-9);
}

export type MapZdEstimateLineOptions = {
  /** Dni zapasu dostawcy / run — do oceny cienkiego pokrycia. */
  dniZapasu?: number | null;
  /** Dni zwykłego zamówienia, gdy bieg jest dłuższy (pole ponad kartę, horyzont) — podbicia i skok jak przy nim. */
  signalDniZapasu?: number | null;
  /** Zapas minimalny z Kreatora — twarda podłoga celu po korektach. */
  zapasMin?: number | null;
  /** Długość okna FS z API — fallback tempa dziennego. */
  dniOkresu?: number | null;
  /** Domyślnie true — podążanie za sprzedażą. */
  salesTrack?: boolean;
  /** Domyślnie true — sygnały cięcia (fat cover / low ST / dead). */
  salesTrackCuts?: boolean;
  /** Domyślnie true — cięcie „skok vs ostatnie ZD”; false przy strategii (skok tnie profil 12 × 30 d). */
  historySpikeCut?: boolean;
  /** Ostatnie zamówienie z snapshotu ZD (Faza 3) — qty w sztukach. */
  history?: { lastOrderedQty: number; linkedAt: string } | null;
  /**
   * Sztuk na 1 jednostkę ZD — do cover/qty (otwarte ZD z API = paczki w Mode A).
   * 1 / brak = traktuj otwarte ZD jako sztuki.
   */
  unitsPerPackage?: number | null;
  /** Mode B: otwarte ZD już w sztukach — bez × N. */
  documentUnitMode?: import("@/lib/orders/zd-estimate-units").ZdPackagingDocumentUnitMode | null;
  /** Wspólna polityka mocy boosta (presety). */
  salesTrackPolicy?: Partial<
    typeof import("@/lib/orders/zd-estimate-sales-track").ZD_SALES_TRACK
  > | null;
  /**
   * Minimum stanów w sztukach fizycznych per produkt — dobija cel
   * z max(celTracked, minStockSzt). Brak = 0 (bez minimum).
   */
  minStockSzt?: number;
};

export function mapZdEstimateLineToManual(
  line: SubiektZdEstimateLine,
  options?: MapZdEstimateLineOptions
): ManualZdEstimateLine {
  const tw_Stan = asFiniteNumber(line.tw_Stan);
  const tw_StanRez = asFiniteNumber(line.tw_StanRez);
  const dostepne =
    line.dostepne == null
      ? tw_Stan - tw_StanRez
      : asFiniteNumber(line.dostepne);

  const celZapasu = asFiniteNumber(line.celZapasu);
  const sprzedazOkres = asFiniteNumber(line.sprzedazOkres);
  const wzNiepowiazaneOkres = Math.min(
    Math.max(0, asFiniteNumber(line.wzNiepowiazaneOkres)),
    Math.max(0, sprzedazOkres)
  );
  const sprzedazDziennieRaw = asFiniteNumber(line.sprzedazDziennie);
  const otwarteZd = asFiniteNumber(line.otwarteZd);
  const otwarteZdPieces = zdDocumentUnitsToPieces(
    otwarteZd,
    options?.unitsPerPackage,
    options?.documentUnitMode
  );
  const otwarteZkBezRez = asFiniteNumber(line.otwarteZkBezRez);
  // Live remat dostaje ManualZdEstimateLine (doZamowieniaApi), nie surowy wiersz API.
  const doZamowieniaApi = asFiniteNumber(
    line.doZamowienia ??
      (line as { doZamowieniaApi?: unknown }).doZamowieniaApi
  );

  const dniZapasu =
    options?.dniZapasu != null && Number.isFinite(options.dniZapasu)
      ? Number(options.dniZapasu)
      : DEFAULT_DNI_ZAPASU;

  const dniOkresu =
    options?.dniOkresu != null && Number.isFinite(options.dniOkresu)
      ? Number(options.dniOkresu)
      : null;

  const salesProfile = (line as { salesProfile?: ZdSalesProfileLineMeta }).salesProfile;
  // Rzadka sprzedaż przy wygładzeniu: bez podbicia za wyprzedanie (stan 0 to norma przy zakupie pod klienta).
  const salesTrackPolicy =
    salesProfile?.smoothing && salesProfile.kind === "rare"
      ? ({ ...(options?.salesTrackPolicy ?? {}), maxTotalBoostRatio: 0 } as unknown as NonNullable<
          MapZdEstimateLineOptions["salesTrackPolicy"]
        >)
      : options?.salesTrackPolicy ?? undefined;

  const stockoutApplied = Boolean(
    (line as { stockoutAdjust?: unknown }).stockoutAdjust || (line as { stockoutFallback?: unknown }).stockoutFallback
  );
  const track = computeSalesTrackedCel({
    celZapasu,
    sprzedazOkres,
    sprzedazDziennie: sprzedazDziennieRaw,
    dostepne,
    otwarteZd: otwarteZdPieces,
    dniZapasu,
    dniOkresu,
    enabled: options?.salesTrack !== false,
    cutsEnabled: options?.salesTrackCuts !== false,
    policy: salesTrackPolicy,
    stockoutApplied,
    zapasMin: options?.zapasMin ?? 0,
    signalDniZapasu: options?.signalDniZapasu,
  });

  let celTracked = track.celTracked;
  let salesTrackDelta = track.deltaPieces;
  let salesTrackReasons: SalesTrackReason[] = [...track.reasons];
  const salesTrackConfidence = track.confidence;
  let salesTrackQtyReview = track.qtyReview;
  let salesTrackHeldExtraQty = track.heldExtraQty;
  let salesTrackAllowedExtraQty = track.allowedExtraQty;

  const hist = options?.history;
  // History cut: prawdziwe dostępne (może być ujemne). Qty liczy się osobno.
  const coverForQty = dostepne + otwarteZdPieces;
  if (
    hist &&
    options?.salesTrack !== false &&
    options?.salesTrackCuts !== false
  ) {
    const tempo = resolveSprzedazDziennie({
      sprzedazOkres,
      sprzedazDziennie: sprzedazDziennieRaw,
      dniOkresu,
      fallbackDniOkresu: resolveSignalDniZapasu(options?.signalDniZapasu, dniZapasu),
    });
    const histAdj = applyZdEstimateHistoryCuts({
      celTracked,
      celBase: celZapasu,
      sprzedazOkres,
      sprzedazDziennie: tempo,
      coverStock: coverForQty,
      dniZapasu,
      lastOrderDniZapasu: options?.signalDniZapasu,
      dniOkresu,
      lastOrderedQty: hist.lastOrderedQty,
      linkedAt: hist.linkedAt,
      // Profil 12 miesięcy ocenia skok lepiej niż porównanie z ostatnim ZD (ilość netto).
      skipSpike: salesProfile?.smoothing === true || options?.historySpikeCut === false,
    });
    if (histAdj.reasons.length > 0) {
      celTracked = histAdj.celTracked;
      salesTrackDelta = celTracked - celZapasu;
      salesTrackReasons.push(...histAdj.reasons);
      const reconciled = reconcileSalesTrackQtyMetaAfterHistory({
        celBase: celZapasu,
        celTracked,
        coverStock: coverForQty,
        confidence: salesTrackConfidence,
        reasons: salesTrackReasons,
        policy: salesTrackPolicy,
      });
      salesTrackReasons = reconciled.salesTrackReasons;
      salesTrackQtyReview = reconciled.salesTrackQtyReview;
      salesTrackHeldExtraQty = reconciled.salesTrackHeldExtraQty;
      salesTrackAllowedExtraQty = reconciled.salesTrackAllowedExtraQty;
    }
  }

  const floored = floorCelTrackedAtZapasMin(celTracked, celZapasu, options?.zapasMin);
  if (floored !== celTracked) {
    celTracked = floored;
    salesTrackDelta = celTracked - celZapasu;
  }

  const doZamowieniaReczne = computeManualOrderQty({
    celZapasu: celTracked,
    dostepne,
    otwarteZd: otwarteZdPieces,
    minStockSzt: options?.minStockSzt,
  });

  return {
    tw_Id: asFiniteNumber(line.tw_Id),
    tw_Symbol: String(line.tw_Symbol ?? "").trim() || "-",
    tw_Nazwa: String(line.tw_Nazwa ?? "").trim() || "-",
    tw_PLU: (() => {
      const raw = line.tw_PLU ?? (line as { Tw_PLU?: unknown }).Tw_PLU;
      const s = String(raw ?? "").trim();
      return s && s !== "-" ? s : null;
    })(),
    tw_IdGrupa: asOptionalInt(line.tw_IdGrupa),
    grt_Nazwa: String(line.grt_Nazwa ?? "").trim() || "-",
    tw_Stan,
    tw_StanRez,
    dostepne,
    sprzedazOkres,
    wzNiepowiazaneOkres,
    sprzedazDziennie: sprzedazDziennieRaw,
    celZapasu,
    celZapasuTracked: celTracked,
    salesTrackDelta,
    salesTrackReasons,
    salesTrackConfidence,
    salesTrackQtyReview,
    salesTrackHeldExtraQty,
    salesTrackAllowedExtraQty,
    otwarteZkBezRez,
    otwarteZkZarezerwowane: asFiniteNumber(line.otwarteZkZarezerwowane),
    otwarteZd,
    doZamowieniaApi,
    doZamowieniaReczne,
    wkladZk: Math.max(0, doZamowieniaApi - doZamowieniaReczne),
    ...(salesProfile ? { salesProfile } : {}),
    ...((line as { stockoutAdjust?: ManualZdEstimateLine["stockoutAdjust"] }).stockoutAdjust
      ? { stockoutAdjust: (line as { stockoutAdjust?: ManualZdEstimateLine["stockoutAdjust"] }).stockoutAdjust }
      : {}),
    ...((line as { demandFloor?: ManualZdEstimateLine["demandFloor"] }).demandFloor
      ? { demandFloor: (line as { demandFloor?: ManualZdEstimateLine["demandFloor"] }).demandFloor }
      : {}),
    ...((line as { demandCap?: ManualZdEstimateLine["demandCap"] }).demandCap
      ? { demandCap: (line as { demandCap?: ManualZdEstimateLine["demandCap"] }).demandCap }
      : {}),
    ...((line as { staleOpenZd?: ManualZdEstimateLine["staleOpenZd"] }).staleOpenZd
      ? { staleOpenZd: (line as { staleOpenZd?: ManualZdEstimateLine["staleOpenZd"] }).staleOpenZd }
      : {}),
    ...((line as { salesCorrections?: ManualZdEstimateLine["salesCorrections"] }).salesCorrections
      ? { salesCorrections: (line as { salesCorrections?: ManualZdEstimateLine["salesCorrections"] }).salesCorrections }
      : {}),
    ...((line as { stockoutFallback?: ManualZdEstimateLine["stockoutFallback"] }).stockoutFallback
      ? { stockoutFallback: (line as { stockoutFallback?: ManualZdEstimateLine["stockoutFallback"] }).stockoutFallback }
      : {}),
  };
}

export type ZdEstimateSoloMapOptions = {
  dniZapasu: number;
  /** Dni zwykłego zamówienia, gdy bieg jest dłuższy (pole ponad kartę, horyzont) — podbicia i skok jak przy nim. */
  signalDniZapasu?: number | null;
  zapasMin?: number | null;
  dniOkresu?: number | null;
  salesTrack?: boolean;
  salesTrackCuts?: boolean;
  historySpikeCut?: boolean;
  salesTrackPolicy?: Partial<
    typeof import("@/lib/orders/zd-estimate-sales-track").ZD_SALES_TRACK
  > | null;
  historyByTwId?: ReadonlyMap<
    number,
    { lastOrderedQty: number; linkedAt: string }
  > | null;
  packagingByTwId?: ReadonlyMap<
    number,
    {
      unitsPerPackage: number;
      documentUnitMode?: import("@/lib/orders/zd-estimate-units").ZdPackagingDocumentUnitMode | null;
    }
  > | null;
  productPairs?: readonly ZdProductPairRef[] | null;
  /** tw_Id → minimum stanów w sztukach fizycznych. */
  minStockByTwId?: ReadonlyMap<number, number> | null;
};

/**
 * Solo map 1:1 (track + history + opakowanie → cover w sztukach).
 * Pary: track/history wyłączone — merge w applyZdEstimatePairs.
 * Live refresh woła to przy zmianie opakowania, żeby celTracked nie został
 * ze starego N / trybu A↔B.
 */
export function mapZdEstimateLinesSolo(
  lines: readonly SubiektZdEstimateLine[],
  options: ZdEstimateSoloMapOptions
): ManualZdEstimateLine[] {
  const dniZapasu = Math.max(1, Math.round(options.dniZapasu));
  const historyByTwId = options.historyByTwId ?? null;
  const packagingByTwId = options.packagingByTwId ?? null;
  const minStockByTwId = options.minStockByTwId ?? null;
  const pairIndex = indexZdProductPairs(options.productPairs ?? []);

  return lines.map((line) => {
    const twId = asFiniteNumber(line.tw_Id);
    const inPair = pairIndex.has(twId);
    const hist = inPair ? null : historyByTwId?.get(twId) ?? null;
    const packRow = packagingByTwId?.get(twId);
    const packUnits = effectiveUnitsPerPackageForTwId(
      twId,
      pairIndex,
      packRow?.unitsPerPackage
    );
    const minStock = minStockByTwId?.get(twId) ?? 0;
    return mapZdEstimateLineToManual(line, {
      dniZapasu,
      signalDniZapasu: options.signalDniZapasu,
      zapasMin: options.zapasMin,
      dniOkresu: options.dniOkresu,
      salesTrack: inPair ? false : options.salesTrack,
      salesTrackCuts: inPair ? false : options.salesTrackCuts,
      historySpikeCut: options.historySpikeCut,
      salesTrackPolicy: options.salesTrackPolicy,
      history: hist,
      unitsPerPackage: packUnits,
      documentUnitMode: inPair ? "packages" : packRow?.documentUnitMode,
      minStockSzt: minStock,
    });
  });
}

/**
 * Długość okna sprzedaży (dni, włącznie): `dniOkresu` z API, inaczej z dat okna.
 * Bez tego para liczyła tempo na dniach zapasu, a pojedynczy towar na tempie z Subiekta.
 */
export function zdEstimateWindowDays(
  parametry: Pick<SubiektZdEstimateParams, "dniOkresu" | "dataOd" | "dataDo"> | null | undefined
): number | null {
  const raw = Number(parametry?.dniOkresu);
  if (parametry?.dniOkresu != null && Number.isFinite(raw) && raw > 0) return raw;
  const od = Date.parse(String(parametry?.dataOd ?? "").slice(0, 10));
  const doo = Date.parse(String(parametry?.dataDo ?? "").slice(0, 10));
  if (!Number.isFinite(od) || !Number.isFinite(doo) || doo < od) return null;
  return Math.round((doo - od) / 86_400_000) + 1;
}

/**
 * Dni zwykłego zamówienia zapisane przez silnik w parametrach wyniku (`dniZapasuSygnaly`), gdy zapas
 * podniesiono ręcznie — przeliczenia na kliencie (opakowania, pary, przywrócenie sesji) liczą tak samo.
 */
export function zdEstimateSignalDniZapasu(
  parametry: Pick<SubiektZdEstimateParams, "dniZapasuSygnaly"> | null | undefined
): number | null {
  const n = Math.round(Number(parametry?.dniZapasuSygnaly));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

export function buildManualZdEstimateResult(
  parametry: SubiektZdEstimateParams,
  lines: SubiektZdEstimateLine[],
  options?: {
    onlyManualBraki?: boolean;
    /** Domyślnie true. */
    salesTrack?: boolean;
    /** Domyślnie true. */
    salesTrackCuts?: boolean;
    /** Domyślnie true — cięcie „skok vs ostatnie ZD”. */
    historySpikeCut?: boolean;
    /** Wspólna polityka mocy boosta (presety). */
    salesTrackPolicy?: Partial<
      typeof import("@/lib/orders/zd-estimate-sales-track").ZD_SALES_TRACK
    > | null;
    /** tw_Id → ostatnie zamówienie ze snapshotu (qty w sztukach). */
    historyByTwId?: ReadonlyMap<
      number,
      { lastOrderedQty: number; linkedAt: string }
    > | null;
    /** tw_Id → sztuk / 1 jednostka ZD. */
    packagingByTwId?: ReadonlyMap<
      number,
      {
        unitsPerPackage: number;
        documentUnitMode?: import("@/lib/orders/zd-estimate-units").ZdPackagingDocumentUnitMode | null;
      }
    > | null;
    /** Pary pack↔piece. */
    productPairs?: readonly ZdProductPairRef[] | null;
    /** Składy/promocje (BOM) — przed parami. */
    productBoms?: readonly ZdProductBomRef[] | null;
    /** Partnerzy których nie udało się dociągnąć. */
    missingPartnerTwIds?: ReadonlySet<number> | null;
    /** Komponenty BOM których nie udało się dociągnąć. */
    missingBomTwIds?: ReadonlySet<number> | null;
    /** Wykluczenia (pack wykluczony → qty 0). */
    excludedTwIds?: ReadonlySet<number> | null;
    zapasMin?: number | null;
    /** tw_Id → minimum stanów w sztukach fizycznych. */
    minStockByTwId?: ReadonlyMap<number, number> | null;
  }
): ManualZdEstimateResult {
  const onlyManualBraki = options?.onlyManualBraki === true;
  const dniZapasu =
    parametry.dniZapasu != null && Number.isFinite(Number(parametry.dniZapasu))
      ? Number(parametry.dniZapasu)
      : DEFAULT_DNI_ZAPASU;
  const dniOkresu = zdEstimateWindowDays(parametry);
  const signalDniZapasu = zdEstimateSignalDniZapasu(parametry);
  // Bez opcji: z parametrów wyniku (strategia zapisuje bezSkokuZd) — przeliczenia na kliencie liczą jak serwer.
  // Tylko pojedyncze towary: pary i komplety nie mają cięcia skoku z profilu, więc zostaje im „skok vs ZD”.
  const historySpikeCut = options?.historySpikeCut ?? (parametry.bezSkokuZd === true ? false : undefined);
  const historyByTwId = options?.historyByTwId ?? null;
  const packagingByTwId = options?.packagingByTwId ?? null;
  const minStockByTwId = options?.minStockByTwId ?? null;
  const pairs = options?.productPairs ?? [];
  const boms = options?.productBoms ?? [];
  const zapasMin =
    options?.zapasMin ??
    (parametry.zapasMin != null ? Number(parametry.zapasMin) : 0);

  const mapped = mapZdEstimateLinesSolo(lines, {
    zapasMin,
    dniZapasu,
    signalDniZapasu,
    dniOkresu,
    salesTrack: options?.salesTrack,
    salesTrackCuts: options?.salesTrackCuts,
    historySpikeCut,
    salesTrackPolicy: options?.salesTrackPolicy,
    historyByTwId,
    packagingByTwId,
    productPairs: pairs,
    minStockByTwId,
  });

  const pozycjeBase = mapped.map((l) => ({
    ...l,
    pair: null as null,
    bom: null as null,
  }));

  const afterBom =
    boms.length > 0
      ? applyZdEstimateBoms(mapped, boms, {
          dniZapasu,
          signalDniZapasu,
          dniOkresu,
          zapasMin,
          salesTrack: options?.salesTrack,
          salesTrackCuts: options?.salesTrackCuts,
          salesTrackPolicy: options?.salesTrackPolicy,
          historyByTwId,
          packagingByTwId,
          productPairs: pairs,
          missingComponentTwIds: options?.missingBomTwIds,
          minStockByTwId,
        })
      : mapped.map((l) => ({ ...l, bom: null as null }));

  const withPairs =
    pairs.length > 0
      ? applyZdEstimatePairs(afterBom, pairs, {
          dniZapasu,
          signalDniZapasu,
          dniOkresu,
          zapasMin,
          salesTrack: options?.salesTrack,
          salesTrackCuts: options?.salesTrackCuts,
          salesTrackPolicy: options?.salesTrackPolicy,
          excludedTwIds: options?.excludedTwIds,
          historyByTwId,
          missingPartnerTwIds: options?.missingPartnerTwIds,
          minStockByTwId,
        })
      : afterBom.map((l) => ({ ...l, pair: null }));

  const finalized = applyBomPurchaseTargetFinalize(withPairs);

  const orderSummary = summarizeManualOrderQty(finalized);

  const pozycje = onlyManualBraki
    ? finalized.filter((p) => p.doZamowieniaReczne > 0)
    : finalized;

  pozycje.sort((a, b) => {
    if (b.doZamowieniaReczne !== a.doZamowieniaReczne) {
      return b.doZamowieniaReczne - a.doZamowieniaReczne;
    }
    return a.tw_Symbol.localeCompare(b.tw_Symbol, "pl");
  });

  return {
    parametry,
    pozycje,
    pozycjeBase,
    totalFromSubiekt: finalized.length,
    doZamowieniaCount: orderSummary.doZamowieniaCount,
    doZamowieniaSuma: orderSummary.doZamowieniaSuma,
  };
}

/**
 * Sumuje qty do zamówienia, pomijając trwale wykluczone tw_Id.
 * Używane w UI po każdej zmianie listy wykluczeń (bez ponownego API).
 */
export function summarizeManualOrderQty(
  lines: ManualZdEstimateLine[],
  excludedTwIds?: ReadonlySet<number> | readonly number[] | null
): { doZamowieniaCount: number; doZamowieniaSuma: number } {
  const excluded =
    excludedTwIds instanceof Set
      ? excludedTwIds
      : new Set(excludedTwIds ?? []);
  let doZamowieniaCount = 0;
  let doZamowieniaSuma = 0;
  for (const p of lines) {
    if (excluded.has(p.tw_Id)) continue;
    if (p.doZamowieniaReczne <= 0) continue;
    doZamowieniaCount += 1;
    doZamowieniaSuma += p.doZamowieniaReczne;
  }
  return { doZamowieniaCount, doZamowieniaSuma };
}

/** Pozycje do zamówienia / TSV — qty > 0 i poza listą wykluczeń. */
export function filterOrderableManualLines(
  lines: ManualZdEstimateLine[],
  excludedTwIds?: ReadonlySet<number> | readonly number[] | null
): ManualZdEstimateLine[] {
  const excluded =
    excludedTwIds instanceof Set
      ? excludedTwIds
      : new Set(excludedTwIds ?? []);
  return lines.filter(
    (l) => l.doZamowieniaReczne > 0 && !excluded.has(l.tw_Id)
  );
}

export type ManualLinePackagingLookup = {
  unitsPerPackage: number;
  packageLabel?: string;
  documentUnitMode?: import("@/lib/orders/zd-estimate-units").ZdPackagingDocumentUnitMode | null;
  orderMultiple?: number | null;
} | null;

/**
 * TSV do wklejenia — kolumna do_zd = co wpisać w Subiekcie
 * (jednostki opakowania, gdy ustawione).
 */
export function manualLinesToTsv(
  lines: ManualZdEstimateLine[],
  packagingByTwId?: ReadonlyMap<number, ManualLinePackagingLookup> | null
): string {
  const header = [
    "symbol",
    "nazwa",
    "do_zd",
    "szt_opakowania",
    "szt_przyjdzie",
    "szt_potrzeba",
    "stan",
    "rezerwacje",
    "dostepne",
    "sprzedaz_okres",
    "cel_zapasu",
    "cel_sledzony",
    "delta_sledzenia",
    "otwarte_zd",
    "otwarte_zk_bez_rez",
    "tw_Id",
  ].join("\t");

  // Thin Mode A/B math (bez importu packaging — cykl). Preferuj orderableLinesToTsv.
  const rows = lines.map((l) => {
    const pack = packagingByTwId?.get(l.tw_Id) ?? null;
    const units = normalizeUnitsPerPackage(pack?.unitsPerPackage);
    const mode = normalizePackagingDocumentUnitMode(pack?.documentUnitMode);
    const pieces = Math.max(0, Math.ceil(Number(l.doZamowieniaReczne) || 0));
    let zd: number;
    let arriving: number;
    if (units <= 1 || pieces <= 0) {
      zd = pieces;
      arriving = pieces;
    } else if (!isPackagingPackagesMode(mode)) {
      arriving = Math.ceil(pieces / units) * units;
      zd = arriving;
    } else {
      zd = Math.ceil(pieces / units);
      const m = normalizeOrderMultiple(pack?.orderMultiple);
      if (m >= 2 && zd > 0) {
        zd = Math.ceil(zd / m) * m;
      }
      arriving = zd * units;
    }
    return [
      l.tw_Symbol,
      l.tw_Nazwa,
      zd,
      units > 1 ? units : "",
      arriving,
      pieces,
      formatQty(l.tw_Stan),
      formatQty(l.tw_StanRez),
      formatQty(l.dostepne),
      formatQty(l.sprzedazOkres),
      formatQty(l.celZapasu),
      formatQty(l.celZapasuTracked),
      Math.abs(l.salesTrackDelta) > 1e-9 ? formatQty(l.salesTrackDelta) : "",
      formatQty(l.otwarteZd),
      formatQty(l.otwarteZkBezRez),
      l.tw_Id,
    ].join("\t");
  });
  return [header, ...rows].join("\n");
}

/** yyyy-mm-dd → yyyy-mm-dd minus N dni kalendarzowych (okno sprzedaży). */
export function salesWindowFromDniZapasu(
  dniZapasu: number,
  endDateKey: string
): { dataOd: string; dataDo: string } {
  const days = Math.max(1, Math.round(dniZapasu));
  const end = parseDateKey(endDateKey);
  const start = new Date(end);
  // Inclusive window of `days` days ending on endDateKey:
  // e.g. days=30, end=2026-08-06 → start=2026-07-08 (30 days: 08..06).
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return {
    dataOd: formatDateKey(start),
    dataDo: formatDateKey(end),
  };
}

function parseDateKey(key: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!m) throw new Error(`Niepoprawna data: ${key}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function formatDateKey(d: Date): string {
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function formatQty(n: number): string {
  if (!Number.isFinite(n)) return "-";
  if (Number.isInteger(n)) return String(n);
  return n.toLocaleString("pl-PL", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  });
}
