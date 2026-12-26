/**
 * Utworzenie ZD i oznaczenia po nim (prośby, plan dostawcy) — jedna droga dla Kreatora (`actions/zd-estimate.ts`)
 * i dla zapisu firmy AI (`firma-kreator.ts`). Bez autoryzacji: konto sprawdza wywołujący i podaje je w `user`.
 */
import { refreshStockWatchAfterOrder } from "@/lib/stock-watch/refresh-after-order";
import {
  zdAutoProposalNowInFlight,
} from "@/lib/stock-watch/worker";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";
import {
  decideZdAutoProposal,
  addZdAutoProposalFinalLines,
  fetchLatestZdAutoProposal,
  fetchZdAutoProposalById,
} from "@/lib/data/zd-auto-proposals";
import { recordZdLineDecisions, zdLineDecisionsAgainstProposal } from "@/lib/data/zd-line-decisions";
import {
  fetchZdEstimatePackaging,
} from "@/lib/data/zd-estimate-packaging";
import {
  fetchZdProductPairs,
} from "@/lib/data/zd-product-pairs";
import {
  fetchZdProductBoms,
} from "@/lib/data/zd-product-boms";
import { bomRowsToRefs } from "@/lib/orders/zd-estimate-bom";
import { processIndividualFromSummary, markStandardOrdered } from "@/lib/services/orders";
import { closeStockOutSignalsForCreatedZd } from "@/lib/orders/stock-out-signals-db";
import {
  defaultZdCreateUwagi,
  buildZdCreateApiBody,
  ensureZdCreateLinesCoverIndividualExtras,
  resolveZdCreateKhId,
  validateZdCreateClientLines,
  ZD_CREATE_MAX_LINES,
  ZD_CREATE_MAX_QTY,
} from "@/lib/orders/zd-estimate-create-zd";
import { resolveDocAfterZdCreate } from "@/lib/orders/zd-estimate-create-doc";
import {
  buildIndividualEstimateExtras,
  collectIndividualOrderIdsForZdCreate,
  composeZdCreateUwagiWithServices,
  filterPendingOrdersByIds,
  type ZdEstimatePendingIndividualOrder,
} from "@/lib/orders/zd-estimate-individual";
import { revalidatePath } from "next/cache";
import { isProcurementDraftReady } from "@/lib/orders/procurement-readiness";
import { assessRequestCompleteness } from "@/lib/orders/request-completeness";
import {
  excludeConsumedPendingOrders,
} from "@/lib/orders/zd-estimate-post-create";
import { isSupplierOrderOnDemand } from "@/lib/orders/supplier-on-demand";
import {
  dateToIso,
  resolveSupplierInterval,
} from "@/lib/orders/dates";
import { formatAutomatDay } from "@/lib/orders/zd-automat-daily";
import { isZdPlanDueForMark } from "@/lib/orders/zd-schedule-mark";
import { todayInWarsaw } from "@/lib/time/warsaw";
import {
  buildDailyPanelUndoPayload,
  type DailyPanelUndoPayload,
} from "@/lib/orders/daily-panel-undo";
import {
  captureIndividualOrdersSnapshot,
  captureScheduleSnapshot,
  buildMarkOrderedFeedback,
} from "@/lib/services/daily-panel-undo";
import {
  fetchZdEstimatePendingIndividualOrders,
  resolveIndividualExtrasWithReservationOverlap,
} from "@/lib/orders/zd-order-engine";
import {
  type ZdPackagingDocumentUnitMode,
} from "@/lib/orders/zd-estimate-packaging";
import { fetchTeethProductTwIdSet } from "@/lib/data/teeth-products";
import {
  buildPairRatioByTwId,
  buildZdEstimateSnapshotLinesFromDocChecked,
  enrichSnapshotPackagingErrorMessage,
} from "@/lib/orders/zd-estimate-snapshot-lines";
import {
  upsertZdEstimateOrderSnapshot,
  type ZdEstimateSnapshotScopeMode,
} from "@/lib/data/zd-estimate-order-snapshots";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createSubiektOrdersZd,
  resolveSubiektIssuerId,
  getSubiektOrdersZd,
} from "@/lib/subiekt/api";
import {
  resolveSubiektOrdersConfig,
  shouldPersistZdEstimateOrderSnapshots,
  requireZdEstimateSnapshotHostKind,
} from "@/lib/subiekt/config";
import {
  SubiektRequestError,
  SubiektTimeoutError,
} from "@/lib/subiekt/errors";
import {
  formatZdCreateSferaUserMessage,
  humanizeSferaCreateError,
} from "@/lib/subiekt/sfera-create-error";
import { isFulfilledZdDocumentStatus } from "@/lib/subiekt/zd-fulfillment-date";
import {
  feedbackFromException,
} from "@/lib/subiekt/feedback";
import { warsawDateKeyDaysAgo, warsawDateKeyFromIso, warsawNowParts } from "@/lib/time/warsaw";
import { fetchOwnAvailableByTwIds } from "@/lib/orders/fetch-prosba-line-stock";
import {
  buildZdOverlapReservationSources,
  overlapCapKitTwIds,
} from "@/lib/orders/zd-estimate-prosba-reservation-overlap";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZD_CREATE_OVERLAP_DEADLINE_MS = 100_000;
const ZD_CREATE_OVERLAP_CACHE_MAX_AGE_MS = 15 * 60_000;
const ZD_CREATE_KIT_STOCK_BUDGET_MS = 20_000;

/** Konto, którym podpisane jest ZD i oznaczenia. */
export type ZdCreateUser = { id: string; email: string };

export type ZdEstimateLinkLineMeta = {
  twId: number;
  celAtLink?: number | null;
  deltaAtLink?: number | null;
};

export function requireSnapshotScopeMode(
  scopeMode: ZdEstimateSnapshotScopeMode | null | undefined,
  input: { grtId?: number | null; cechaId?: number | null }
):
  | {
      ok: true;
      scopeMode: ZdEstimateSnapshotScopeMode;
      grtId: number | null;
      cechaId: number | null;
    }
  | { ok: false; message: string } {
  if (scopeMode !== "grupa" && scopeMode !== "cecha") {
    return {
      ok: false,
      message: "Zapis historii wymaga zakresu (grupa albo cecha).",
    };
  }
  if (scopeMode === "grupa") {
    const grtId =
      input.grtId != null && Number.isFinite(Number(input.grtId))
        ? Math.trunc(Number(input.grtId))
        : 0;
    if (!(grtId > 0)) {
      return { ok: false, message: "Brak grt_Id dla zakresu grupy." };
    }
    return { ok: true, scopeMode, grtId, cechaId: null };
  }
  const cechaId =
    input.cechaId != null && Number.isFinite(Number(input.cechaId))
      ? Math.trunc(Number(input.cechaId))
      : 0;
  if (!(cechaId > 0)) {
    return { ok: false, message: "Brak cecha_id dla zakresu cechy." };
  }
  return { ok: true, scopeMode, grtId: null, cechaId };
}

async function resolveSupplierKhForCreateFromDb(
  supplierId: string
): Promise<
  | {
      ok: true;
      khId: number;
      usedAlias: boolean;
      supplierName: string;
    }
  | { ok: false; message: string }
> {
  const id = String(supplierId ?? "").trim();
  if (!id) {
    return { ok: false, message: "Brak identyfikatora dostawcy." };
  }
  const supabase = createAdminClient();
  const { data: supplier, error } = await supabase
    .from("suppliers")
    .select("id, name, subiekt_kh_id")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    return { ok: false, message: error.message };
  }
  if (!supplier) {
    return { ok: false, message: "Nie znaleziono dostawcy w OnTime." };
  }
  const { data: aliases } = await supabase
    .from("supplier_subiekt_kh_aliases")
    .select("subiekt_kh_id")
    .eq("supplier_id", id);
  const additional = (aliases ?? [])
    .map((r) => Math.trunc(Number((r as { subiekt_kh_id: number }).subiekt_kh_id)))
    .filter((n) => n > 0);
  return resolveZdCreateKhId({
    supplierName: String((supplier as { name: string }).name ?? ""),
    primaryKhId: (supplier as { subiekt_kh_id: number | null }).subiekt_kh_id,
    additionalKhIds: additional,
  });
}

function mapZdCreateSubiektError(e: unknown): {
  code: "timeout" | "validation" | "sfera" | "network" | "error";
  title?: string;
  message: string;
} {
  if (e instanceof SubiektTimeoutError) {
    return {
      code: "timeout",
      title: "Timeout Sfery",
      message:
        "Timeout przy tworzeniu ZD (Sfera). Sprawdź w Subiekcie, czy dokument powstał - nie twórz ponownie w ciemno.",
    };
  }
  if (e instanceof SubiektRequestError) {
    let parsed: {
      error?: string;
      message?: string;
      detail?: string;
      description?: string;
      code?: string;
    } | null = null;
    try {
      parsed = JSON.parse(e.bodySnippet) as {
        error?: string;
        message?: string;
        detail?: string;
        description?: string;
        code?: string;
      };
    } catch {
      const codeM = e.bodySnippet.match(/"code"\s*:\s*"([^"]+)"/);
      const errM = e.bodySnippet.match(
        /"(?:error|message|detail)"\s*:\s*"((?:\\.|[^"\\])*)"/
      );
      if (codeM || errM) {
        parsed = {
          code: codeM?.[1],
          error: errM?.[1]?.replace(/\\"/g, '"'),
        };
      }
    }
    const apiCode = String(parsed?.code ?? "").trim();
    const apiError = String(
      parsed?.error ??
        parsed?.message ??
        parsed?.detail ??
        parsed?.description ??
        ""
    ).trim();
    // Pełny blob (JSON + pola) — HRESULT bywa w body, a nie w `error`.
    const errorBlob = [apiError, e.bodySnippet, e.message]
      .filter(Boolean)
      .join("\n");
    if (apiCode === "validation_error" || e.status === 400) {
      const formatted = formatZdCreateSferaUserMessage(errorBlob);
      // Walidacja zwykle bez HRESULT — zostaw apiError, chyba że to jednak Sfera.
      if (/HRESULT|0x[0-9a-fA-F]{8}/i.test(errorBlob)) {
        return {
          code: "sfera",
          title: formatted.title,
          message: formatted.message,
        };
      }
      return {
        code: "validation",
        title: "Błąd walidacji",
        message: apiError || errorBlob || e.message,
      };
    }

    // Timeout po stronie ORDERS (504 / SQL „limit czasu”) — ZD mógł powstać,
    // więc code "timeout" (UI szuka świeżego ZD zamiast zachęcać do ponowienia).
    if (
      e.status === 504 ||
      humanizeSferaCreateError(errorBlob)?.kind === "timeout"
    ) {
      return {
        code: "timeout",
        title: "Timeout Sfery",
        message:
          "Timeout przy tworzeniu ZD (Sfera). Sprawdź w Subiekcie, czy dokument powstał - nie twórz ponownie w ciemno.",
      };
    }

    // Zawsze humanizuj odpowiedzi create ZD (licencja / COM / myląca wskazówka SQL).
    const formatted = formatZdCreateSferaUserMessage(errorBlob);
    const isSferaStatus =
      apiCode === "sfera_not_configured" ||
      apiCode === "sfera_error" ||
      e.status === 503 ||
      e.status === 409 ||
      /HRESULT|0x[0-9a-fA-F]{8}|InsERT|Sfera/i.test(errorBlob);
    return {
      code: isSferaStatus ? "sfera" : "error",
      title: formatted.title,
      message: formatted.message,
    };
  }
  const feedback = feedbackFromException(e);
  const blob =
    e instanceof Error ? `${e.message}\n${String(e)}` : String(e ?? "");
  if (/HRESULT|0x[0-9a-fA-F]{8}|InsERT/i.test(blob)) {
    const formatted = formatZdCreateSferaUserMessage(blob);
    return {
      code: "sfera",
      title: formatted.title,
      message: formatted.message,
    };
  }
  return {
    code: "network",
    title: feedback.title,
    message: feedback.message || (userFacingErrorText(e, "Błąd Subiekta.")),
  };
}

/**
 * ZD utworzone dla dostawcy z czekającą propozycją automatu = akceptacja tej propozycji;
 * linie ZD zapisane obok propozycji (raport: co zmieniłeś). Błąd tylko w logu — ZD już jest.
 */
async function acceptPendingAutoProposal(input: {
  supplierId: string;
  dokId: number;
  createLines: ReadonlyArray<{ twId: number; ilosc: number }>;
  userId: string;
  /**
   * ZD z panelu „Sprawdź i wyślij”: ta konkretna propozycja (zajęta blokadą tworzenia), nie najnowsza —
   * w międzyczasie mogła powstać nowsza, a zatwierdzona jest ta, którą człowiek oglądał.
   */
  proposalId?: string | null;
}): Promise<string | null> {
  // Zwraca id propozycji tego dostawcy, do której ZD się odnosi (dziennik decyzji) — null, gdy żadnej.
  if (!UUID_RE.test(input.supplierId)) return null;
  try {
    const latest = input.proposalId
      ? await fetchZdAutoProposalById(input.proposalId)
      : await fetchLatestZdAutoProposal(input.supplierId);
    if (latest && latest.supplierId !== input.supplierId) return null;
    if (!latest) return null;
    const finalLines: Record<string, number> = {};
    for (const l of input.createLines) finalLines[String(l.twId)] = (finalLines[String(l.twId)] ?? 0) + l.ilosc;
    if (latest.status === "accepted") {
      // Zamówienie podzielone na kilka ZD tego samego dnia (Warszawa): raport różnic liczy wszystkie.
      if (
        latest.dokId !== input.dokId &&
        latest.decidedAt &&
        warsawDateKeyFromIso(latest.decidedAt) === warsawDateKeyDaysAgo(0)
      ) {
        await addZdAutoProposalFinalLines({ id: latest.id, supplierId: input.supplierId, finalLines });
        return latest.id;
      }
      return null;
    }
    // Odłożona (minimum) też: ZD z Kreatora to świadoma decyzja „mimo to”.
    if (latest.status !== "pending" && latest.status !== "deferred") return null;
    await decideZdAutoProposal({
      id: latest.id,
      supplierId: input.supplierId,
      status: "accepted",
      note: null,
      decidedBy: input.userId,
      dokId: input.dokId,
      finalLines,
    });
    return latest.id;
  } catch (e) {
    console.warn("[zd-auto-proposal] akceptacja po ZD", input.supplierId.replace(/[\r\n]/g, ""), e);
    return null;
  }
}

export type ZdEstimateCreateZdResult =
  | {
      ok: true;
      dokId: number;
      dokNrPelny: string;
      lineCount: number;
      snapshotOk: boolean;
      snapshotMessage?: string;
      createdLines: Array<{ twId: number; ilosc: number }>;
      bumped: Array<{
        twId: number;
        from: number;
        to: number;
        extraPieces: number;
      }>;
      composedUwagi?: string | null;
      omittedServiceCount?: number;
      teethServiceCount?: number;
      includedServiceOrderIds?: string[];
      /** Catalog IDs zaakceptowane przez serwer (Nowe + extras). */
      acceptedCatalogOrderIds?: string[];
      /** Zgłoszenia „brak na stanie” na towary z tego ZD — zamknięte automatycznie. */
      stockOutClosedCount?: number;
    }
  | {
      ok: false;
      code: "timeout" | "validation" | "sfera" | "network" | "error";
      message: string;
      /** Krótki nagłówek Alert (np. zajęta licencja Sfery). */
      title?: string;
      /** Przy timeout — kh do wyszukania świeżego ZD. */
      supplierKhId?: number;
    };

export async function createZdFromEstimate(input: {
  supplierId: string;
  uwagi?: string | null;
  scopeMode?: ZdEstimateSnapshotScopeMode | null;
  grtId?: number | null;
  cechaId?: number | null;
  lines: Array<{
    twId: number;
    ilosc: number;
    symbol?: string | null;
    plu?: string | null;
    /** Jednostki ZD z silnika przed ręczną zmianą — dziennik decyzji (mig. 203). */
    proposedUnits?: number | null;
    /** Mnożnik pamięci korekt zawarty w `proposedUnits`. */
    patternFactor?: number | null;
    nazwa?: string | null;
  }>;
  /** Linie z propozycją silnika zdjęte z listy — dziennik decyzji. */
  droppedLines?: Array<{
    twId: number;
    symbol?: string | null;
    nazwa?: string | null;
    proposedUnits: number;
    patternFactor?: number | null;
  }> | null;
  lineMeta?: ZdEstimateLinkLineMeta[] | null;
  /**
   * Wymagane przy ORDERS live (:5080) — serwer odrzuci create bez tego.
   * Checkbox w UI musi być zaznaczony.
   */
  confirmLiveCreate?: boolean;
  /**
   * OrderIds próśb katalogowych (extras na tw z payloadu).
   * Serwer weryfikuje przynależność do dostawcy + Nowe.
   */
  individualCatalogOrderIds?: string[] | null;
  /**
   * OrderIds usług do uwag (Główne jest decyzją w panelu po create).
   * Serwer dokłada blok usług do uwag (nie zależy od edycji tekstu).
   */
  individualServiceOrderIds?: string[] | null;
  /**
   * Prośby już pokryte wcześniejszym Create w tej sesji (status Nowe).
   * Serwer pomija je przy extras / bump qty — bez tego drugi Create doliczy je drugi raz.
   */
  consumedOrderIds?: string[] | null;
  /** @deprecated użyj catalog + service; łączona lista nadal akceptowana. */
  individualOrderIds?: string[] | null;
  /**
   * Zamówienie zatwierdzone co do sztuki (firma AI): ilości idą na ZD bez podbijania pod prośby (Kreator pokazał je już
   * z prośbami i wolnym stanem), a znak musi zostać w uwagach, bo po nim szuka się dokumentu po zerwanym połączeniu.
   */
  exact?: { mark: string } | null;
  /** Panel propozycji automatu: ZD zatwierdza tę propozycję (nie najnowszą dostawcy). */
  autoProposalId?: string | null;
}, user: ZdCreateUser): Promise<ZdEstimateCreateZdResult> {
  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    return { ok: false, code: "error", message: orders.message };
  }

  const t0 = performance.now();
  let msPendingOrders = 0;
  let msProductSettings = 0;
  let msOverlap = 0;
  let msSferaCreate = 0;
  let msDocResolve = 0;
  let msSnapshot = 0;
  let overlapCandidateCount = 0;
  let overlapTwFetched: number[] = [];
  let overlapTwSkipped: number[] = [];

  const persistSnapshots = shouldPersistZdEstimateOrderSnapshots(
    orders.config.baseUrl
  );
  const hostKind = requireZdEstimateSnapshotHostKind(orders.config.baseUrl);
  const ordersIsLive = hostKind === "live";

  if (ordersIsLive && input.confirmLiveCreate !== true) {
    return {
      ok: false,
      code: "validation",
      message:
        "Create na LIVE (:5080, aktualna baza) wymaga jawnego potwierdzenia (confirmLiveCreate).",
    };
  }

  console.info("[zd-estimate:create]", {
    hostKind,
    ordersBaseUrl: orders.config.baseUrl,
    ordersIsLive,
    userId: user.id,
    supplierId: input.supplierId,
    scopeMode: input.scopeMode ?? null,
    grtId: input.grtId ?? null,
    cechaId: input.cechaId ?? null,
    lineCount: Array.isArray(input.lines) ? input.lines.length : 0,
    persistSnapshots,
  });

  const khRes = await resolveSupplierKhForCreateFromDb(input.supplierId);
  if (!khRes.ok) {
    return { ok: false, code: "validation", message: khRes.message };
  }

  const linesCheck = validateZdCreateClientLines(input.lines);
  if (!linesCheck.ok) {
    return { ok: false, code: "validation", message: linesCheck.message };
  }

  const scopeRes = requireSnapshotScopeMode(input.scopeMode, {
    grtId: input.grtId,
    cechaId: input.cechaId,
  });
  if (!scopeRes.ok) {
    return { ok: false, code: "validation", message: scopeRes.message };
  }

  const createdTwIds = new Set(linesCheck.lines.map((l) => l.twId));
  const catalogFromClient = [...(input.individualCatalogOrderIds ?? [])];
  const serviceFromClient = [...(input.individualServiceOrderIds ?? [])];
  const legacyFromClient = [...(input.individualOrderIds ?? [])];
  const hasSplitHints =
    catalogFromClient.length > 0 || serviceFromClient.length > 0;

  let pendingForSupplier: ZdEstimatePendingIndividualOrder[] = [];
  try {
    const tPending = performance.now();
    const pendingRes = await fetchZdEstimatePendingIndividualOrders(
      input.supplierId
    );
    msPendingOrders = Math.round(performance.now() - tPending);
    pendingForSupplier = pendingRes.orders;
    if (pendingRes.truncated) {
      return {
        ok: false,
        code: "validation",
        message:
          "Zbyt wiele wiszących próśb u dostawcy (>500). Odznacz część w panelu Dziś, potem utwórz ZD.",
      };
    }
  } catch (e) {
    return {
      ok: false,
      code: "validation",
      message:
        e instanceof Error
          ? `Nie udało się zweryfikować próśb przed create: ${e.message}`
          : "Nie udało się zweryfikować próśb przed create.",
    };
  }
  const pendingForExtras = excludeConsumedPendingOrders(
    pendingForSupplier,
    input.consumedOrderIds
  );
  const pendingById = new Map(pendingForExtras.map((o) => [o.id, o]));

  let pairsForExtras: Awaited<ReturnType<typeof fetchZdProductPairs>> = [];
  let bomsForExtras: Awaited<ReturnType<typeof fetchZdProductBoms>> = [];
  let teethForExtras: Set<number>;
  let packagingForCreate: Awaited<
    ReturnType<typeof fetchZdEstimatePackaging>
  > = [];
  try {
    const tSettings = performance.now();
    ;[pairsForExtras, bomsForExtras, teethForExtras, packagingForCreate] =
      await Promise.all([
        fetchZdProductPairs(),
        fetchZdProductBoms(),
        fetchTeethProductTwIdSet(),
        fetchZdEstimatePackaging(),
      ]);
    msProductSettings = Math.round(performance.now() - tSettings);
  } catch (e) {
    return {
      ok: false,
      code: "validation",
      message:
        e instanceof Error
          ? `Nie udało się wczytać ustawień produktów przed create: ${e.message}`
          : "Nie udało się wczytać ustawień produktów przed create.",
    };
  }

  const stubLines = linesCheck.lines.map((l) => ({
    tw_Id: l.twId,
    tw_Symbol: String(l.symbol ?? "").trim(),
  }));
  const mikranByTw = new Map<number, string>();
  for (const l of linesCheck.lines) {
    const plu = String(l.plu ?? "").trim();
    if (l.twId > 0 && plu) mikranByTw.set(l.twId, plu);
  }
  const extrasBundle = buildIndividualEstimateExtras({
    orders: pendingForExtras,
    lines: stubLines,
    pairs: pairsForExtras,
    boms: bomRowsToRefs(bomsForExtras),
    teethTwIds: teethForExtras,
    mikranByTw,
  });
  const validCatalogIds = new Set(
    collectIndividualOrderIdsForZdCreate({
      byTwId: extrasBundle.byTwId,
      createdTwIds,
      serviceOrderIds: [],
    })
  );

  const unitsPerPackageByTwId = new Map<number, number>();
  const packagingModeByTwId = new Map<number, ZdPackagingDocumentUnitMode>();
  const orderMultipleByTwId = new Map<number, number>();
  for (const row of packagingForCreate) {
    unitsPerPackageByTwId.set(row.subiektTwId, row.unitsPerPackage);
    packagingModeByTwId.set(row.subiektTwId, row.documentUnitMode);
    if (row.orderMultiple != null && row.orderMultiple >= 2) {
      orderMultipleByTwId.set(row.subiektTwId, row.orderMultiple);
    }
  }
  for (const pair of pairsForExtras) {
    unitsPerPackageByTwId.set(pair.packTwId, pair.unitsPerPack);
    packagingModeByTwId.set(pair.packTwId, "packages");
    // orderMultiple z wiersza packaging (jeśli był) zostaje z pętli powyżej
  }

  // Dedupe prośba↔rez. ZK przed ensureCover — inaczej serwer podbija qty z powrotem.
  // coverLines: fetch ZK tylko gdy ilosc < minZd(raw); scoped extras bez zmian.
  const tOverlap = performance.now();
  // Stan kart „Składamy” bez pokrycia — jak dostepneByTw w Policz; bez niego limit rezerwacji
  // zestawu wynosi 0 i ZD dostaje prośbę drugi raz. Pojedynczy brak odpowiedzi = limit 0 (jak dotąd).
  // Tylko zestawy będące źródłem rezerwacji linii tego ZD — bomsForExtras to wszystkie BOM-y
  // w bazie, a każda karta to osobne zapytanie do Subiekta.
  const capKits = new Set(overlapCapKitTwIds(bomsForExtras));
  const relevantCapKits = new Set<number>();
  if (capKits.size) {
    const draftSources = buildZdOverlapReservationSources({
      pairs: pairsForExtras,
      boms: bomRowsToRefs(bomsForExtras),
    });
    for (const tw of createdTwIds) {
      for (const src of draftSources.get(tw) ?? []) {
        if (capKits.has(src.twId)) relevantCapKits.add(src.twId);
      }
    }
  }
  let kitStockTimer: ReturnType<typeof setTimeout> | undefined;
  const kitDostepneByTw = relevantCapKits.size
    ? await Promise.race([
        fetchOwnAvailableByTwIds([...relevantCapKits]).catch(() => new Map<number, number>()),
        new Promise<null>((resolve) => {
          kitStockTimer = setTimeout(() => resolve(null), ZD_CREATE_KIT_STOCK_BUDGET_MS);
        }),
      ]).finally(() => clearTimeout(kitStockTimer))
    : new Map<number, number>();
  // Timeout całości ≠ pojedynczy brak: cicho zerowy limit dla wszystkich zestawów
  // zdublowałby prośby na ZD — traktujemy jak nierozstrzygnięty overlap.
  const overlapForCreate = kitDostepneByTw
    ? await resolveIndividualExtrasWithReservationOverlap({
        byTwId: extrasBundle.byTwId,
        twIdsFilter: createdTwIds,
        coverLines: linesCheck.lines,
        unitsPerPackageByTwId,
        packagingModeByTwId,
        reservationSources: buildZdOverlapReservationSources({
          pairs: pairsForExtras,
          boms: bomRowsToRefs(bomsForExtras),
          dostepneByTw: kitDostepneByTw,
        }),
        fetchOpts: {
          cacheMaxAgeMs: ZD_CREATE_OVERLAP_CACHE_MAX_AGE_MS,
          // Liczone od startu akcji: zapis ZD (do 180 s) musi się jeszcze zmieścić w limicie proxy.
          deadlineAt: Date.now() + Math.max(0, ZD_CREATE_OVERLAP_DEADLINE_MS - (performance.now() - t0)),
        },
      })
    : null;
  if (!overlapForCreate) {
    console.warn("[zd-estimate:create:kit-stock-timeout]", {
      supplierId: input.supplierId,
      khId: khRes.khId,
      kitCount: relevantCapKits.size,
    });
  }
  msOverlap = Math.round(performance.now() - tOverlap);
  overlapCandidateCount = overlapForCreate?.candidateTwIds.length ?? 0;
  overlapTwFetched = overlapForCreate?.overlapTwFetched ?? [];
  overlapTwSkipped = overlapForCreate?.overlapTwSkipped ?? [];

  // Fail-open raw extras przy błędzie ZK → ensureCover mógłby over-bumpnąć vs UI.
  if (!overlapForCreate?.resolved) {
    console.warn("[zd-estimate:create:fail]", {
      hostKind,
      ordersBaseUrl: orders.config.baseUrl,
      userId: user.id,
      supplierId: input.supplierId,
      khId: khRes.khId,
      code: "validation",
      message: "overlap_unresolved",
      msPendingOrders,
      msProductSettings,
      msOverlap,
      msTotal: Math.round(performance.now() - t0),
      overlapCandidateCount,
      overlapTwFetched: overlapTwFetched.length,
      overlapTwSkipped: overlapTwSkipped.length,
    });
    return {
      ok: false,
      code: "validation",
      message:
        "Nie udało się zweryfikować rezerwacji ZK względem próśb. Odśwież Policz i spróbuj ponownie utworzyć ZD.",
    };
  }

  const extraPiecesByTwId = new Map<number, number>();
  for (const [tw, qty] of overlapForCreate.adjustedExtraByTwId) {
    if (qty > 0 && createdTwIds.has(tw)) {
      extraPiecesByTwId.set(tw, qty);
    }
  }
  const coveredLines = ensureZdCreateLinesCoverIndividualExtras({
    lines: linesCheck.lines,
    extraPiecesByTwId: input.exact ? null : extraPiecesByTwId,
    unitsPerPackageByTwId,
    packagingModeByTwId,
    orderMultipleByTwId,
  });
  const createLines = coveredLines.lines;

  const normalizeIds = (ids: string[]) =>
    [
      ...new Set(
        filterPendingOrdersByIds(
          pendingForSupplier,
          ids.map((id) => String(id ?? "").trim()).filter(Boolean)
        ).map((o) => o.id)
      ),
    ];

  let catalogIds: string[];
  let serviceIds: string[];
  if (hasSplitHints) {
    catalogIds = normalizeIds(catalogFromClient).filter((id) =>
      validCatalogIds.has(id)
    );
    serviceIds = normalizeIds(serviceFromClient).filter(
      (id) => !catalogIds.includes(id)
    );
  } else {
    const legacy = normalizeIds(legacyFromClient);
    catalogIds = legacy.filter((id) => validCatalogIds.has(id));
    serviceIds = legacy.filter((id) => !catalogIds.includes(id));
  }

  // Uwagi z pełnej listy usług wskazanej przez klienta (Główne jest decyzją po create).
  const serviceIdsForUwagi = [...serviceIds];

  const serviceLinesForUwagi = extrasBundle.serviceLines
    .map((line) => ({
      ...line,
      requests: line.requests.filter((r) =>
        serviceIdsForUwagi.includes(r.orderId)
      ),
    }))
    .filter((line) => line.requests.length > 0);

  // Dołóż serviceIds spoza extrasBundle.serviceLines (np. prośba na wykluczonej
  // pozycji, którą klient świadomie wrzuca do uwag).
  const coveredService = new Set(
    serviceLinesForUwagi.flatMap((l) => l.requests.map((r) => r.orderId))
  );
  for (const id of serviceIdsForUwagi) {
    if (coveredService.has(id)) continue;
    const o = pendingById.get(id);
    if (!o) continue;
    serviceLinesForUwagi.push({
      key: `svc:${o.id}`,
      label: `Usługa jednorazowa: ${o.symbol ?? o.products}`,
      qty: o.qty,
      reason: "no_subiekt",
      requests: [
        {
          orderId: o.id,
          salesPersonId: o.salesPersonId,
          salesPersonName: o.salesPersonName,
          qty: o.qty,
          products: o.products,
          symbol: o.symbol,
          mikranCode: o.mikranCode,
          requestNote: o.requestNote,
        },
      ],
    });
  }

  const baseUwagi =
    (input.uwagi ?? "").trim() ||
    defaultZdCreateUwagi({
      scopeMode: scopeRes.scopeMode,
      scopeLabel:
        scopeRes.scopeMode === "grupa"
          ? scopeRes.grtId != null
            ? String(scopeRes.grtId)
            : null
          : scopeRes.cechaId != null
            ? String(scopeRes.cechaId)
            : null,
      dateKey: warsawNowParts().dateKey,
    });
  const composedUwagi = composeZdCreateUwagiWithServices({
    baseUwagi,
    serviceLines: serviceLinesForUwagi,
    prioritizeServices: true,
  });

  if (input.exact && !composedUwagi.uwagi.includes(input.exact.mark)) {
    return { ok: false, code: "validation", message: "Uwagi ZD są za długie: znak zamówienia się nie zmieścił." };
  }

  // „Wystawił” = osoba zalogowana w OnTime, nie domyślny operator API (dotąd zawsze ta sama osoba).
  const personelId = await resolveSubiektIssuerId(user.email).catch((e: unknown) => {
    console.warn("[zd-estimate:create:issuer]", { userId: user.id, message: e instanceof Error ? e.message : String(e) });
    return null;
  });
  if (personelId == null) {
    console.warn("[zd-estimate:create:issuer]", { userId: user.id, email: user.email, message: "Brak użytkownika Subiekta dla konta" });
  }
  const body = buildZdCreateApiBody({
    kontrahentId: khRes.khId,
    uwagi: composedUwagi.uwagi,
    lines: createLines,
    personelId,
  });

  let dokId = 0;
  let createdDoc: Awaited<ReturnType<typeof createSubiektOrdersZd>>;
  const tCreate = performance.now();
  try {
    createdDoc = await createSubiektOrdersZd(body);
    // ZD jest już w Subiekcie (otwarte ZD) — analiza Braki tego dostawcy po odpowiedzi.
    refreshStockWatchAfterOrder([input.supplierId]);
    msSferaCreate = Math.round(performance.now() - tCreate);
    dokId = Math.trunc(Number(createdDoc.dok_Id));
    if (!(dokId > 0)) {
      console.warn("[zd-estimate:create:fail]", {
        hostKind,
        ordersBaseUrl: orders.config.baseUrl,
        userId: user.id,
        supplierId: input.supplierId,
        khId: khRes.khId,
        code: "error",
        message: "Subiekt nie zwrócił dok_Id po utworzeniu ZD.",
        msPendingOrders,
        msProductSettings,
        msOverlap,
        msSferaCreate,
        msTotal: Math.round(performance.now() - t0),
        overlapCandidateCount,
        overlapTwFetched: overlapTwFetched.length,
        overlapTwSkipped: overlapTwSkipped.length,
      });
      return {
        ok: false,
        code: "error",
        message: "Subiekt nie zwrócił dok_Id po utworzeniu ZD.",
      };
    }
    console.info("[zd-estimate:create:ok]", {
      hostKind,
      ordersBaseUrl: orders.config.baseUrl,
      dokId,
      dokNrPelny: createdDoc.dok_NrPelny ?? null,
      userId: user.id,
      supplierId: input.supplierId,
      khId: khRes.khId,
      lineCount: createLines.length,
      msSferaCreate,
      msOverlap,
      overlapTwFetched: overlapTwFetched.length,
      overlapTwSkipped: overlapTwSkipped.length,
    });
  } catch (e) {
    msSferaCreate = Math.round(performance.now() - tCreate);
    const mapped = mapZdCreateSubiektError(e);
    console.warn("[zd-estimate:create:fail]", {
      hostKind,
      ordersBaseUrl: orders.config.baseUrl,
      userId: user.id,
      supplierId: input.supplierId,
      khId: khRes.khId,
      code: mapped.code,
      message: mapped.message,
      msPendingOrders,
      msProductSettings,
      msOverlap,
      msSferaCreate,
      msTotal: Math.round(performance.now() - t0),
      overlapCandidateCount,
      overlapTwFetched: overlapTwFetched.length,
      overlapTwSkipped: overlapTwSkipped.length,
    });
    return {
      ok: false,
      code: mapped.code,
      message: mapped.message,
      title: mapped.title,
      supplierKhId: mapped.code === "timeout" ? khRes.khId : undefined,
    };
  }

  const teethServiceOrderIds = new Set(
    serviceLinesForUwagi
      .filter((l) => l.reason === "teeth")
      .flatMap((l) => l.requests.map((r) => r.orderId))
  );

  const logCreateDone = (extra: Record<string, unknown>) => {
    console.info("[zd-estimate:create:done]", {
      hostKind,
      ordersBaseUrl: orders.config.baseUrl,
      dokId,
      userId: user.id,
      supplierId: input.supplierId,
      khId: khRes.khId,
      lineCount: createLines.length,
      persistSnapshots,
      overlapCandidateCount,
      overlapTwFetched: overlapTwFetched.length,
      overlapTwSkipped: overlapTwSkipped.length,
      msPendingOrders,
      msProductSettings,
      msOverlap,
      msSferaCreate,
      msDocResolve,
      msSnapshot,
      msTotal: Math.round(performance.now() - t0),
      ...extra,
    });
  };

  // ZD już jest w Subiekcie: zgłoszenia braku na te towary zamykamy od razu (błąd nie psuje wyniku Create).
  const withCreate = async <T extends Record<string, unknown>>(base: T) => ({
    ...base,
    stockOutClosedCount: (
      await closeStockOutSignalsForCreatedZd({
        twIds: createLines.map((l) => l.twId),
        dokNr: typeof base.dokNrPelny === "string" ? base.dokNrPelny : `ZD/${dokId}`,
        supplierId: input.supplierId,
        actorEmail: user.email,
      }).catch((e) => {
        console.warn("[zd-estimate:create] zamknięcie zgłoszeń braku", e);
        return [];
      })
    ).length,
    createdLines: createLines.map((l) => ({ twId: l.twId, ilosc: l.ilosc })),
    bumped: coveredLines.bumped,
    composedUwagi: composedUwagi.uwagi,
    omittedServiceCount: composedUwagi.omittedServiceCount,
    teethServiceCount: teethServiceOrderIds.size,
    includedServiceOrderIds: composedUwagi.includedServiceOrderIds,
    acceptedCatalogOrderIds: catalogIds,
  });

  const autoProposalId = typeof input.autoProposalId === "string" && UUID_RE.test(input.autoProposalId) ? input.autoProposalId : null;
  const acceptInput = { supplierId: input.supplierId, dokId, createLines, userId: user.id, proposalId: autoProposalId };
  // Id propozycji tylko po sprawdzeniu, że należy do tego dostawcy (dziennik decyzji).
  const acceptedProposalId = await acceptPendingAutoProposal(acceptInput);
  // „Przygotuj teraz” w toku: propozycja powstanie po tym ZD — to ZD na nią odpowiada (Kreator, nie panel propozycji).
  const proposalRun = autoProposalId ? null : zdAutoProposalNowInFlight(input.supplierId);
  if (proposalRun) void proposalRun.then(() => acceptPendingAutoProposal(acceptInput), () => undefined);

  let dokNrPelny = `ZD/${dokId}`;
  let docSource: "create" | "reget" | null = null;
  let didReget = false;
  try {
    const tDoc = performance.now();
    const resolved = await resolveDocAfterZdCreate({
      created: createdDoc,
      dokId,
      createLines: createLines.map((l) => ({ twId: l.twId, ilosc: l.ilosc })),
      persistSnapshots,
      getById: getSubiektOrdersZd,
    });
    msDocResolve = Math.round(performance.now() - tDoc);
    const doc = resolved.doc;
    dokNrPelny = resolved.dokNrPelny;
    docSource = resolved.source;
    didReget = resolved.didReget;

    // Dziennik decyzji per linia (co proponował silnik vs co poszło na ZD, także zdjęte) — błąd tylko w logu,
    // także błąd kształtu wejścia (ZD już istnieje; snapshot historii nie może na tym ucierpieć).
    try {
      const factorOf = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= 100 ? Number(v) : null);
      const unitsOf = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(ZD_CREATE_MAX_QTY, Math.max(0, Number(v))) : null);
      const twOk = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0 && Number(v) < 2 ** 31;
      const proposedByTw = new Map<
        number,
        { proposed: number | null; symbol: string | null; nazwa: string | null; pattern: number | null }
      >();
      for (const l of input.lines) {
        proposedByTw.set(Math.trunc(l.twId), {
          proposed: l.proposedUnits == null ? null : unitsOf(l.proposedUnits),
          symbol: typeof l.symbol === "string" ? l.symbol : null,
          nazwa: typeof l.nazwa === "string" ? l.nazwa : null,
          pattern: factorOf(l.patternFactor),
        });
      }
      const dropped = Array.isArray(input.droppedLines) ? input.droppedLines.slice(0, ZD_CREATE_MAX_LINES) : [];
      const decisionLines = [
        ...createLines.map((l) => {
          const p = proposedByTw.get(Math.trunc(l.twId));
          return {
            twId: l.twId,
            symbol: p?.symbol ?? null,
            nazwa: p?.nazwa ?? null,
            proposedUnits: p?.proposed ?? null,
            finalUnits: l.ilosc,
            patternFactor: p?.pattern ?? null,
          };
        }),
        ...dropped
          .filter((d) => d && typeof d === "object" && twOk(d.twId) && (unitsOf(d.proposedUnits) ?? 0) > 0)
          .map((d) => ({
            twId: Math.trunc(Number(d.twId)),
            symbol: typeof d.symbol === "string" ? d.symbol : null,
            nazwa: typeof d.nazwa === "string" ? d.nazwa : null,
            proposedUnits: unitsOf(d.proposedUnits) ?? 0,
            finalUnits: 0,
            patternFactor: factorOf(d.patternFactor),
          })),
      ];
      // ZD z Kreatora przyjęło propozycję automatu (nie panel propozycji): propozycją jest lista automatu,
      // inaczej dziennik i pamięć korekt nie widzą, ile automat się pomylił. Tylko gdy propozycja wskazuje
      // to ZD (zamówienie dzielone na kilka ZD dokłada linie do już przyjętej — wtedy jak dotąd).
      const decisionLinesFor = async () => {
        if (!acceptedProposalId || autoProposalId) return decisionLines;
        const p = await fetchZdAutoProposalById(acceptedProposalId).catch(() => null);
        if (!p || p.supplierId !== input.supplierId || p.dokId !== dokId || !p.lines.length) return decisionLines;
        return zdLineDecisionsAgainstProposal(
          createLines.map((l) => {
            const m = proposedByTw.get(Math.trunc(l.twId));
            return { twId: l.twId, symbol: m?.symbol ?? null, nazwa: m?.nazwa ?? null, finalUnits: l.ilosc };
          }),
          p.lines
        );
      };
      void decisionLinesFor()
        .then((lines) =>
          recordZdLineDecisions({
            supplierId: input.supplierId,
            proposalId: acceptedProposalId,
            dokId,
            dokNr: dokNrPelny,
            decidedBy: user.id,
            lines,
          })
        )
        .catch((e) => console.warn("[zd-estimate:create] dziennik decyzji", e));
    } catch (e) {
      console.warn("[zd-estimate:create] dziennik decyzji (wejście)", e);
    }

    if (!persistSnapshots) {
      logCreateDone({
        dokNrPelny,
        snapshotOk: false,
        docSource,
        didReget,
      });
      return withCreate({
        ok: true as const,
        dokId,
        dokNrPelny,
        lineCount: createLines.length,
        snapshotOk: false,
        snapshotMessage: "Brak konfiguracji hosta - historia nie zapisana.",
      });
    }

    // Reuse packaging/pairs already loaded earlier in this Create — no second round-trip.
    const packagingByTwId = new Map<number, number>();
    const packagingModeByTwIdSnap = new Map<
      number,
      ZdPackagingDocumentUnitMode
    >();
    for (const row of packagingForCreate) {
      packagingByTwId.set(row.subiektTwId, row.unitsPerPackage);
      packagingModeByTwIdSnap.set(row.subiektTwId, row.documentUnitMode);
    }
    const pairRatioByTwId = buildPairRatioByTwId(pairsForExtras);

    const orderableTwIds = new Set(createLines.map((l) => l.twId));

    const tSnap = performance.now();
    const built = buildZdEstimateSnapshotLinesFromDocChecked(doc, {
      packagingByTwId,
      packagingModeByTwId: packagingModeByTwIdSnap,
      pairRatioByTwId,
      lineMeta: input.lineMeta ?? null,
      confirmedEstimateTwIds: orderableTwIds,
      requirePackaging: true,
    });

    if (!built.ok) {
      msSnapshot = Math.round(performance.now() - tSnap);
      logCreateDone({
        dokNrPelny,
        snapshotOk: false,
        docSource,
        didReget,
      });
      return withCreate({
        ok: true as const,
        dokId,
        dokNrPelny,
        lineCount: createLines.length,
        snapshotOk: false,
        snapshotMessage: `ZD utworzone (${dokNrPelny}), ${enrichSnapshotPackagingErrorMessage(
          built.message,
          doc,
          orderableTwIds
        )}`,
      });
    }

    if (!built.lines.length) {
      msSnapshot = Math.round(performance.now() - tSnap);
      logCreateDone({
        dokNrPelny,
        snapshotOk: false,
        docSource,
        didReget,
      });
      return withCreate({
        ok: true as const,
        dokId,
        dokNrPelny,
        lineCount: createLines.length,
        snapshotOk: false,
        snapshotMessage:
          "ZD utworzone, ale nie udało się odczytać pozycji do historii - użyj „Powiąż gotowe ZD”.",
      });
    }

    const eligibleForHistory = !isFulfilledZdDocumentStatus(doc);

    try {
      const { lineCount } = await upsertZdEstimateOrderSnapshot({
        dokId,
        dokNrPelny,
        linkedBy: user.id,
        supplierKhId: khRes.khId,
        scopeMode: scopeRes.scopeMode,
        grtId: scopeRes.grtId,
        cechaId: scopeRes.cechaId,
        hostKind,
        eligibleForHistory,
        lines: built.lines,
      });
      msSnapshot = Math.round(performance.now() - tSnap);
      logCreateDone({
        dokNrPelny,
        snapshotOk: true,
        docSource,
        didReget,
        snapshotLineCount: lineCount,
      });
      return withCreate({
        ok: true as const,
        dokId,
        dokNrPelny,
        lineCount,
        snapshotOk: true,
      });
    } catch (snapErr) {
      msSnapshot = Math.round(performance.now() - tSnap);
      logCreateDone({
        dokNrPelny,
        snapshotOk: false,
        docSource,
        didReget,
      });
      return withCreate({
        ok: true as const,
        dokId,
        dokNrPelny,
        lineCount: built.lines.length,
        snapshotOk: false,
        snapshotMessage:
          snapErr instanceof Error
            ? `ZD utworzone (${dokNrPelny}), snapshot nie zapisany: ${snapErr.message}`
            : `ZD utworzone (${dokNrPelny}), snapshot nie zapisany - użyj „Powiąż gotowe ZD”.`,
      });
    }
  } catch (e) {
    logCreateDone({
      dokNrPelny,
      snapshotOk: false,
      docSource,
      didReget,
      error: e instanceof Error ? e.message : "unknown",
    });
    return withCreate({
      ok: true as const,
      dokId,
      dokNrPelny,
      lineCount: createLines.length,
      snapshotOk: false,
      snapshotMessage:
        e instanceof Error
          ? `ZD utworzone (dok_Id ${dokId}), odczyt/snapshot: ${e.message}`
          : `ZD utworzone (dok_Id ${dokId}) - użyj „Powiąż gotowe ZD”.`,
    });
  }
}

export function revalidateAfterZdEstimateMark() {
  revalidatePath("/", "layout");
  revalidatePath("/");
  revalidatePath("/podsumowanie");
  revalidatePath("/zakupy/szacunek");
  revalidatePath("/moje");
  revalidatePath("/plan");
  revalidatePath("/historia");
  revalidatePath("/kolejka");
}

export type ZdEstimateScheduleMarkContext =
  | {
      ok: true;
      canMark: boolean;
      reason?: "on_demand" | "no_interval" | "already_today";
      orderDate: string | null;
      /** Kolejne planowe zamówienie (computed_next_date); null = brak planu. */
      nextDate?: string | null;
      /** Plan wypada dziś albo jest zaległy — domyślnie zamówienie główne; przyszła data — domyślnie uzupełniające. */
      due?: boolean;
      message: string;
    }
  | { ok: false; message: string };

export async function getZdScheduleMarkContext(
  supplierId: string
): Promise<ZdEstimateScheduleMarkContext> {
  const id = String(supplierId ?? "").trim();
  if (!id) return { ok: false, message: "Brak dostawcy." };
  const supabase = createAdminClient();
  const { data: supplier, error } = await supabase
    .from("suppliers")
    .select(
      "id, name, order_on_demand, stock_raw, interval_raw, interval_weeks, extra_info"
    )
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!supplier) return { ok: false, message: "Nie znaleziono dostawcy." };
  if (
    isSupplierOrderOnDemand({
      order_on_demand: supplier.order_on_demand,
      stock_raw: supplier.stock_raw,
      interval_raw: supplier.interval_raw,
      extra_info: supplier.extra_info,
    })
  ) {
    return {
      ok: true,
      canMark: false,
      reason: "on_demand",
      orderDate: null,
      message: "Dostawca na żądanie - bez cyklicznego planu do oznaczenia.",
    };
  }
  const interval = resolveSupplierInterval(
    supplier.interval_raw as string | null,
    supplier.interval_weeks != null ? Number(supplier.interval_weeks) : null
  );
  if (!interval) {
    return {
      ok: true,
      canMark: false,
      reason: "no_interval",
      orderDate: null,
      message: "Brak interwału u dostawcy - nie da się oznaczyć planu.",
    };
  }
  const { data: schedule } = await supabase
    .from("supplier_schedules")
    .select("order_date, computed_next_date")
    .eq("supplier_id", id)
    .maybeSingle();
  const orderDate = schedule?.order_date ?? null;
  const nextDate = (schedule?.computed_next_date as string | null | undefined)?.slice(0, 10) || null;
  const today = dateToIso(todayInWarsaw());
  if (orderDate && today && orderDate === today) {
    return {
      ok: true,
      canMark: false,
      reason: "already_today",
      orderDate,
      nextDate,
      message: "Plan na dziś jest już oznaczony jako złożony.",
    };
  }
  // Zamówienie główne przesuwa plan zawsze (także przed planowaną datą), uzupełniające nigdy — wybór jest w oknie wysyłki.
  const due = !today || isZdPlanDueForMark(nextDate, today);
  return {
    ok: true,
    canMark: true,
    orderDate,
    nextDate,
    due,
    message:
      nextDate && today && !due
        ? `Kolejne zamówienie zaplanowane na ${formatAutomatDay(nextDate, today)}`
        : "Można oznaczyć planowane zamówienie jako złożone.",
  };
}

export type ZdEstimateMarkGlowneResult =
  | {
      ok: true;
      processedIds: string[];
      /** Durable skips (status / zęby / dostawca) — wyjdź z pending. */
      skippedIds: string[];
      /** Niekompletne — zostają w pending do retry. */
      incompleteIds: string[];
      skippedIncompleteCount: number;
      message: string;
      undo?: DailyPanelUndoPayload;
    }
  | { ok: false; message: string; skippedIds?: string[]; incompleteIds?: string[] };

export async function markZdIndividualsGlowne(input: {
  supplierId: string;
  orderIds: string[];
}, user: ZdCreateUser): Promise<ZdEstimateMarkGlowneResult> {
  const supplierId = String(input.supplierId ?? "").trim();
  const requested = [
    ...new Set(
      (input.orderIds ?? []).map((id) => String(id ?? "").trim()).filter(Boolean)
    ),
  ];
  if (!supplierId) return { ok: false, message: "Brak dostawcy." };
  if (!requested.length) {
    return { ok: false, message: "Brak próśb do odznaczenia." };
  }

  const supabase = createAdminClient();
  const { data: rows, error } = await supabase
    .from("individual_orders")
    .select(
      "id, status, supplier_id, is_teeth, request_kind, symbol, products, quantity, subiekt_tw_id, informacja_queue_via_daily_panel, informacja_stock_out_reorder"
    )
    .in("id", requested);
  if (error) return { ok: false, message: error.message };

  let teethTwIds: Set<number>;
  try {
    teethTwIds = await fetchTeethProductTwIdSet();
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? `Nie udało się wczytać katalogu zębów przed Główne: ${e.message}`
          : "Nie udało się wczytać katalogu zębów przed Główne.",
    };
  }

  const skippedIds: string[] = [];
  const incompleteIds: string[] = [];
  const processable: string[] = [];
  for (const id of requested) {
    const row = (rows ?? []).find((r) => r.id === id);
    if (!row || row.supplier_id !== supplierId) {
      skippedIds.push(id);
      continue;
    }
    if (row.status !== "Nowe" || row.is_teeth === true) {
      skippedIds.push(id);
      continue;
    }
    const twId = Math.trunc(Number(row.subiekt_tw_id) || 0);
    if (twId > 0 && teethTwIds.has(twId)) {
      skippedIds.push(id);
      continue;
    }
    const kind = (row.request_kind ?? "zamowienie") as
      | "zamowienie"
      | "informacja";
    const draft = {
      supplierId: row.supplier_id ?? undefined,
      symbol: row.symbol ?? undefined,
      product: row.products ?? undefined,
      quantity: row.quantity ?? undefined,
      requestKind: kind,
    };
    if (kind === "informacja") {
      const queued =
        row.informacja_queue_via_daily_panel === true ||
        row.informacja_stock_out_reorder === true;
      if (!queued) {
        skippedIds.push(id);
        continue;
      }
      if (assessRequestCompleteness(draft) !== "complete") {
        incompleteIds.push(id);
        continue;
      }
    } else if (!isProcurementDraftReady(draft)) {
      incompleteIds.push(id);
      continue;
    }
    processable.push(id);
  }

  if (!processable.length) {
    if (incompleteIds.length && !skippedIds.length) {
      return {
        ok: false,
        message:
          incompleteIds.length === 1
            ? "Prośba nie ma kompletnych danych - uzupełnij przed Główne."
            : `${incompleteIds.length} próśb nie ma kompletnych danych - uzupełnij przed Główne.`,
        incompleteIds,
        skippedIds: [],
      };
    }
    if (skippedIds.length) {
      const parts = [
        "Żadna z wybranych próśb nie kwalifikuje się już do Główne (status / dostawca / zęby).",
      ];
      if (incompleteIds.length) {
        parts.push(
          `${incompleteIds.length} niekompletnych nadal czeka na uzupełnienie.`
        );
      }
      return {
        ok: true,
        processedIds: [],
        skippedIds,
        incompleteIds,
        skippedIncompleteCount: incompleteIds.length,
        message: parts.join(" "),
      };
    }
    return {
      ok: false,
      message:
        "Żadna z wybranych próśb nie kwalifikuje się już do Główne (status / dostawca / zęby).",
    };
  }

  try {
    const individualsBefore = await captureIndividualOrdersSnapshot(processable);
    const markRes = await processIndividualFromSummary(
      processable,
      "GLOWNE",
      user.email,
      null,
      { skipSupplierSchedule: true }
    );
    revalidateAfterZdEstimateMark();
    const durableSkip = [
      ...new Set([...skippedIds, ...markRes.skippedIds]),
    ];
    const parts = [
      `Odznaczono ${markRes.processedIds.length} ${
        markRes.processedIds.length === 1 ? "prośbę" : "próśb"
      } jako Główne (bez przesunięcia planu).`,
    ];
    if (durableSkip.length || incompleteIds.length) {
      const skipN = durableSkip.length + incompleteIds.length;
      parts.push(
        `Pominięto ${skipN} (status / zęby / niekompletne).`
      );
    }
    return {
      ok: true,
      processedIds: markRes.processedIds,
      skippedIds: durableSkip,
      incompleteIds,
      skippedIncompleteCount: incompleteIds.length,
      message: parts.join(" "),
      undo: buildDailyPanelUndoPayload({
        kind: "individual",
        snapshots: individualsBefore,
      }),
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "Nie udało się odznaczyć próśb jako Główne.",
    };
  }
}

export type ZdEstimateMarkScheduleResult =
  | {
      ok: true;
      message: string;
      undo?: DailyPanelUndoPayload;
    }
  | { ok: false; message: string };

export async function markZdSupplierOrdered(input: {
  supplierId: string;
}, user: ZdCreateUser): Promise<ZdEstimateMarkScheduleResult> {
  const ctx = await getZdScheduleMarkContext(input.supplierId);
  if (!ctx.ok) return { ok: false, message: ctx.message };
  if (!ctx.canMark) return { ok: false, message: ctx.message };
  const supplierId = String(input.supplierId ?? "").trim();
  try {
    const scheduleBefore = await captureScheduleSnapshot(supplierId);
    await markStandardOrdered(supplierId, user.email);
    const feedbackLines = await buildMarkOrderedFeedback([supplierId]);
    revalidateAfterZdEstimateMark();
    return {
      ok: true,
      message:
        feedbackLines[0] ?? "Planowane zamówienie oznaczone jako złożone.",
      undo: buildDailyPanelUndoPayload({
        kind: "schedules",
        snapshots: [scheduleBefore],
      }),
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error
          ? e.message
          : "Nie udało się oznaczyć planu jako złożonego.",
    };
  }
}
