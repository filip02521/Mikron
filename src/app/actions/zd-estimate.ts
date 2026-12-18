"use server";

import { isUndefinedTableError, query } from "@/lib/db/pool";
import { oncePerRequest, requestKey } from "@/lib/once-per-request";
import {
  detectOnRequestPattern,
  isOnRequestDeliveryArrived,
  onRequestCustomerKey,
  onRequestDeliveryDate,
  onRequestPatternSummary,
} from "@/lib/orders/zd-on-request-detect";
import { fetchSubiektProductNote, saveSubiektProductNote } from "@/lib/data/product-catalog";
import { refreshStockWatchAfterOrder } from "@/lib/stock-watch/refresh-after-order";
import { createZdAutoProposalNow, zdAutoProposalNowInFlight } from "@/lib/stock-watch/worker";
import type { SupplierLocation } from "@/types/database";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";
import {
  fetchZdSupplierOrderPolicy,
  parseZdCutoffTime,
  setZdSupplierRateMode,
  upsertZdSupplierOrderPolicy,
  type ZdAutoLevel,
  type ZdSupplierOrderPolicyRow,
} from "@/lib/data/zd-supplier-order-policy";
import type { ZdClassicCompare, ZdDemandRateMode, ZdDemandStrategy } from "@/lib/orders/zd-demand-policy";
import { buildZdOrderList } from "@/lib/orders/zd-order-list";
import {
  decideZdAutoProposal,
  addZdAutoProposalFinalLines,
  claimZdAutoProposalCreate,
  expirePendingZdAutoProposals,
  fetchLatestZdAutoProposal,
  fetchZdAutoProposalById,
  releaseZdAutoProposalCreate,
  listZdAutoProposals,
  markZdAutoProposalSent,
  type ZdAutoProposal,
} from "@/lib/data/zd-auto-proposals";
import { recordZdLineDecisions, zdLineDecisionsAgainstProposal } from "@/lib/data/zd-line-decisions";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Create musi zmieścić się w proxy_read_timeout 300 s nginx razem z zapisem ZD (do 180 s).
const ZD_CREATE_OVERLAP_DEADLINE_MS = 100_000;
// Rezerwacje z Policz — create liczy na tych samych danych, które użytkownik widział.
const ZD_CREATE_OVERLAP_CACHE_MAX_AGE_MS = 15 * 60_000;
const ZD_CREATE_KIT_STOCK_BUDGET_MS = 20_000;
// @service-role-ok — autoryzacja requireZdEstimateAdmin() (operacje dostaw); service role z pełnym scope po warstwie aplikacji.
import { getSessionUser, requireZdEstimateAdmin } from "@/lib/auth";
import { canAccessZdEstimate } from "@/lib/auth-roles";
import {
  deleteZdEstimateExclusion,
  deleteZdEstimateExclusionsMany,
  fetchZdEstimateExclusion,
  fetchZdEstimateExclusions,
  updateZdEstimateExclusionNote,
  upsertZdEstimateExclusion,
  type ZdEstimateExclusionRow,
} from "@/lib/data/zd-estimate-exclusions";
import {
  deleteZdEstimateOnRequest,
  deleteZdEstimateOnRequestsMany,
  fetchZdEstimateOnRequest,
  updateZdEstimateOnRequestNote,
  upsertZdEstimateOnRequest,
  type ZdEstimateOnRequestRow,
} from "@/lib/data/zd-estimate-on-request";
import { fetchZdEstimateOnRequestsWithServiceParts } from "@/lib/data/service-parts";
import { SERVICE_PARTS_CECHA_NAME, servicePartTwIdSet } from "@/lib/orders/service-parts";
import {
  onRequestIdsToClearForExcludedTw,
  onRequestIdsToClearForTw,
  retargetTwIdToPackIfPiece,
} from "@/lib/orders/zd-estimate-on-request";
import {
  deleteZdEstimatePackaging,
  deleteZdEstimatePackagingMany,
  fetchZdEstimatePackaging,
  upsertZdEstimatePackaging,
  type ZdEstimatePackagingRow,
} from "@/lib/data/zd-estimate-packaging";
import {
  deleteZdEstimateMinStock,
  fetchZdEstimateMinStock,
  upsertZdEstimateMinStock,
  type ZdEstimateMinStockRow,
} from "@/lib/data/zd-estimate-min-stock";
import { fetchZdBoostPowerPreset, upsertZdBoostPowerPreset } from "@/lib/data/zd-estimate-boost-preset";
import {
  fetchZdEstimateExtrasPolicy,
  upsertZdEstimateExtrasPolicy,
} from "@/lib/data/zd-estimate-extras-policy";
import { fetchOwnZdEstimateUiPrefs, upsertOwnZdEstimateUiPrefs } from "@/lib/data/zd-estimate-ui-prefs";
import { ZD_ESTIMATE_UI_PREFS_DEFAULTS } from "@/lib/orders/zd-estimate-prefs";
import {
  parseZdEstimateExtrasPolicy,
  ZD_ESTIMATE_EXTRAS_POLICY_DEFAULT,
} from "@/lib/orders/zd-estimate-extras-policy";
import {
  collectTodayScheduleSuppliers,
  zdEstimateScopeCoverage,
} from "@/lib/orders/zd-estimate-scope-coverage";
import {
  normalizeZdBoostPowerPreset,
  type ZdBoostPowerPreset,
} from "@/lib/orders/zd-estimate-boost-presets";
import {
  deleteZdProductPair,
  fetchZdProductPairs,
  upsertZdProductPair,
  type ZdProductPairRow,
} from "@/lib/data/zd-product-pairs";
import { packagingUnitsForPairPack } from "@/lib/orders/zd-estimate-packaging-pair-conflict";
import { indexZdProductPairs } from "@/lib/orders/zd-product-pair-units";
import {
  deleteZdProductBom,
  fetchZdProductBoms,
  upsertZdProductBom,
  type ZdProductBomRow,
} from "@/lib/data/zd-product-boms";
import { bomRowsToRefs } from "@/lib/orders/zd-estimate-bom";
import { ZD_BOM_UI } from "@/lib/orders/zd-estimate-bom-copy";
import { fetchSuppliersWithSchedules } from "@/lib/data/queries";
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
import {
  normalizeZdEstimateBulkProducts,
  normalizeZdEstimateBulkTwIds,
  type ZdEstimateBulkProductInput,
} from "@/lib/orders/zd-estimate-bulk";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { isProcurementDraftReady } from "@/lib/orders/procurement-readiness";
import { assessRequestCompleteness } from "@/lib/orders/request-completeness";
import {
  buildZdPostCreateMarkFreeze,
  buildZdPostCreateSessionFromCreate,
  excludeConsumedPendingOrders,
  type ZdPostCreateSession,
} from "@/lib/orders/zd-estimate-post-create";
import { applyZdAutoProposalEdits, buildZdCreateInputFromAutoProposal } from "@/lib/orders/zd-auto-proposal-create";
import { isSupplierOrderOnDemand } from "@/lib/orders/supplier-on-demand";
import { dateToIso, resolveSupplierInterval, type OrderInterval } from "@/lib/orders/dates";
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
import { resolveSupplierForScopeSelection } from "@/lib/orders/zd-estimate-group-stock";
import {
  resolveZdScopeSupplierMapping,
  type ZdEstimateScopeMappingRef,
} from "@/lib/orders/zd-estimate-supplier-scope";
import {
  DEFAULT_DNI_ZAPASU,
  salesWindowFromDniZapasu,
  stockPeriodToDniZapasu,
  type ManualZdEstimateResult,
} from "@/lib/orders/zd-estimate-manual";
import {
  fetchReservedOverlapSlicesByTwIds,
  fetchZdEstimatePendingIndividualOrders,
  reservedOverlapMapToDto,
  resolveIndividualExtrasWithReservationOverlap,
  resolveSupplierKhIdsForHistory,
  runZdOrderEngine,
} from "@/lib/orders/zd-order-engine";
import { loadZdOrderHorizons } from "@/lib/orders/zd-order-horizon-load";
import { listZdPurchaseLinesForTw, loadProductPurchasePrices } from "@/lib/stock-watch/data";
import type { ZdProductPurchaseRow, ZdProductSaleRow } from "@/lib/orders/zd-product-history";
import { unitPricePerPiece } from "@/lib/stock-watch/analysis";
import {
  assertOrderMultiple,
  assertPackagingUnits,
  normalizePackagingDocumentUnitMode,
  type ZdPackagingDocumentUnitMode,
} from "@/lib/orders/zd-estimate-packaging";
import { fetchTeethProductTwIdSet } from "@/lib/data/teeth-products";
import {
  buildPairRatioByTwId,
  buildZdEstimateSnapshotLinesFromDocChecked,
  enrichSnapshotPackagingErrorMessage,
  resolveConfirmedEstimateTwIdsForLink,
} from "@/lib/orders/zd-estimate-snapshot-lines";
import {
  fetchRecentZdEstimateOrderSnapshots,
  fetchZdEstimateOrderSnapshotLines,
  updateZdEstimateSnapshotEligibleForHistory,
  upsertZdEstimateOrderSnapshot,
  type ZdEstimateOrderSnapshotRow,
  type ZdEstimateSnapshotScopeMode,
} from "@/lib/data/zd-estimate-order-snapshots";
import {
  deleteZdEstimateSupplierScope,
  fetchZdEstimateSupplierScope,
  groupZdEstimateScopesBySupplier,
  listZdEstimateSupplierScopes,
  setPrimaryZdEstimateSupplierScope,
  upsertZdEstimateSupplierScope,
} from "@/lib/data/zd-estimate-supplier-scopes";
import {
  resolveZdEstimateSupplierScopeFromSources,
  type ZdEstimateScopeCandidate,
} from "@/lib/orders/zd-estimate-supplier-scope";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createSubiektOrdersZd,
  resolveSubiektIssuerId,
  fetchSubiektOrdersLatestFsDateKey,
  fetchSubiektProductSalesDocs,
  fetchSubiektZdEstimateZkPage,
  getSubiektOrdersZd,
  searchSubiektOrdersZd,
  searchSubiektProductCechy,
  searchSubiektProductGroups,
  SubiektZdEstimateFirstPageRejectedError,
  SubiektZdEstimateStoppedError,
} from "@/lib/subiekt/api";
import {
  getSubiektConfigSummary,
  resolveSubiektOrdersConfig,
  shouldPersistZdEstimateOrderSnapshots,
  SUBIEKT_ORDERS_LIVE_PORT,
  SUBIEKT_ORDERS_TEST_PORT,
  requireZdEstimateSnapshotHostKind,
  type ZdEstimateSnapshotHostKind,
} from "@/lib/subiekt/config";
import {
  SubiektRequestError,
  SubiektTimeoutError,
} from "@/lib/subiekt/errors";
import {
  formatZdCreateSferaUserMessage,
  humanizeSferaCreateError,
} from "@/lib/subiekt/sfera-create-error";
import { zdListItemMatchesSupplierKhIds } from "@/lib/subiekt/zd-document-kh";
import { isFulfilledZdDocumentStatus } from "@/lib/subiekt/zd-fulfillment-date";
import {
  feedbackFromException,
  getSubiektFeedback,
  type SubiektFeedback,
} from "@/lib/subiekt/feedback";
import { warsawDateKeyDaysAgo, warsawDateKeyFromIso, warsawNowParts } from "@/lib/time/warsaw";
import { ZD_ESTIMATE_UI } from "@/lib/orders/zd-estimate-ui-copy";
import type { SubiektProductCecha, SubiektProductGroup } from "@/lib/subiekt/types";
import {
  resolveZdEstimateRunScope,
  type ZdEstimateRunMode,
} from "@/lib/orders/zd-estimate-scope";
import type { ZdEstimateUiSessionSnapshot } from "@/lib/orders/zd-estimate-ui-session-snapshot";
import {
  buildZdEstimateUiSessionSnapshotFromPolicz,
  type ZdEstimateUiSessionPoliczSeed,
} from "@/lib/orders/zd-estimate-ui-session-from-policz";
import {
  completeZdEstimateRunProgress,
  failZdEstimateRunProgress,
  getZdEstimateRunProgressForOwner,
  isValidZdEstimateRunProgressId,
  registerZdEstimateRunProgress,
  updateZdEstimateRunProgress,
  type ZdEstimateRunProgressPollResult,
} from "@/lib/orders/zd-estimate-run-progress";
import {
  beginZdEstimateRunJob,
  collectZdEstimateRunJob,
  finishZdEstimateRunJob,
  isZdEstimateRunJobSuperseded,
  peekZdEstimateRunJobSummary,
  type ZdEstimateRunJobState,
} from "@/lib/orders/zd-estimate-run-jobs";
import { ZD_ESTIMATE_RUN_SUPERSEDED_MESSAGE } from "@/lib/orders/zd-estimate-run-notice-copy";
import { ZD_ESTIMATE_UI_SESSION_SNAPSHOT_SCHEMA_VERSION } from "@/lib/orders/zd-estimate-external-session";
import {
  fetchAllReservedZkRowsForTwId,
  sumZdEstimateReservedZkQuantity,
  type ZdEstimateReservationsSummary,
  type ZdEstimateReservedZkRow,
} from "@/lib/orders/zd-estimate-reservations";
import { fetchOwnAvailableByTwIds } from "@/lib/orders/fetch-prosba-line-stock";
import { zdSupplierTiming } from "@/lib/orders/zd-order-horizon";
import {
  buildZdOverlapReservationSources,
  mergeReservedSlicesBySources,
  overlapCapKitTwIds,
  reservationSourceTwIds,
  type ZdEstimateReservedOverlapSlice,
  type ZdOverlapReservationSources,
} from "@/lib/orders/zd-estimate-prosba-reservation-overlap";

export type ZdEstimateHistoryEntryDto = {
  twId: number;
  lastOrderedQty: number;
  linkedAt: string;
};

export type ZdEstimateSupplierOption = {
  id: string;
  name: string;
  stockRaw: string | null;
  stock: number | null;
  dniZapasu: number | null;
  stockLabel: string;
  /** Główny kh_Id Subiekta — do create ZD. */
  subiektKhId: number | null;
  /** Aliasy kh (gdy brak primary — create tylko przy dokładnie 1). */
  additionalSubiektKhIds: number[];
  /** Plan OnTime — do coverage Dziś bez mapowania. */
  computedNextDate: string | null;
  /** Jak panel Dziś — nie wchodzi do kolejki planowej. */
  orderOnDemand: boolean;
  /** Interwał zamówień z karty dostawcy (co ile zamawiamy); null = brak. */
  orderInterval: OrderInterval | null;
};

export type ZdEstimateGroupOption = {
  grt_Id: number;
  grt_Nazwa: string;
  /** Dopasowana karta OnTime (zapas) — null gdy brak. */
  supplierId: string | null;
  supplierName: string | null;
  dniZapasu: number | null;
  stockLabel: string | null;
  subiektKhId: number | null;
  additionalSubiektKhIds: number[];
  /** Skąd wzięto dostawcę: mapowanie zakresów albo heurystyka nazwy. */
  supplierMatchSource?: "mapping" | "name" | null;
  /** Mapowanie DB wskazuje ID, którego nie ma na aktywnej liście dostawców. */
  supplierMappingUnresolved?: boolean;
};

export type ZdEstimateCechaOption = {
  ctw_Id: number;
  ctw_Nazwa: string;
  supplierId: string | null;
  supplierName: string | null;
  dniZapasu: number | null;
  stockLabel: string | null;
  subiektKhId: number | null;
  additionalSubiektKhIds: number[];
  supplierMatchSource?: "mapping" | "name" | null;
  supplierMappingUnresolved?: boolean;
};

export type ZdEstimateRunInput = {
  mode: ZdEstimateRunMode;
  /** Wymagane gdy mode === "grupa". */
  grupaId?: number | null;
  /** Wymagane gdy mode === "cecha". */
  cechaId?: number | null;
  /** Etykieta zakresu (nazwa cechy/grupy) — do seeda sesji UI po Policz. */
  scopeLabel?: string | null;
  /** Dostawca OnTime — filtr historii snapshotów (kh + aliasy). Bez → brak historii. */
  supplierId?: string | null;
  dniZapasu: number;
  /** yyyy-mm-dd — gdy brak, liczone z dniZapasu względem dziś (Warsaw). */
  dataOd?: string | null;
  dataDo?: string | null;
  zapasMin?: number;
  /**
   * Lekki seed UI (bez linii) — sesja zapisuje się po stronie serwera w tym samym
   * Policz, żeby duże cechy (np. Ivoclar) nie musiały ponownie uploadować snapshotu.
   */
  uiSessionSeed?: ZdEstimateUiSessionPoliczSeed | null;
  /**
   * Client-minted UUID for live progress polling (in-memory, owner-bound).
   * Optional — without it Policz works as before.
   */
  progressId?: string | null;
  /**
   * Opcja „Uwzględnij czas dostawy i harmonogram” (domyślnie wyłączona):
   * cel liczony na max(dni zapasu, dni do kolejnego zamówienia + czas dostawy).
   * Okno sprzedaży (rotacja) bez zmian.
   */
  leadTimeHorizon?: boolean;
  /**
   * Opcja „Wygładź nietypową sprzedaż” (domyślnie wyłączona): jednorazowe skoki i rzadka
   * sprzedaż liczone z profilu 12 miesięcy, sprzedaż pod zrealizowane prośby poza tempem.
   */
  salesSmoothing?: boolean;
};

export type ZdEstimateRunResult =
  | {
      ok: true;
      result: ManualZdEstimateResult;
      /** Historia snapshotów użyta w Policz (do live refresh). */
      historyByTwId: ZdEstimateHistoryEntryDto[];
      /**
       * Fetch historii rzucił (nie: pusta mapa). Cięcia historyczne mogły nie wejść —
       * UI blokuje Create do ponownego Policz.
       */
      historyFetchFailed?: boolean;
      /** Wiszące prośby dostawcy (zamówienie Nowe). null = fetch nieudany (UI czyści listę i blokuje Create). */
      pendingIndividuals: ZdEstimatePendingIndividualOrder[] | null;
      /** true gdy fetch próśb ucięty limitem (możliwe brakujące). */
      pendingIndividualsTruncated?: boolean;
      /** Komunikat gdy fetch próśb przy Policz się nie udał. */
      pendingIndividualsError?: string | null;
      /**
       * Zarezerwowane ZK per tw (overlap prośba↔klient) z Policz —
       * Workbench nie musi dociągać drugi raz.
       */
      prosbaReservedByTwId?: Record<string, ZdEstimateReservedOverlapSlice[]>;
      /** Tw, dla których Policz próbował dociągnąć overlap (także gdy pusto). */
      prosbaOverlapCandidateTwIds?: number[];
      /**
       * true = overlap dociągnięty / niepotrzebny (można skipnąć refetch w UI).
       * false/undefined = nie udało się — Workbench powinien dociągnąć sam.
       */
      prosbaOverlapResolved?: boolean;
      /** Zakresy w tym Policz: główny + pozostałe zakresy dostawcy. */
      scopesIncluded?: import("@/lib/orders/zd-order-engine").ZdOrderScopeIncluded[];
      /** Towary ze wspólnego zakresu przypisane innemu dostawcy (ukryte). */
      assignedElsewhere?: import("@/lib/orders/zd-order-engine").ZdOrderAssignedElsewhere[];
      /** tw → dostawca ostatniego ZD, gdy inny niż liczony (podpowiedź). */
      otherSupplierHintByTwId?: Record<number, string>;
      /** tw → wiszące prośby na ten towar u innego dostawcy (podpowiedź). */
      prosbyElsewhereByTwId?: Record<number, import("@/lib/data/zd-scope-order").ZdProsbaElsewhere[]>;
      /** tw → aktywne zgłoszenia „brak na stanie” od handlowców. */
      stockOutByTwId?: Record<number, import("@/lib/orders/stock-out-signals").ZdStockOutBadge>;
      /** Prośby dostawcy w Weryfikacji (poza Kreatorem); null = nie policzono. */
      incompleteProsbyCount?: number | null;
      /** Rozbicie horyzontu, gdy opcja czasu dostawy była zaznaczona. */
      horizon?: import("@/lib/orders/zd-order-horizon").ZdOrderHorizon | null;
      /** Czas dostawy dostawcy (dni) — także bez opcji horyzontu; kreska w „Starczy”. */
      leadDays?: number | null;
      /** Źródło czasu dostawy i kolejne zamówienie po urlopie — także bez opcji horyzontu. */
      supplierTiming?: import("@/lib/orders/zd-order-horizon").ZdSupplierTiming | null;
      /** Strategia dostawcy użyta w tym Policz (classic = jak dotąd). */
      orderPolicy?: import("@/lib/orders/zd-demand-policy").ZdSupplierOrderPolicy;
      /** Strategia testowa: ilości „jak dotąd” na tym samym zakresie (twId → jednostki ZD / sztuki). */
      classicCompare?: ZdClassicCompare | null;
      /** Opcja wygładzenia przy tym Policz + ile pozycji zmieniła (null = profil niedostępny). */
      salesSmoothingEnabled?: boolean;
      salesSmoothing?: import("@/lib/orders/zd-order-engine").ZdSalesSmoothingSummary | null;
      /** tw → cena netto za sztukę z ostatniego ZD (kolumna „Wartość”). */
      unitPriceByTwId?: Record<number, number>;
      /** tw → surowa cena z ostatniego ZD (jednostka dokumentu) — przeglądarka przelicza na sztukę. */
      purchasePriceNetByTwId?: Record<number, number>;
      meta: {
        pagesFetched: number;
        totalCountApi: number;
        truncated: boolean;
        ordersBaseUrl: string;
        durationMs: number;
        /** Liczba pozycji z pełnej odpowiedzi Subiekta (grupa). */
        totalFromSubiekt: number;
        /** Do zamówienia po odjęciu wykluczeń. */
        doZamowieniaCount: number;
        doZamowieniaSuma: number;
        /** Do zamówienia bez uwzględnienia wykluczeń (surowy wynik). */
        doZamowieniaCountRaw: number;
        doZamowieniaSumaRaw: number;
        excludedInGroupCount: number;
        /** Pary z brakującym partnerem po dociągnięciu. */
        pairPartnerMissingCount: number;
        pairMissingTwIds?: number[];
        /** BOM z brakującym parentem/komponentem po dociągnięciu. */
        bomMissingCount: number;
        bomMissingTwIds?: number[];
        /** Suma jednostek ZD (paczki) — spójne z UI / TSV. */
        doZamowieniaZdUnitsSuma: number;
        doZamowieniaZdUnitsSumaRaw: number;
      };
      exclusions: ZdEstimateExclusionRow[];
      onRequests: ZdEstimateOnRequestRow[];
      packaging: ZdEstimatePackagingRow[];
      minStock: ZdEstimateMinStockRow[];
      productPairs: ZdProductPairRow[];
      productBoms: ZdProductBomRow[];
      /** Odświeżony katalog zębów — auto-wykluczenia. */
      teethTwIds: number[];
      /** Wspólna moc boosta użyta w tym Policz. */
      boostPreset: ZdBoostPowerPreset;
      /**
       * Sesja UI utworzona na serwerze razem z Policz (bez drugiego ciężkiego POST).
       * null = zapis nieudany — klient może spróbować fallbacku.
       */
      uiSessionId?: string | null;
      uiSessionCreatedAt?: string | null;
      /**
       * true = serwer skasował poprzednią active sesję (nawet gdy insert padł).
       * Klient musi unieważnić lokalny token przy porzuconym Policz.
       */
      uiSessionRotated?: boolean;
    }
  | {
      ok: false;
      feedback: SubiektFeedback;
      message: string;
    };

function normalizeDateKey(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const v = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  return v;
}

/** Przewidywany termin dostawy do podsumowania tworzenia ZD (czasy realizacji dostawcy). */
export async function actionZdEstimateSupplierEta(
  supplierId: string
): Promise<{ ok: true; eta: import("@/lib/orders/zd-create-eta").ZdCreateEta | null } | { ok: false }> {
  await requireZdEstimateAdmin("read");
  try {
    const { estimateZdCreateEta } = await import("@/lib/orders/zd-create-eta");
    return { ok: true, eta: await estimateZdCreateEta(String(supplierId ?? ""), warsawNowParts().dateKey) };
  } catch (e) {
    console.warn("[zd-estimate] supplier eta", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

export async function actionFetchZdEstimatePendingIndividuals(
  supplierId: string
): Promise<
  | {
      ok: true;
      orders: ZdEstimatePendingIndividualOrder[];
      truncated: boolean;
    }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  const id = String(supplierId ?? "").trim();
  if (!id) {
    return { ok: false, message: "Brak identyfikatora dostawcy." };
  }
  try {
    const res = await fetchZdEstimatePendingIndividualOrders(id);
    return { ok: true, orders: res.orders, truncated: res.truncated };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się wczytać próśb indywidualnych."),
    };
  }
}

function requireSnapshotScopeMode(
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

function historyMapToDto(
  map: Map<number, { lastOrderedQty: number; linkedAt: string }> | null
): ZdEstimateHistoryEntryDto[] {
  if (!map || map.size === 0) return [];
  return [...map.entries()].map(([twId, v]) => ({
    twId,
    lastOrderedQty: v.lastOrderedQty,
    linkedAt: v.linkedAt,
  }));
}

function enrichGroup(
  group: { grt_Id: number; grt_Nazwa: string },
  suppliers: ZdEstimateSupplierOption[],
  scopes: readonly ZdEstimateScopeMappingRef[] = []
): ZdEstimateGroupOption {
  const mapping = resolveZdScopeSupplierMapping(scopes, "grupa", group.grt_Id);
  const { supplier: matched, source, mappingUnresolved } =
    resolveSupplierForScopeSelection({
      scopeName: group.grt_Nazwa,
      suppliers,
      mappedSupplierId: mapping.mappedSupplierId,
      nameMatchSupplierIds: mapping.candidateSupplierIds,
    });
  return {
    grt_Id: group.grt_Id,
    grt_Nazwa: group.grt_Nazwa,
    supplierId: matched?.id ?? null,
    supplierName: matched?.name ?? null,
    dniZapasu: matched?.dniZapasu ?? null,
    stockLabel: matched?.stockLabel ?? null,
    subiektKhId: matched?.subiektKhId ?? null,
    additionalSubiektKhIds: matched?.additionalSubiektKhIds ?? [],
    supplierMatchSource: source,
    supplierMappingUnresolved: mappingUnresolved === true,
  };
}

function enrichCecha(
  cecha: { ctw_Id: number; ctw_Nazwa: string },
  suppliers: ZdEstimateSupplierOption[],
  scopes: readonly ZdEstimateScopeMappingRef[] = []
): ZdEstimateCechaOption {
  const mapping = resolveZdScopeSupplierMapping(scopes, "cecha", cecha.ctw_Id);
  const { supplier: matched, source, mappingUnresolved } =
    resolveSupplierForScopeSelection({
      scopeName: cecha.ctw_Nazwa,
      suppliers,
      mappedSupplierId: mapping.mappedSupplierId,
      nameMatchSupplierIds: mapping.candidateSupplierIds,
    });
  return {
    ctw_Id: cecha.ctw_Id,
    ctw_Nazwa: cecha.ctw_Nazwa,
    supplierId: matched?.id ?? null,
    supplierName: matched?.name ?? null,
    dniZapasu: matched?.dniZapasu ?? null,
    stockLabel: matched?.stockLabel ?? null,
    subiektKhId: matched?.subiektKhId ?? null,
    additionalSubiektKhIds: matched?.additionalSubiektKhIds ?? [],
    supplierMatchSource: source,
    supplierMappingUnresolved: mappingUnresolved === true,
  };
}

async function loadZdEstimateSupplierOptions(): Promise<
  ZdEstimateSupplierOption[]
> {
  const { formatStockPeriodCompact } = await import("@/lib/display-labels");
  const rows = await fetchSuppliersWithSchedules(undefined, { activeOnly: true });
  const aliasesBySupplier = new Map<string, number[]>();
  try {
    const supabase = createAdminClient();
    const { data: aliases, error } = await supabase
      .from("supplier_subiekt_kh_aliases")
      .select("supplier_id, subiekt_kh_id");
    if (!error) {
      for (const row of aliases ?? []) {
        const sid = String((row as { supplier_id: string }).supplier_id);
        const kh = Math.trunc(
          Number((row as { subiekt_kh_id: number }).subiekt_kh_id)
        );
        if (!(kh > 0)) continue;
        const list = aliasesBySupplier.get(sid) ?? [];
        if (!list.includes(kh)) list.push(kh);
        aliasesBySupplier.set(sid, list);
      }
    }
  } catch {
    /* aliases opcjonalne — create i tak wymaga primary lub 1 alias */
  }

  return rows.map((s) => {
    const dniZapasu = stockPeriodToDniZapasu(
      s.stock_raw,
      s.stock != null ? Number(s.stock) : null
    );
    const primaryRaw = (s as { subiekt_kh_id?: number | null }).subiekt_kh_id;
    const primary =
      primaryRaw != null && Number.isFinite(Number(primaryRaw))
        ? Math.trunc(Number(primaryRaw))
        : null;
    return {
      id: s.id,
      name: s.name,
      stockRaw: s.stock_raw ?? null,
      stock: s.stock != null ? Number(s.stock) : null,
      dniZapasu,
      stockLabel: formatStockPeriodCompact(
        s.stock_raw,
        s.stock != null ? Number(s.stock) : null
      ),
      subiektKhId: primary != null && primary > 0 ? primary : null,
      additionalSubiektKhIds: aliasesBySupplier.get(s.id) ?? [],
      computedNextDate: s.schedule?.computed_next_date?.trim() || null,
      orderOnDemand: isSupplierOrderOnDemand(s),
      orderInterval: resolveSupplierInterval(s.interval_raw, s.interval_weeks),
    };
  });
}

export async function actionZdEstimateBootstrap(): Promise<{
  configured: boolean;
  liveBaseUrl: string | null;
  ordersBaseUrl: string | null;
  ordersBlockedReason: string | null;
  ordersMessage: string | null;
  /** Port hosta ORDERS (aktualnie używany: live :5080 lub test :5082). */
  ordersPort: number | null;
  ordersHostKind: ZdEstimateSnapshotHostKind | null;
  /** true = aktualna baza live (MIKRAN na :5080). */
  ordersIsLive: boolean;
  ordersHostLabel: string | null;
  /** @deprecated alias ordersPort — zostawione dla starszego UI. */
  testPort: number;
  todayKey: string;
  /** Koniec okna FS: ostatnia FS na hoście ORDERS albo dziś. */
  salesEndKey: string;
  salesEndFromFs: boolean;
  defaultWindow: { dataOd: string; dataDo: string };
  suppliers: ZdEstimateSupplierOption[];
  quickGroups: ZdEstimateGroupOption[];
  /** Ulubione cechy z prefs — chipy w trybie Cecha. */
  quickCechy: ZdEstimateCechaOption[];
  exclusions: ZdEstimateExclusionRow[];
  /** Gdy ustawione — nie ufaj pustej liście wykluczeń (błąd odczytu). */
  exclusionsError: string | null;
  onRequests: ZdEstimateOnRequestRow[];
  onRequestsError: string | null;
  packaging: ZdEstimatePackagingRow[];
  packagingError: string | null;
  minStock: ZdEstimateMinStockRow[];
  minStockError: string | null;
  productPairs: ZdProductPairRow[];
  productPairsError: string | null;
  productBoms: ZdProductBomRow[];
  productBomsError: string | null;
  /** tw_Id z `prosba_teeth_products` — auto-wykluczenie ze szacunku. */
  teethTwIds: number[];
  /** Gdy ustawione — nie ufaj pustej liście zębów (błąd odczytu). */
  teethProductsError: string | null;
  uiPrefs: import("@/lib/orders/zd-estimate-prefs").ZdEstimateUiPrefs;
  extrasPolicy: import("@/lib/orders/zd-estimate-extras-policy").ZdEstimateExtrasPolicy;
  todayScopeCoverage: import("@/lib/orders/zd-estimate-scope-coverage").ZdEstimateScopeCoverage;
  /** Mapowania dostawca → grupa/cecha — do auto-przypisania przy wyborze zakresu. */
  supplierScopes: import("@/lib/data/zd-estimate-supplier-scopes").ZdEstimateSupplierScopeRow[];
  /** Nocna analiza Braki per dostawca — podpowiedzi przy wyborze dostawcy. */
  stockSignalBySupplierId: Record<string, import("@/lib/stock-watch/data").StockWatchSupplierSignal>;
}> {
  await requireZdEstimateAdmin("read");

  const summary = getSubiektConfigSummary();
  const todayKey = warsawNowParts().dateKey;

  let salesEndKey = todayKey;
  let salesEndFromFs = false;
  if (summary.ordersConfigured) {
    const latestFs = await fetchSubiektOrdersLatestFsDateKey();
    if (latestFs) {
      salesEndKey = latestFs;
      salesEndFromFs = true;
    }
  }

  const defaultWindow = salesWindowFromDniZapasu(DEFAULT_DNI_ZAPASU, salesEndKey);

  let suppliers: ZdEstimateSupplierOption[] = [];
  try {
    suppliers = (await loadZdEstimateSupplierOptions()).sort((a, b) =>
      a.name.localeCompare(b.name, "pl")
    );
  } catch {
    // zostaw []
  }

  let exclusions: ZdEstimateExclusionRow[] = [];
  let exclusionsError: string | null = null;
  let onRequests: ZdEstimateOnRequestRow[] = [];
  let onRequestsError: string | null = null;
  let packaging: ZdEstimatePackagingRow[] = [];
  let packagingError: string | null = null;
  let minStock: ZdEstimateMinStockRow[] = [];
  let minStockError: string | null = null;
  let productPairs: ZdProductPairRow[] = [];
  let productPairsError: string | null = null;
  let productBoms: ZdProductBomRow[] = [];
  let productBomsError: string | null = null;
  let teethTwIds: number[] = [];
  let teethProductsError: string | null = null;

  const [
    exclusionsSettled,
    onRequestsSettled,
    packagingSettled,
    minStockSettled,
    productPairsSettled,
    productBomsSettled,
    teethSettled,
  ] = await Promise.all([
    fetchZdEstimateExclusions()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchZdEstimateOnRequestsWithServiceParts()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchZdEstimatePackaging()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchZdEstimateMinStock()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchZdProductPairs()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchZdProductBoms()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
    fetchTeethProductTwIdSet()
      .then((value) => ({ ok: true as const, value }))
      .catch((e: unknown) => ({ ok: false as const, error: e })),
  ]);

  if (exclusionsSettled.ok) exclusions = exclusionsSettled.value;
  else {
    exclusionsError = userFacingErrorText(
      exclusionsSettled.error,
      "Nie udało się wczytać listy wykluczeń."
    );
  }
  if (onRequestsSettled.ok) onRequests = onRequestsSettled.value;
  else {
    onRequestsError = userFacingErrorText(
      onRequestsSettled.error,
      "Nie udało się wczytać listy „tylko na prośbę”."
    );
  }
  if (packagingSettled.ok) packaging = packagingSettled.value;
  else {
    packagingError = userFacingErrorText(
      packagingSettled.error,
      "Nie udało się wczytać ustawień opakowań."
    );
  }
  if (minStockSettled.ok) minStock = minStockSettled.value;
  else {
    minStockError = userFacingErrorText(
      minStockSettled.error,
      "Nie udało się wczytać minimum stanów."
    );
  }
  if (productPairsSettled.ok) productPairs = productPairsSettled.value;
  else {
    productPairsError = userFacingErrorText(
      productPairsSettled.error,
      "Nie udało się wczytać par kompletów."
    );
  }
  if (productBomsSettled.ok) productBoms = productBomsSettled.value;
  else {
    productBomsError =
      productBomsSettled.error instanceof Error
        ? productBomsSettled.error.message
        : ZD_BOM_UI.loadError;
  }
  if (teethSettled.ok) {
    teethTwIds = [...teethSettled.value].sort((a, b) => a - b);
  } else {
    teethProductsError = userFacingErrorText(
      teethSettled.error,
      "Nie udało się wczytać katalogu produktów zębowych."
    );
  }

  let uiPrefs = ZD_ESTIMATE_UI_PREFS_DEFAULTS;
  try {
    uiPrefs = await fetchOwnZdEstimateUiPrefs();
  } catch {
    // zostaw domyślne
  }

  let extrasPolicy = ZD_ESTIMATE_EXTRAS_POLICY_DEFAULT;
  try {
    extrasPolicy = await fetchZdEstimateExtrasPolicy();
  } catch {
    // zostaw domyślne
  }

  let todayScopeCoverage = zdEstimateScopeCoverage([], []);
  let supplierScopes: Awaited<ReturnType<typeof listZdEstimateSupplierScopes>> =
    [];
  try {
    supplierScopes = await listZdEstimateSupplierScopes();
    const todaySuppliers = collectTodayScheduleSuppliers({
      todayKey,
      suppliers: suppliers.map((s) => ({
        id: s.id,
        name: s.name,
        computedNextDate: s.computedNextDate,
        orderOnDemand: s.orderOnDemand,
      })),
    });
    todayScopeCoverage = zdEstimateScopeCoverage(
      todaySuppliers,
      supplierScopes.map((s) => s.supplierId)
    );
  } catch {
    // zostaw puste pokrycie / scopes
  }

  const quickGroups = uiPrefs.favoriteGroups.map((f) =>
    enrichGroup(
      { grt_Id: f.id, grt_Nazwa: f.label },
      suppliers,
      supplierScopes
    )
  );
  const quickCechy = uiPrefs.favoriteCechy.map((f) =>
    enrichCecha(
      { ctw_Id: f.id, ctw_Nazwa: f.label },
      suppliers,
      supplierScopes
    )
  );

  return {
    configured: summary.ordersConfigured,
    liveBaseUrl: summary.baseUrl,
    ordersBaseUrl: summary.ordersBaseUrl,
    ordersBlockedReason: summary.ordersBlockedReason,
    ordersMessage: summary.ordersMessage,
    ordersPort: summary.ordersPort,
    ordersHostKind: summary.ordersHostKind,
    ordersIsLive: summary.ordersIsLive,
    ordersHostLabel: summary.ordersHostLabel,
    testPort: summary.ordersPort ?? SUBIEKT_ORDERS_LIVE_PORT,
    todayKey,
    salesEndKey,
    salesEndFromFs,
    defaultWindow,
    suppliers,
    quickGroups,
    quickCechy,
    exclusions,
    exclusionsError,
    onRequests,
    onRequestsError,
    packaging,
    packagingError,
    minStock,
    minStockError,
    productPairs,
    productPairsError,
    productBoms,
    productBomsError,
    teethTwIds,
    teethProductsError,
    uiPrefs,
    extrasPolicy,
    todayScopeCoverage,
    supplierScopes,
    stockSignalBySupplierId: await import("@/lib/stock-watch/data")
      .then((m) => m.listStockWatchSupplierSignals())
      .catch(() => ({})),
  };
}

export async function actionSearchZdEstimateGroups(query: string): Promise<
  | { ok: true; groups: ZdEstimateGroupOption[] }
  | { ok: false; message: string; feedback?: SubiektFeedback }
> {
  await requireZdEstimateAdmin("read");
  const q = query.trim();
  if (q.length < 1) return { ok: true, groups: [] };

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  try {
    const suppliers = await loadZdEstimateSupplierOptions();
    let scopes: ZdEstimateScopeMappingRef[] = [];
    try {
      scopes = await listZdEstimateSupplierScopes();
    } catch {
      scopes = [];
    }
    const { data } = await searchSubiektProductGroups({
      search: q,
      page: 1,
      pageSize: 40,
    });
    const groups = (data ?? [])
      .map((g: SubiektProductGroup) =>
        enrichGroup(
          {
            grt_Id: Number(g.grt_Id),
            grt_Nazwa: String(g.grt_Nazwa ?? "").trim() || `Grupa ${g.grt_Id}`,
          },
          suppliers,
          scopes
        )
      )
      .filter((g) => Number.isFinite(g.grt_Id) && g.grt_Id > 0);
    return { ok: true, groups };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

export async function actionSearchZdEstimateCechy(query: string): Promise<
  | { ok: true; cechy: ZdEstimateCechaOption[] }
  | { ok: false; message: string; feedback?: SubiektFeedback }
> {
  await requireZdEstimateAdmin("read");
  const q = query.trim();
  if (q.length < 1) return { ok: true, cechy: [] };

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  try {
    const suppliers = await loadZdEstimateSupplierOptions();
    let scopes: ZdEstimateScopeMappingRef[] = [];
    try {
      scopes = await listZdEstimateSupplierScopes();
    } catch {
      scopes = [];
    }
    const { data } = await searchSubiektProductCechy({
      search: q,
      page: 1,
      pageSize: 40,
    });
    const cechy = (data ?? [])
      .map((c: SubiektProductCecha) =>
        enrichCecha(
          {
            ctw_Id: Number(c.ctw_Id),
            ctw_Nazwa:
              String(c.ctw_Nazwa ?? "").trim() || `Cecha ${c.ctw_Id}`,
          },
          suppliers,
          scopes
        )
      )
      .filter((c) => Number.isFinite(c.ctw_Id) && c.ctw_Id > 0);
    return { ok: true, cechy };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

const ZD_ESTIMATE_SCOPE_CATALOG_PAGE_SIZE = 40;

export type ZdEstimateScopeCatalogPageMeta = {
  page: number;
  pageSize: number;
  totalCount: number | null;
  totalPages: number | null;
  hasMore: boolean;
};

function resolveCatalogPageMeta(
  page: number,
  pageSize: number,
  rowCount: number,
  pagination: { totalCount?: number; totalPages?: number } | null | undefined
): ZdEstimateScopeCatalogPageMeta {
  const totalCount =
    pagination?.totalCount != null && Number.isFinite(pagination.totalCount)
      ? Math.max(0, Math.trunc(pagination.totalCount))
      : null;
  const totalPages =
    pagination?.totalPages != null && Number.isFinite(pagination.totalPages)
      ? Math.max(0, Math.trunc(pagination.totalPages))
      : totalCount != null
        ? Math.max(1, Math.ceil(totalCount / pageSize))
        : null;
  const hasMore =
    totalPages != null
      ? page < totalPages
      : rowCount >= pageSize;
  return { page, pageSize, totalCount, totalPages, hasMore };
}

/** Katalog grup — `search` opcjonalne (puste = pierwsza strona słownika, jeśli API pozwala). */
export async function actionListZdEstimateGroups(input?: {
  page?: number;
  pageSize?: number;
  search?: string | null;
}): Promise<
  | {
      ok: true;
      groups: ZdEstimateGroupOption[];
      meta: ZdEstimateScopeCatalogPageMeta;
    }
  | { ok: false; message: string; feedback?: SubiektFeedback }
> {
  await requireZdEstimateAdmin("read");
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1));
  const pageSize = Math.min(
    100,
    Math.max(
      1,
      Math.trunc(Number(input?.pageSize) || ZD_ESTIMATE_SCOPE_CATALOG_PAGE_SIZE)
    )
  );
  const search = String(input?.search ?? "").trim();

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  try {
    const suppliers = await loadZdEstimateSupplierOptions();
    let scopes: ZdEstimateScopeMappingRef[] = [];
    try {
      scopes = await listZdEstimateSupplierScopes();
    } catch {
      scopes = [];
    }
    const res = await searchSubiektProductGroups({
      ...(search ? { search } : {}),
      page,
      pageSize,
    });
    const groups = (res.data ?? [])
      .map((g: SubiektProductGroup) =>
        enrichGroup(
          {
            grt_Id: Number(g.grt_Id),
            grt_Nazwa: String(g.grt_Nazwa ?? "").trim() || `Grupa ${g.grt_Id}`,
          },
          suppliers,
          scopes
        )
      )
      .filter((g) => Number.isFinite(g.grt_Id) && g.grt_Id > 0);
    return {
      ok: true,
      groups,
      meta: resolveCatalogPageMeta(page, pageSize, groups.length, res.pagination),
    };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

/** Katalog cech — `search` opcjonalne. */
export async function actionListZdEstimateCechy(input?: {
  page?: number;
  pageSize?: number;
  search?: string | null;
}): Promise<
  | {
      ok: true;
      cechy: ZdEstimateCechaOption[];
      meta: ZdEstimateScopeCatalogPageMeta;
    }
  | { ok: false; message: string; feedback?: SubiektFeedback }
> {
  await requireZdEstimateAdmin("read");
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1));
  const pageSize = Math.min(
    100,
    Math.max(
      1,
      Math.trunc(Number(input?.pageSize) || ZD_ESTIMATE_SCOPE_CATALOG_PAGE_SIZE)
    )
  );
  const search = String(input?.search ?? "").trim();

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  try {
    const suppliers = await loadZdEstimateSupplierOptions();
    let scopes: ZdEstimateScopeMappingRef[] = [];
    try {
      scopes = await listZdEstimateSupplierScopes();
    } catch {
      scopes = [];
    }
    const res = await searchSubiektProductCechy({
      ...(search ? { search } : {}),
      page,
      pageSize,
    });
    const cechy = (res.data ?? [])
      .map((c: SubiektProductCecha) =>
        enrichCecha(
          {
            ctw_Id: Number(c.ctw_Id),
            ctw_Nazwa:
              String(c.ctw_Nazwa ?? "").trim() || `Cecha ${c.ctw_Id}`,
          },
          suppliers,
          scopes
        )
      )
      .filter((c) => Number.isFinite(c.ctw_Id) && c.ctw_Id > 0);
    return {
      ok: true,
      cechy,
      meta: resolveCatalogPageMeta(page, pageSize, cechy.length, res.pagination),
    };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

export type ZdEstimateProductReservationsResult =
  | {
      ok: true;
      summary: ZdEstimateReservationsSummary;
      rows: ZdEstimateReservedZkRow[];
      reservedQtySum: number;
      truncated: boolean;
      scannedApiRows: number;
    }
  | { ok: false; message: string; feedback?: SubiektFeedback };

/**
 * Rozbicie rezerwacji magazynowej towaru na konkretne ZK (status 7).
 * GET /orders/zd/estimate/zk?towarId=&tylkoBezRez=false
 */
export async function actionFetchZdEstimateProductReservations(input: {
  twId: number;
}): Promise<ZdEstimateProductReservationsResult> {
  await requireZdEstimateAdmin("read");

  const twId = Math.trunc(Number(input.twId));
  if (!Number.isFinite(twId) || twId <= 0) {
    return { ok: false, message: "Nieprawidłowy identyfikator towaru." };
  }

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  try {
    const fetched = await fetchAllReservedZkRowsForTwId({
      twId,
      fetchPage: fetchSubiektZdEstimateZkPage,
    });
    const rows = fetched.rows;
    return {
      ok: true,
      summary: fetched.summary ?? {
        twId,
        symbol: "",
        name: "",
        stanRez: 0,
        otwarteZkZarezerwowane: 0,
        otwarteZkBezRez: 0,
      },
      rows,
      reservedQtySum: sumZdEstimateReservedZkQuantity(rows),
      truncated: fetched.truncated,
      scannedApiRows: fetched.scannedApiRows,
    };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

/** Podpowiedź z historii: towar wygląda na „na prośbę” albo oznaczony „na prośbę” sprzedaje się jak magazynowy. */
export type ZdOnRequestHint = {
  twId: number;
  summary: string;
  deliveries: number;
  takenWhole: number;
  salesShare: number;
  customers: number;
};

/** Ile towarów listy sprawdzamy w Subiekcie jednym kliknięciem (każdy to osobne zapytanie o sprzedaż). */
const ZD_ON_REQUEST_SCAN_MAX = 150;

/**
 * Kreator → „Tylko na prośbę” → Podpowiedzi: towary bieżącej listy, które po fakturze zakupu w kilka dni bierze
 * w całości jeden klient (kandydaci do oznaczenia), i oznaczone, które kupuje wielu klientów. Tylko odczyt.
 */
export async function actionScanZdOnRequestHints(input: { twIds: number[] }): Promise<
  | { ok: true; candidates: ZdOnRequestHint[]; stockLike: ZdOnRequestHint[]; checked: number; skipped: number }
  | { ok: false; message: string }
> {
  try {
    await requireZdEstimateAdmin("read");
    const ids = [...new Set((input.twIds ?? []).map((x) => Math.trunc(Number(x))).filter((x) => Number.isSafeInteger(x) && x > 0))].slice(0, 2000);
    if (!ids.length) return { ok: true, candidates: [], stockLike: [], checked: 0, skipped: 0 };
    const dataDo = warsawDateKeyDaysAgo(0);
    const dataOd = warsawDateKeyDaysAgo(548);
    const [lines, marked, packaging] = await Promise.all([
      listZdPurchaseLinesForTw(ids, dataOd, 20_000, 20_000),
      query<{ tw: number }>(`SELECT subiekt_tw_id AS tw FROM zd_estimate_on_request WHERE subiekt_tw_id = ANY($1::int[])`, [ids]),
      query<{ tw: number; units: number; mode: string | null }>(
        `SELECT subiekt_tw_id AS tw, units_per_package AS units, document_unit_mode AS mode
           FROM zd_estimate_packaging WHERE subiekt_tw_id = ANY($1::int[])`,
        [ids]
      ),
    ]);
    const markedSet = new Set(marked.rows.map((r) => Number(r.tw)));
    // ZD w paczkach: linia ZD w paczkach, sprzedaż w sztukach.
    const factor = new Map(packaging.rows.map((r) => [Number(r.tw), r.mode === "packages" ? Number(r.units) || 1 : 1]));
    const byTw = new Map<number, typeof lines>();
    for (const l of lines) {
      const list = byTw.get(l.subiektTwId);
      if (list) list.push(l);
      else byTw.set(l.subiektTwId, [l]);
    }
    // Kandydaci: nieoznaczone z dostawą w historii; oznaczone — wszystkie (czy nie są magazynowe).
    const toCheck = ids.filter((tw) => markedSet.has(tw) || (byTw.get(tw)?.length ?? 0) > 0);
    const checkNow = toCheck.slice(0, ZD_ON_REQUEST_SCAN_MAX);
    const candidates: ZdOnRequestHint[] = [];
    const stockLike: ZdOnRequestHint[] = [];
    let next = 0;
    const worker = async () => {
      while (next < checkNow.length) {
        const tw = checkNow[next++]!;
        const sales = await fetchSubiektProductSalesDocs({ towarId: tw, dataOd, dataDo }).catch(() => null);
        if (!sales) continue;
        const f = factor.get(tw) ?? 1;
        const p = detectOnRequestPattern(
          (byTw.get(tw) ?? [])
            .filter(isOnRequestDeliveryArrived)
            .map((l) => ({ date: onRequestDeliveryDate({ fzDate: l.fzDate, zdDate: l.dokDate }) ?? "", pieces: l.qtyInPieces ? l.qty : l.qty * f })),
          sales.rows.map((s, i) => ({
            date: s.date,
            khKey: onRequestCustomerKey(s, s.dokId || i),
            khName: s.khName || s.khSymbol || null,
            pieces: s.qty,
          })),
          dataDo
        );
        const hint: ZdOnRequestHint = {
          twId: tw,
          summary: onRequestPatternSummary(p),
          deliveries: p.deliveries,
          takenWhole: p.takenWhole,
          salesShare: p.salesShare,
          customers: p.customers,
        };
        if (!markedSet.has(tw) && p.likely) candidates.push(hint);
        else if (markedSet.has(tw) && p.stockLike && !p.likely) stockLike.push(hint);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    candidates.sort((a, b) => b.salesShare - a.salesShare || b.takenWhole - a.takenWhole);
    stockLike.sort((a, b) => b.customers - a.customers);
    return { ok: true, candidates, stockLike, checked: checkNow.length, skipped: toCheck.length - checkNow.length };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się sprawdzić listy.") };
  }
}

/** Ustawienia zamawiania jednego towaru — panel dzienny → „Ustawienia towaru”, bez liczenia listy Kreatora. */
export type ZdProductSettings = {
  twId: number;
  /** Tryb: zwykłe liczenie, tylko na prośbę, wykluczony z ZD. */
  mode: "normal" | "onRequest" | "excluded";
  modeNote: string;
  packaging: { unitsPerPackage: number; packageLabel: string; documentUnitMode: ZdPackagingDocumentUnitMode | null; orderMultiple: number | null } | null;
  minStockSzt: number | null;
  /** Para opakowanie ↔ sztuka (edycja w Kreatorze → Reguły → Pary). */
  pair: { role: "pack" | "piece"; twinTwId: number; twinSymbol: string | null; twinNazwa: string; unitsPerPack: number } | null;
  note: string;
};

export async function actionGetZdProductSettings(input: { twId: number }): Promise<
  { ok: true; settings: ZdProductSettings } | { ok: false; message: string }
> {
  try {
    await requireZdEstimateAdmin("read");
    const twId = Math.trunc(Number(input.twId));
    if (!Number.isSafeInteger(twId) || twId <= 0) return { ok: false, message: "Nieprawidłowy identyfikator towaru." };
    const { fetchZdEstimateMinStockOne } = await import("@/lib/data/zd-estimate-min-stock");
    const { fetchZdEstimatePackagingOne } = await import("@/lib/data/zd-estimate-packaging");
    const { fetchZdProductPairByTwId } = await import("@/lib/data/zd-product-pairs");
    const [exclusion, onRequest, packaging, minStock, pair, note] = await Promise.all([
      fetchZdEstimateExclusion(twId),
      fetchZdEstimateOnRequest(twId),
      fetchZdEstimatePackagingOne(twId),
      fetchZdEstimateMinStockOne(twId),
      fetchZdProductPairByTwId(twId),
      fetchSubiektProductNote(twId),
    ]);
    const isPack = pair?.packTwId === twId;
    return {
      ok: true,
      settings: {
        twId,
        mode: exclusion ? "excluded" : onRequest ? "onRequest" : "normal",
        modeNote: exclusion?.note ?? onRequest?.note ?? "",
        packaging: packaging
          ? {
              unitsPerPackage: packaging.unitsPerPackage,
              packageLabel: packaging.packageLabel,
              documentUnitMode: packaging.documentUnitMode ?? null,
              orderMultiple: packaging.orderMultiple ?? null,
            }
          : null,
        minStockSzt: minStock?.minStockSzt ?? null,
        pair: pair
          ? {
              role: isPack ? "pack" : "piece",
              twinTwId: isPack ? pair.pieceTwId : pair.packTwId,
              twinSymbol: isPack ? pair.pieceSymbol : pair.packSymbol,
              twinNazwa: isPack ? pair.pieceNazwa : pair.packNazwa,
              unitsPerPack: pair.unitsPerPack,
            }
          : null,
        note,
      },
    };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać ustawień towaru.") };
  }
}

const ZD_PRODUCT_NOTE_MAX_LEN = 1000;

/** Karta produktu w Kreatorze: notatka zakupów przy towarze (progi cenowe, uwagi do zamawiania). */
export async function actionGetZdProductNote(input: { twId: number }): Promise<{ ok: true; note: string } | { ok: false; message: string }> {
  try {
    await requireZdEstimateAdmin("read");
    const twId = Math.trunc(Number(input.twId));
    if (!Number.isSafeInteger(twId) || twId <= 0) return { ok: false, message: "Nieprawidłowy identyfikator towaru." };
    return { ok: true, note: await fetchSubiektProductNote(twId) };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać notatki.") };
  }
}

export async function actionSaveZdProductNote(input: {
  twId: number;
  note: string;
  symbol?: string | null;
  name?: string | null;
}): Promise<{ ok: true; note: string } | { ok: false; message: string }> {
  try {
    await requireZdEstimateAdmin("mutate");
    const twId = Math.trunc(Number(input.twId));
    if (!Number.isSafeInteger(twId) || twId <= 0) return { ok: false, message: "Nieprawidłowy identyfikator towaru." };
    const note = String(input.note ?? "").trim();
    if (note.length > ZD_PRODUCT_NOTE_MAX_LEN) {
      return { ok: false, message: `Notatka może mieć najwyżej ${ZD_PRODUCT_NOTE_MAX_LEN} znaków.` };
    }
    const clip = (v: string | null | undefined) => (v == null ? null : String(v).trim().slice(0, 200) || null);
    await saveSubiektProductNote({ subiektTwId: twId, note, symbol: clip(input.symbol), name: clip(input.name) });
    revalidatePath("/admin/produkty");
    return { ok: true, note };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się zapisać notatki.") };
  }
}

/**
 * Karta produktu: sprzedaż dokument po dokumencie (Subiekt, 12 mies.) i nasze zakupy (linie ZD
 * z nocnego harvestu). Para: obie strony, sprzedaż paczek przeliczona na sztuki.
 * Każda połowa może się nie udać osobno — karta pokazuje, co jest.
 */
export async function actionFetchZdEstimateProductHistory(input: {
  twId: number;
  pair?: { twinTwId: number; unitsPerPack: number } | null;
}): Promise<{
  sales: { ok: true; rows: ZdProductSaleRow[]; truncated: boolean } | { ok: false; message: string };
  purchases: { ok: true; rows: ZdProductPurchaseRow[] } | { ok: false; message: string };
}> {
  await requireZdEstimateAdmin("read");
  const twId = Math.trunc(Number(input.twId));
  if (!Number.isSafeInteger(twId) || twId <= 0) {
    const bad = { ok: false as const, message: "Nieprawidłowy identyfikator towaru." };
    return { sales: bad, purchases: bad };
  }
  const twinTwId = Math.trunc(Number(input.pair?.twinTwId));
  const ratio = Number(input.pair?.unitsPerPack);
  const pair =
    Number.isSafeInteger(twinTwId) && twinTwId > 0 && twinTwId !== twId && Number.isFinite(ratio) && ratio > 0 && ratio <= 100_000
      ? { twinTwId, ratio }
      : null;
  const sides = pair ? [{ tw: twId, factor: pair.ratio }, { tw: pair.twinTwId, factor: 1 }] : [{ tw: twId, factor: 1 }];
  // 12 miesięcy kalendarzowych (bieżący niepełny), żeby „N z 12 mies.” się zgadzało.
  const dataDo = warsawDateKeyDaysAgo(0);
  const [y, m] = dataDo.split("-").map(Number) as [number, number];
  const startMonth = new Date(Date.UTC(y, m - 1 - 11, 1));
  const dataOd = startMonth.toISOString().slice(0, 10);

  const salesP = (async () => {
    try {
      const parts = await Promise.all(
        sides.map(async (side) => {
          const r = await fetchSubiektProductSalesDocs({ towarId: side.tw, dataOd, dataDo });
          return {
            truncated: r.truncated,
            rows: r.rows.map(
              (d): ZdProductSaleRow => ({
                rola: d.rola,
                dokNr: d.dokNr,
                date: d.date,
                khId: d.khId,
                khSymbol: d.khSymbol,
                khName: d.khName,
                pieces: d.qty * side.factor,
              })
            ),
          };
        })
      );
      const rows = parts.flatMap((p) => p.rows).sort((a, b) => b.date.localeCompare(a.date));
      return { ok: true as const, rows, truncated: parts.some((p) => p.truncated) };
    } catch (e) {
      return { ok: false as const, message: feedbackFromException(e).message };
    }
  })();

  const purchasesP = loadZdProductPurchases(sides.map((s) => s.tw), dataOd);

  const [sales, purchases] = await Promise.all([salesP, purchasesP]);
  return { sales, purchases };
}

const ZD_PRODUCT_PURCHASES_ALL_SINCE = "2000-01-01";
const ZD_PRODUCT_PURCHASES_ALL_LIMIT = 500;

async function loadZdProductPurchases(
  twIds: number[],
  since: string,
  limit?: number
): Promise<{ ok: true; rows: ZdProductPurchaseRow[] } | { ok: false; message: string }> {
  try {
    const rows = await listZdPurchaseLinesForTw(twIds, since, limit, limit);
    return {
      ok: true as const,
      rows: rows.map((r): ZdProductPurchaseRow => ({
        twId: r.subiektTwId,
        dokNr: r.dokNr,
        date: r.dokDate,
        qty: r.qty,
        priceNet: r.priceNet,
        qtyInPieces: r.qtyInPieces === true,
        fzDate: r.fzDate ?? null,
        fzNr: r.fzNr ?? null,
        fzCount: r.fzCount ?? 0,
        zdDone: r.zdDone ?? null,
      })),
    };
  } catch (e) {
    const missingTable = isUndefinedTableError(e);
    return {
      ok: false as const,
      message: missingTable
        ? "Historia zakupów pojawi się po wgraniu migracji 189 i nocnym odczycie ZD."
        : "Historia zakupów niedostępna (błąd bazy).",
    };
  }
}

/**
 * Karta produktu, „Starsze zakupy”: cała historia ZD towaru z kopii (nocny odczyt + migracja 189),
 * nie tylko 12 miesięcy — ilości i ceny z lat wcześniejszych. Ta sama kopia, więc bez Subiekta.
 */
export async function actionFetchZdProductOlderPurchases(input: {
  twId: number;
  pair?: { twinTwId: number; unitsPerPack: number } | null;
}): Promise<{ ok: true; rows: ZdProductPurchaseRow[]; since: string | null; truncated: boolean } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("read");
  const twId = Math.trunc(Number(input.twId));
  if (!Number.isSafeInteger(twId) || twId <= 0) return { ok: false, message: "Nieprawidłowy identyfikator towaru." };
  const twinTwId = Math.trunc(Number(input.pair?.twinTwId));
  const twIds = Number.isSafeInteger(twinTwId) && twinTwId > 0 && twinTwId !== twId ? [twId, twinTwId] : [twId];
  const res = await loadZdProductPurchases(twIds, ZD_PRODUCT_PURCHASES_ALL_SINCE, ZD_PRODUCT_PURCHASES_ALL_LIMIT);
  if (!res.ok) return res;
  const dates = res.rows.map((r) => r.date).filter((d): d is string => Boolean(d)).sort();
  return { ok: true, rows: res.rows, since: dates[0] ?? null, truncated: res.rows.length >= ZD_PRODUCT_PURCHASES_ALL_LIMIT };
}

/** Lista „Do ZD” strategii „jak dotąd” (te same reguły co nocny przebieg) do porównania w Kreatorze. */
function summarizeClassicCompare(
  e: Extract<Awaited<ReturnType<typeof runZdOrderEngine>>, { ok: true }>,
  lines: ManualZdEstimateResult["pozycje"]
): ZdClassicCompare {
  const list = buildZdOrderList({
    lines,
    packagingLookup: e.packagingLookup,
    hardExcludedTwIds: e.hardExcludedTwIds,
    onRequestTwIds: e.onRequestTwIds,
    productPairs: e.productPairs,
    bomRefs: e.bomRefs,
    missingBomTwIds: e.missingBomTwIds,
    teethTwIds: e.teethTwIds,
    pendingIndividuals: e.pendingIndividuals,
    prosbaReservedByTwId: e.prosbaReservedByTwId ?? new Map(),
    extrasPolicy: e.extrasPolicy,
    minStockByTwId: e.minStockByTwId,
  });
  const byTwId: ZdClassicCompare["byTwId"] = {};
  let pieces = 0;
  for (const l of list.lines) {
    if (!(l.zdUnits > 0)) continue;
    byTwId[l.line.tw_Id] = { units: l.zdUnits, pieces: l.piecesArriving };
    pieces += l.piecesArriving;
  }
  return { byTwId, lineCount: Object.keys(byTwId).length, pieces };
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

/** Propozycje automatu dostawcy (najnowsze pierwsze) — baner i historia w Kreatorze. */
export async function actionListZdAutoProposals(input: {
  supplierId: string;
}): Promise<{ ok: true; proposals: ZdAutoProposal[] } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("read");
  const supplierId = String(input.supplierId ?? "").trim();
  if (!UUID_RE.test(supplierId)) return { ok: false, message: "Nieprawidłowy dostawca." };
  try {
    return { ok: true, proposals: await listZdAutoProposals(supplierId, 20) };
  } catch (e) {
    if (isUndefinedTableError(e)) return { ok: true, proposals: [] };
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać propozycji.") };
  }
}

/** „Przygotuj propozycję teraz” — przelicza dostawcę strategią testową i zapisuje propozycję. */
export async function actionCreateZdAutoProposalNow(input: {
  supplierId: string;
  /** Panel „Sprawdź i wyślij”: przelicz tę propozycję w miejscu zamiast tworzyć nową. */
  refreshProposalId?: string | null;
}): Promise<{ ok: true; proposal: ZdAutoProposal | null } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("mutate");
  const supplierId = String(input.supplierId ?? "").trim();
  if (!UUID_RE.test(supplierId)) return { ok: false, message: "Nieprawidłowy dostawca." };
  try {
    const policy = await fetchZdSupplierOrderPolicy(supplierId);
    if (policy.strategy === "classic") return { ok: false, message: "Najpierw włącz strategię testową dla dostawcy." };
    const refreshId = String(input.refreshProposalId ?? "").trim();
    const result = await createZdAutoProposalNow(supplierId, { refreshProposalId: UUID_RE.test(refreshId) ? refreshId : null });
    if (result.status !== "ok") {
      const why = {
        no_scope: "Dostawca nie ma zakresu (grupy / cechy) w Kreatorze.",
        no_run: "Brak porannej analizy braków - uruchom ją raz w panelu Braki.",
        not_configured: "Brak połączenia z Subiektem (host kreatora ZD).",
      } as const;
      return { ok: false, message: why[result.status] };
    }
    const p = result.proposal;
    if (!p) return { ok: false, message: "Propozycja nie została policzona - spróbuj ponownie." };
    if (p.kind === "created") return { ok: true, proposal: await fetchZdAutoProposalById(p.id) };
    if (p.kind === "nothing_to_order") {
      // Rano była propozycja, teraz nic do zamówienia — karta w panelu dziennym nie może czekać dalej.
      if ((await expirePendingZdAutoProposals(supplierId)) > 0) revalidateAfterZdEstimateMark();
      return { ok: true, proposal: null };
    }
    if (p.kind === "skipped") return { ok: false, message: p.reason };
    if (p.kind === "error") return { ok: false, message: `Nie udało się zapisać propozycji: ${p.message}` };
    return { ok: false, message: "Automat ZD jest wyłączony dla tego dostawcy - włącz go w karcie dostawcy (sekcja Automat ZD) albo w Strategii dostawcy w Kreatorze." };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się przygotować propozycji.") };
  }
}

/**
 * „Wysłałem ręcznie” w panelu wysyłki ZD: zamówienie automatu z tym ZD poszło do dostawcy (etap „sent”
 * w panelu dziennym). ZD spoza automatu — nic. Wysyłkę z Gmaila OnTime zapisuje sama (supplier_order_emails).
 */
export async function actionMarkZdAutoProposalSentManually(input: { dokId: number; supplierId: string }): Promise<{ ok: boolean }> {
  await requireZdEstimateAdmin("mutate");
  const dokId = Math.trunc(Number(input.dokId));
  const supplierId = String(input.supplierId ?? "").trim();
  if (!(dokId > 0 && dokId <= 2_147_483_647) || !UUID_RE.test(supplierId)) return { ok: false };
  try {
    const done = await markZdAutoProposalSent(dokId, supplierId, "manual");
    if (done) revalidateAfterZdEstimateMark();
    return { ok: true };
  } catch (e) {
    console.warn("[zd-auto-proposal] wysłane ręcznie", dokId, e);
    return { ok: false };
  }
}

/** Odrzucenie propozycji z powodem (akceptacja zapisuje się sama przy Utwórz ZD). */
export async function actionRejectZdAutoProposal(input: {
  id: string;
  supplierId: string;
  note: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await requireZdEstimateAdmin("mutate");
  const supplierId = String(input.supplierId ?? "").trim();
  const id = String(input.id ?? "").trim();
  if (!UUID_RE.test(supplierId) || !UUID_RE.test(id)) return { ok: false, message: "Nieprawidłowa propozycja." };
  const note = String(input.note ?? "").trim().slice(0, 500);
  if (!note) return { ok: false, message: "Napisz krótko, dlaczego odrzucasz - to uczy automat." };
  try {
    const done = await decideZdAutoProposal({ id, supplierId, status: "rejected", note, decidedBy: user.id });
    return done ? { ok: true } : { ok: false, message: "Propozycja nie czeka już na decyzję." };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się zapisać decyzji.") };
  }
}

/** Prośba handlowca przy pozycji propozycji — kto, ile i dla kogo czeka na towar. */
export type ZdAutoProposalProsba = {
  orderId: string;
  salesPersonName: string;
  qty: number;
  clientName: string | null;
  zkNumber: string | null;
  note: string | null;
  /** Nazwa z prośby, gdy dopasowana po kodzie/parze do innego zapisu niż nazwa towaru. */
  products: string;
};

/**
 * Panel propozycji: prośby handlowców przy pozycjach — to samo dopasowanie, które „Utwórz ZD” zrobi przy
 * zatwierdzeniu (bieżące prośby „Nowe”, pary i zestawy jak w Kreatorze). Tylko odczyt.
 */
export async function actionGetZdAutoProposalProsby(input: {
  supplierId: string;
  proposalId: string;
}): Promise<
  | { ok: true; byTwId: Record<string, ZdAutoProposalProsba[]>; truncated: boolean }
  | { ok: false; message: string }
> {
  try {
    await requireZdEstimateAdmin("read");
    const supplierId = String(input.supplierId ?? "").trim();
    const proposalId = String(input.proposalId ?? "").trim();
    if (!UUID_RE.test(supplierId) || !UUID_RE.test(proposalId)) return { ok: false, message: "Nieprawidłowa propozycja." };
    const proposal = await fetchZdAutoProposalById(proposalId);
    if (!proposal || proposal.supplierId !== supplierId) return { ok: false, message: "Propozycja zmieniła się w międzyczasie - przelicz ją ponownie." };
    const scope = groupZdEstimateScopesBySupplier(await listZdEstimateSupplierScopes()).get(supplierId)?.[0];
    if (!scope) return { ok: false, message: "Dostawca nie ma zakresu w Kreatorze ZD." };
    const [pending, pairs, boms, teeth] = await Promise.all([
      fetchZdEstimatePendingIndividualOrders(supplierId),
      fetchZdProductPairs(),
      fetchZdProductBoms(),
      fetchTeethProductTwIdSet(),
    ]);
    const built = buildZdCreateInputFromAutoProposal({
      lines: proposal.lines,
      scope,
      pendingOrders: pending.orders,
      serviceOrderIds: proposal.serviceOrderIds,
      pairs,
      boms: bomRowsToRefs(boms),
      teethTwIds: teeth,
    });
    const byTwId: Record<string, ZdAutoProposalProsba[]> = {};
    for (const [twId, extra] of built.extras.byTwId) {
      byTwId[String(twId)] = extra.requests.map((r) => ({
        orderId: r.orderId,
        salesPersonName: r.salesPersonName,
        qty: r.qty,
        clientName: r.salesClientName ?? null,
        zkNumber: r.sourceZkNumber ?? null,
        note: r.requestNote,
        products: r.products,
      }));
    }
    return { ok: true, byTwId, truncated: pending.truncated };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać próśb.") };
  }
}

/**
 * Panel dzienny: „Akceptuj” propozycję automatu — tworzy ZD z jej linii tak, jak Kreator
 * zrobiłby z tej listy (zakres dostawcy, prośby katalogowe i usługi). Zwraca sesję panelu po
 * utworzeniu (wysyłka, termin, Główne, plan). Akceptacja propozycji zapisuje się w create.
 */
/** Szybka blokada w procesie; właściwa jest w bazie (claimZdAutoProposalCreate). */
const acceptingProposalIds = new Set<string>();

/** Akceptacja propozycji automatu. `requestKey` jak w `actionCreateZdFromEstimate`. */
export async function actionAcceptZdAutoProposal(
  input: Parameters<typeof acceptZdAutoProposal>[0] & { requestKey?: string | null }
): ReturnType<typeof acceptZdAutoProposal> {
  const user = await requireZdEstimateAdmin("mutate");
  return oncePerRequest(`zd-accept:${user.id}`, requestKey(input.requestKey), () => acceptZdAutoProposal(input));
}

async function acceptZdAutoProposal(input: {
  supplierId: string;
  proposalId: string;
  /** Korekty z panelu: twId → jednostki ZD (0 = usuń); tylko towary z propozycji. */
  edits?: Record<string, number> | null;
  /** Odłożona propozycja (minimum / darmowa dostawa) — tylko po jawnym „Utwórz ZD mimo to”. */
  acceptDeferred?: boolean;
}): Promise<
  | { ok: true; session: ZdPostCreateSession }
  /** unknownOutcome: Subiekt nie potwierdził zapisu w czasie — ZD mogło powstać, bez ponowienia. */
  | { ok: false; message: string; title?: string; unknownOutcome?: boolean }
> {
  await requireZdEstimateAdmin("mutate");
  const supplierId = String(input.supplierId ?? "").trim();
  const proposalId = String(input.proposalId ?? "").trim();
  if (!UUID_RE.test(supplierId) || !UUID_RE.test(proposalId)) {
    return { ok: false, message: "Nieprawidłowa propozycja." };
  }
  // Dwie zakładki / dwie osoby: drugie kliknięcie nie może utworzyć drugiego ZD na LIVE.
  if (acceptingProposalIds.has(proposalId)) {
    return { ok: false, message: "Ta propozycja właśnie się zatwierdza - poczekaj na wynik." };
  }
  acceptingProposalIds.add(proposalId);
  try {
    // Ta propozycja, wciąż otwarta — przeliczenie w panelu zmienia ją w miejscu, a nowsza wygasza starsze.
    const found = await fetchZdAutoProposalById(proposalId);
    const proposal = found?.supplierId === supplierId ? found : null;
    const open = proposal?.status === "pending" || (proposal?.status === "deferred" && input.acceptDeferred === true);
    if (!proposal || !open) {
      return {
        ok: false,
        message:
          proposal?.id === proposalId && proposal.status === "deferred"
            ? "Propozycja jest odłożona na kolejny cykl - zatwierdź ją świadomie „mimo to”."
            : "Propozycja zmieniła się w międzyczasie - przelicz ją ponownie.",
      };
    }
    const scope = groupZdEstimateScopesBySupplier(await listZdEstimateSupplierScopes()).get(supplierId)?.[0];
    if (!scope) return { ok: false, message: "Dostawca nie ma zakresu w Kreatorze ZD." };
    const [pending, pairs, boms, teeth, supplierRow] = await Promise.all([
      fetchZdEstimatePendingIndividualOrders(supplierId),
      fetchZdProductPairs(),
      fetchZdProductBoms(),
      fetchTeethProductTwIdSet(),
      createAdminClient().from("suppliers").select("name").eq("id", supplierId).maybeSingle(),
    ]);
    // Jak blokada „Utwórz ZD” w Kreatorze: z niepełną listą próśb część mogłaby nie wejść.
    if (pending.truncated) return { ok: false, message: ZD_ESTIMATE_UI.createGatePendingIndividualsTruncated };
    const edited = applyZdAutoProposalEdits(proposal.lines, input.edits);
    if (!edited.ok) return { ok: false, message: edited.message };
    const built = buildZdCreateInputFromAutoProposal({
      lines: edited.lines,
      scope,
      pendingOrders: pending.orders,
      serviceOrderIds: proposal.serviceOrderIds,
      pairs,
      boms: bomRowsToRefs(boms),
      teethTwIds: teeth,
    });
    if (!built.lines.length) return { ok: false, message: "Propozycja nie ma pozycji do zamówienia." };

    // Atomowo w bazie: druga zakładka / instancja albo propozycja po timeoucie nie utworzy drugiego ZD.
    const claim = await claimZdAutoProposalCreate(proposal.id, supplierId);
    if (claim === "busy") {
      return {
        ok: false,
        unknownOutcome: true,
        message:
          "Ta propozycja jest już zatwierdzana albo poprzednia próba nie dostała potwierdzenia z Subiekta - przelicz ją na nowo (uwzględni ZD, jeśli powstało).",
      };
    }
    if (claim === "unsupported") console.warn("[zd-auto-proposal:accept] brak migracji 193 - tylko blokada w procesie");

    // Kliknięcie „Utwórz ZD” w oknie akceptacji jest jawnym potwierdzeniem zapisu na LIVE.
    let res: Awaited<ReturnType<typeof actionCreateZdFromEstimate>>;
    try {
      res = await actionCreateZdFromEstimate({
      supplierId,
      // Jak Kreator: nazwa zakresu w uwagach (domyślne z serwera ma tylko numer grupy).
      uwagi: defaultZdCreateUwagi({
        scopeMode: built.scopeMode,
        scopeLabel: scope.label || null,
        dateKey: warsawNowParts().dateKey,
      }),
      scopeMode: built.scopeMode,
      grtId: built.grtId,
      cechaId: built.cechaId,
      lines: built.lines,
      lineMeta: built.lineMeta,
      confirmLiveCreate: true,
      individualCatalogOrderIds: built.individualCatalogOrderIds,
      individualServiceOrderIds: built.individualServiceOrderIds,
      autoProposalId: proposal.id,
      });
    } catch (e) {
      // Wyjątek w trakcie zapisu = wynik nieznany; blokada w bazie zostaje.
      return { ok: false, unknownOutcome: true, message: userFacingErrorText(e, "Nie udało się utworzyć ZD z propozycji.") };
    }
    if (!res.ok) {
      // Tylko odrzucenie walidacji na pewno nie zapisało dokumentu. Timeout, zerwane połączenie,
      // błąd Sfery: ZD mogło powstać — blokada zostaje (nowe przeliczenie da nową propozycję).
      if (res.code !== "validation") return { ok: false, message: res.message, title: res.title, unknownOutcome: true };
      if (claim === "claimed") await releaseZdAutoProposalCreate(proposal.id);
      return { ok: false, message: res.message, title: res.title };
    }
    // Karta propozycji znika z panelu dziennego także u innych osób.
    revalidateAfterZdEstimateMark();

    const markFreeze = buildZdPostCreateMarkFreeze({
      catalogOrderIds: res.acceptedCatalogOrderIds ?? built.individualCatalogOrderIds,
      includedServiceOrderIds: res.includedServiceOrderIds ?? [],
      omittedServiceCount: res.omittedServiceCount,
      serviceLines: built.extras.serviceLines,
      catalogByTwId: built.extras.byTwId,
    });
    const supplierName = String((supplierRow.data as { name?: string } | null)?.name ?? "").trim() || "Dostawca";
    return {
      ok: true,
      session: buildZdPostCreateSessionFromCreate({
        supplierId,
        supplierName,
        fromDaily: true,
        dokId: res.dokId,
        dokNrPelny: res.dokNrPelny,
        lineCount: res.lineCount,
        snapshotOk: res.snapshotOk,
        snapshotMessage: res.snapshotMessage,
        previewLines: edited.lines.map((l) => ({
          twId: l.twId,
          symbol: l.symbol,
          nazwa: l.nazwa,
          ilosc: l.zdUnits,
          packagingHint: l.unitLabel !== "szt" ? l.unitLabel : null,
          individualExtraPieces: l.prosbaPieces,
          piecesArriving: l.pieces,
        })),
        createdLines: res.createdLines,
        markFreeze,
        bumped: res.bumped,
        composedUwagi: res.composedUwagi ?? null,
      }),
    };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się utworzyć ZD z propozycji.") };
  } finally {
    acceptingProposalIds.delete(proposalId);
  }
}

/** Strategia zamawiania dostawcy (Kreator: chip „Strategia” przy zakresie). */
export async function actionGetZdSupplierOrderPolicy(input: {
  supplierId: string;
}): Promise<{ ok: true; policy: ZdSupplierOrderPolicyRow } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("read");
  const supplierId = String(input.supplierId ?? "").trim();
  if (!UUID_RE.test(supplierId)) return { ok: false, message: "Nieprawidłowy dostawca." };
  try {
    return { ok: true, policy: await fetchZdSupplierOrderPolicy(supplierId) };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać strategii dostawcy.") };
  }
}

export async function actionSaveZdSupplierOrderPolicy(input: {
  supplierId: string;
  strategy: ZdDemandStrategy;
  targetDays: number | null;
  cycleDays: number | null;
  /** 0 = bez propozycji automatu; 1+ = propozycje (`auto_proposals`), 2–4 zapisane na kolejne wdrożenia. */
  autoLevel: ZdAutoLevel;
  /** „HH:MM” — odcięcie dla handlowców (dzień przed wysyłką). */
  cutoffTime: string;
  /** Reguła tempa automatu (mig. 223); brak = bez zmiany. Zmiana zeruje pamięć korekt (liczy się od teraz). */
  rateMode?: ZdDemandRateMode;
}): Promise<
  { ok: true; policy: ZdSupplierOrderPolicyRow; warning: string | null } | { ok: false; message: string }
> {
  const user = await requireZdEstimateAdmin("mutate");
  const supplierId = String(input.supplierId ?? "").trim();
  if (!UUID_RE.test(supplierId)) return { ok: false, message: "Nieprawidłowy dostawca." };
  const strategy: ZdDemandStrategy = input.strategy === "max30_90" ? "max30_90" : "classic";
  const days = input.targetDays == null ? null : Math.trunc(Number(input.targetDays));
  const cycle = input.cycleDays == null ? null : Math.trunc(Number(input.cycleDays));
  if (days != null && !(days >= 1 && days <= 180)) return { ok: false, message: "Dni zapasu: od 1 do 180." };
  if (cycle != null && !(cycle >= 1 && cycle <= 60)) return { ok: false, message: "Co ile dni: od 1 do 60." };
  const autoLevel = Number(input.autoLevel);
  if (!(Number.isInteger(autoLevel) && autoLevel >= 0 && autoLevel <= 4)) return { ok: false, message: "Stopień automatu: od 0 do 4." };
  const cutoffTime = parseZdCutoffTime(input.cutoffTime);
  if (!cutoffTime) return { ok: false, message: "Godzina odcięcia: format GG:MM." };
  if (autoLevel > 0 && strategy === "classic") return { ok: false, message: "Propozycje automatu wymagają strategii testowej." };
  try {
    // Cykl i cel automatu dobiera tylko backtest (actionApplyZdBacktestSettings) — tu zostają te, które już są.
    let targetDays = strategy === "classic" ? null : days;
    let cycleDays = cycle;
    if (strategy === "max30_90") {
      const current = await fetchZdSupplierOrderPolicy(supplierId);
      // Także strategia bez propozycji (stopień 0): włączenie propozycji to włączenie automatu — tylko z backtestu.
      if (current.strategy === "classic" || (autoLevel >= 1 && !current.autoProposals)) {
        return { ok: false, message: "Automat włączasz z backtestu - on sam dobierze, co ile dni zamawiać i na jaki zapas." };
      }
      targetDays = current.targetDays;
      cycleDays = current.cycleDays;
    }
    if (autoLevel > 0 && cycleDays == null) return { ok: false, message: "Propozycje automatu wymagają cyklu - policz backtest." };
    const { policy, warning } = await upsertZdSupplierOrderPolicy({
      supplierId,
      strategy,
      targetDays,
      cycleDays,
      autoProposals: autoLevel >= 1,
      autoLevel: autoLevel as ZdAutoLevel,
      cutoffTime,
      updatedBy: user.id,
    });
    if (strategy === "max30_90" && (input.rateMode === "max" || input.rateMode === "trend") && input.rateMode !== (policy.rateMode ?? "max")) {
      const changed = await setZdSupplierRateMode({ supplierId, rateMode: input.rateMode, updatedBy: user.id });
      if (!changed) {
        return {
          ok: true,
          policy,
          warning: "Zapisano bez trybu tempa - baza nie ma jeszcze migracji 223_zd_policy_rate_mode.sql (Admin → Migracje).",
        };
      }
      return { ok: true, policy: await fetchZdSupplierOrderPolicy(supplierId), warning };
    }
    return { ok: true, policy, warning };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się zapisać strategii dostawcy.") };
  }
}

/**
 * Zarezerwowane ZK dla kandydatów overlap (prośba + tw_StanRez).
 * Fail-open: brak / błąd dla jednego tw = bez korekty tego tw.
 */
export async function actionFetchZdEstimateProsbaReservationOverlap(input: {
  twIds: number[];
  /** Karty źródłowe rezerwacji (para, zestaw „Składamy”) — jak w Policz na serwerze. */
  sources?: [number, { twId: number; factor: number; capQty?: number }[]][];
}): Promise<
  | {
      ok: true;
      reservedByTwId: Record<string, ZdEstimateReservedOverlapSlice[]>;
    }
  | { ok: false; message: string; feedback?: SubiektFeedback }
> {
  await requireZdEstimateAdmin("read");

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  // Limity wejścia z przeglądarki: lista kandydatów i źródła rezerwacji (para + kilka zestawów).
  const twIds = (Array.isArray(input.twIds) ? input.twIds : [])
    .map((t) => Math.trunc(Number(t)) || 0)
    .filter((t) => t > 0)
    .slice(0, 2000);
  const sources: ZdOverlapReservationSources = new Map();
  for (const entry of (Array.isArray(input.sources) ? input.sources : []).slice(0, 2000)) {
    const target = Math.trunc(Number(entry?.[0])) || 0;
    const list = (Array.isArray(entry?.[1]) ? entry[1] : [])
      .slice(0, 50)
      .map((x) => {
        // capQty: limit rezerwacji zestawu (pokrycie wyłączone) — bez niego podgląd odejmowałby
        // wszystkie rezerwacje zestawu, a Policz i Utwórz ZD tylko część ponad stan.
        const cap = Number(x?.capQty);
        return {
          twId: Math.trunc(Number(x?.twId)) || 0,
          factor: Number(x?.factor) || 0,
          ...(x?.capQty != null && Number.isFinite(cap) && cap >= 0 ? { capQty: cap } : {}),
        };
      })
      .filter((x) => x.twId > 0 && x.factor > 0 && x.factor <= 1_000_000);
    if (target > 0 && list.length) sources.set(target, list);
  }
  try {
    const fetched = await fetchReservedOverlapSlicesByTwIds(reservationSourceTwIds(twIds, sources).slice(0, 2000));
    // Przy błędach per-tw zwracamy ok:false żeby Workbench nie trzymał
    // „pustego resolve” i mógł spróbować ponownie.
    if (fetched.hadFetchErrors) {
      return {
        ok: false,
        message:
          "Nie udało się wczytać części rezerwacji ZK do korekty próśb. Spróbuj ponownie.",
      };
    }
    return {
      ok: true,
      reservedByTwId: reservedOverlapMapToDto(mergeReservedSlicesBySources(fetched.reservedByTwId, twIds, sources)),
    };
  } catch (e) {
    const feedback = feedbackFromException(e);
    return { ok: false, message: feedback.message, feedback };
  }
}

export async function actionRunZdEstimateManual(
  input: ZdEstimateRunInput
): Promise<ZdEstimateRunResult> {
  const user = await requireZdEstimateAdmin("read");
  let progressId: string | null = isValidZdEstimateRunProgressId(input.progressId)
    ? input.progressId.trim()
    : null;
  // Sync register before any network await — poll must see the row immediately.
  if (progressId) {
    const reg = registerZdEstimateRunProgress({
      progressId,
      ownerUserId: user.id,
    });
    if (!reg.ok) {
      // Never steal another admin's slot — continue Policz without live progress.
      progressId = null;
    }
  }
  const touchProgress = (
    patch: Parameters<typeof updateZdEstimateRunProgress>[2]
  ) => {
    if (!progressId) return;
    updateZdEstimateRunProgress(progressId, user.id, patch);
  };
  const failProgress = (message?: string | null) => {
    if (!progressId) return;
    failZdEstimateRunProgress(progressId, user.id, message);
  };

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    failProgress(orders.message);
    const feedback = getSubiektFeedback("not_configured", {
      title: "Brak hosta ORDERS",
      message: orders.message,
      hint: `Ustaw SUBIEKT_API_ORDERS_BASE_URL na :${SUBIEKT_ORDERS_LIVE_PORT} (live / aktualna baza) lub :${SUBIEKT_ORDERS_TEST_PORT} (test).`,
    });
    return { ok: false, message: orders.message, feedback };
  }

  const scope = resolveZdEstimateRunScope({
    mode: input.mode,
    grupaId: input.grupaId,
    cechaId: input.cechaId,
  });
  if (!scope.ok) {
    failProgress(scope.message);
    const feedback = getSubiektFeedback("empty_query", {
      title: scope.title,
      message: scope.message,
    });
    return { ok: false, message: feedback.message, feedback };
  }

  const dniZapasu = Math.round(Number(input.dniZapasu));
  if (!Number.isFinite(dniZapasu) || dniZapasu < 1 || dniZapasu > 730) {
    failProgress("Niepoprawny zapas");
    const feedback = getSubiektFeedback("empty_query", {
      title: "Niepoprawny zapas",
      message: "Okres zapasu (dni) musi być w zakresie 1-730.",
    });
    return { ok: false, message: feedback.message, feedback };
  }

  const todayKey = warsawNowParts().dateKey;
  let dataDo = normalizeDateKey(input.dataDo) ?? todayKey;
  const dataOdInput = normalizeDateKey(input.dataOd);

  const zapasMin = Math.max(0, Number(input.zapasMin) || 0);
  const started = Date.now();

  try {
    // Opcja czasu dostawy: dłuższy horyzont celu, to samo okno sprzedaży.
    // Czas dostawy dostawcy liczymy zawsze (kolumna „Starczy” pokazuje go jako kreskę),
    // ale horyzont celu zmienia tylko zaznaczona opcja „Do kolejnej dostawy”.
    let supplierHorizon: import("@/lib/orders/zd-order-horizon").ZdOrderHorizon | null = null;
    // Dni z karty = zwykłe zamówienie (jak automat). Więcej w polu = ręcznie podniesiony zapas.
    // Karta bez liczby („w razie potrzeby”): dni z pola są zwykłym zamówieniem.
    let supplierCardDays: number | null = null;
    const horizonSupplierId = String(input.supplierId ?? "").trim();
    if (horizonSupplierId) {
      try {
        const [supplier] = await fetchSuppliersWithSchedules(undefined, {
          activeOnly: false,
          supplierIds: [horizonSupplierId],
        });
        if (supplier) {
          supplierCardDays = stockPeriodToDniZapasu(
            supplier.stock_raw,
            supplier.stock != null ? Number(supplier.stock) : null
          );
          supplierHorizon =
            (
              await loadZdOrderHorizons({
                suppliers: [supplier],
                stockDaysBySupplierId: new Map([[supplier.id, dniZapasu]]),
                todayKey,
              })
            ).get(supplier.id) ?? null;
        }
      } catch (e) {
        // Bez opcji horyzontu brak czasu dostawy to tylko brak kreski — nie blokuje Policz.
        if (input.leadTimeHorizon === true) throw e;
      }
    }
    // Bez dat z formularza: okno z karty (jak automat), nie z pola zapasu.
    let dataOd = dataOdInput ?? salesWindowFromDniZapasu(supplierCardDays ?? dniZapasu, dataDo).dataOd;
    if (dataOd > dataDo) {
      const tmp = dataOd;
      dataOd = dataDo;
      dataDo = tmp;
    }
    const horizon = input.leadTimeHorizon === true ? supplierHorizon : null;
    const leadDays = supplierHorizon?.leadDays ?? null;
    const supplierTiming = zdSupplierTiming(supplierHorizon);

    const engineInput = {
      scope,
      supplierId: String(input.supplierId ?? "").trim() || null,
      dniZapasu: horizon ? horizon.horizonDays : dniZapasu,
      normalDniZapasu: supplierCardDays,
      manualDniZapasu: dniZapasu,
      orderTiming: supplierHorizon
        ? { leadDays: supplierHorizon.automatLeadDays, nextOrderDays: supplierHorizon.nextOrderDays }
        : null,
      dataOd,
      dataDo,
      zapasMin,
      ordersBaseUrl: orders.config.baseUrl,
      salesSmoothing: input.salesSmoothing === true,
      salesProfileRefresh: "background" as const,
    };
    // Strategia testowa: „jak dotąd” liczone z tego samego pobrania (porównanie w tabeli).
    const liveRunId = progressId;
    const engine = await runZdOrderEngine({
      ...engineInput,
      compareClassic: true,
      onProgress: touchProgress,
      // Nowsze „Policz listę” tego użytkownika — nie obciążaj Subiekta liczeniem, którego nikt nie zapisze.
      shouldStop: liveRunId ? () => isZdEstimateRunJobSuperseded(liveRunId, user.id) : undefined,
    });
    if (!engine.ok) {
      failProgress(engine.feedback.message);
      return {
        ok: false,
        message: engine.feedback.message,
        feedback: engine.feedback,
      };
    }
    const classicCompare = engine.classicResult ? summarizeClassicCompare(engine, engine.classicResult.pozycje) : null;
    // Strategia testowa ma własne dni zapasu i nie wygładza — horyzont „Do dostawy” i „Wygładź”
    // nie zostały użyte, więc nie raportujemy ich jako zastosowanych (komunikaty w Kreatorze).
    const strategyActive = engine.orderPolicy.strategy !== "classic";
    // Horyzont zastosowany = silnik liczył na jego dniach (strategia bez własnych dni celu też).
    // Strategia z własnymi dniami celu (effectiveDniZapasu) pomija horyzont — równe dni to przypadek.
    const strategyOwnDays = Number(engine.orderPolicy.targetDays) >= 1;
    // Pole ponad kartę podnosi cel strategii do dni biegu (z horyzontem) — wtedy horyzont jest użyty naprawdę.
    const manualRaise = supplierCardDays != null && dniZapasu > supplierCardDays;
    const appliedHorizon =
      horizon && (!strategyOwnDays || (manualRaise && engine.dniZapasuUsed === horizon.horizonDays)) ? horizon : null;
    const smoothingApplied = input.salesSmoothing === true && !strategyActive;
    const {
      result,
      historyByTwId,
      historyFetchFailed,
      pendingIndividuals,
      pendingIndividualsTruncated,
      pendingIndividualsError,
      prosbaOverlapCandidateTwIds,
      prosbaOverlapResolved,
      exclusions,
      onRequests,
      packaging,
      minStock,
      productPairs,
      productBoms,
      teethTwIds,
      boostPreset,
      missingPartnerTwIds,
      missingBomTwIds,
      kpi,
    } = engine;
    const prosbaReservedByTwIdDto = engine.prosbaReservedByTwId
      ? reservedOverlapMapToDto(engine.prosbaReservedByTwId)
      : undefined;

    const meta = {
      pagesFetched: engine.fetch.pagesFetched,
      totalCountApi: engine.fetch.totalCountApi,
      truncated: engine.fetch.truncated,
      ordersBaseUrl: orders.config.baseUrl,
      durationMs: Date.now() - started,
      totalFromSubiekt: result.totalFromSubiekt,
      doZamowieniaCount: kpi.doZamowieniaCount,
      doZamowieniaSuma: kpi.zdUnitsSuma,
      doZamowieniaCountRaw: kpi.doZamowieniaCountRaw,
      doZamowieniaSumaRaw: kpi.zdUnitsSumaRaw,
      doZamowieniaZdUnitsSuma: kpi.zdUnitsSuma,
      doZamowieniaZdUnitsSumaRaw: kpi.zdUnitsSumaRaw,
      excludedInGroupCount: kpi.excludedInGroupCount,
      pairPartnerMissingCount: missingPartnerTwIds.size,
      pairMissingTwIds: [...missingPartnerTwIds],
      bomMissingCount: missingBomTwIds.size,
      bomMissingTwIds: [...missingBomTwIds],
    };

    const historyDto = historyMapToDto(historyByTwId);

    // Ceny z ostatnich ZD (nocny zbiór) — za sztukę, wg opakowań z tego Policz.
    const unitPriceByTwId: Record<number, number> = {};
    const purchasePriceNetByTwId: Record<number, number> = {};
    try {
      const prices = await loadProductPurchasePrices();
      for (const line of result.pozycje) {
        const price = prices.get(line.tw_Id);
        if (!price) continue;
        if (price.priceNet > 0) purchasePriceNetByTwId[line.tw_Id] = price.priceNet;
        const perPiece = unitPricePerPiece(price.priceNet, engine.packagingLookup.get(line.tw_Id) ?? null);
        if (perPiece != null) unitPriceByTwId[line.tw_Id] = perPiece;
      }
    } catch {
      // Tylko kolumna „Wartość” — bez cen lista działa.
    }

    // Sesja UI na serwerze — bez drugiego uploadu snapshotu z przeglądarki
    // (duże cechy, np. Ivoclar ~1590 SKU, potrafiły wyłożyć osobny create).
    let uiSessionId: string | null = null;
    let uiSessionCreatedAt: string | null = null;
    let uiSessionRotated = false;
    // Użytkownik zaczął już nowsze liczenie: ta lista nie może zastąpić jego aktywnej sesji
    // (skasowałaby listę z nowszego liczenia, na której właśnie pracuje).
    const superseded =
      isValidZdEstimateRunProgressId(input.progressId) &&
      isZdEstimateRunJobSuperseded(input.progressId.trim(), user.id);
    try {
      if (superseded) throw new ZdEstimateRunSupersededSignal();
      const snapshot = buildZdEstimateUiSessionSnapshotFromPolicz({
        mode: scope.mode,
        grupaId: scope.mode === "grupa" ? scope.grupaId : null,
        cechaId: scope.mode === "cecha" ? scope.cechaId : null,
        scopeLabel: input.scopeLabel ?? null,
        supplierId: String(input.supplierId ?? "").trim() || null,
        dniZapasu,
        dataOd,
        dataDo,
        zapasMin,
        result,
        historyByTwId: historyDto,
        historyFetchFailed,
        pendingIndividuals,
        pendingIndividualsTruncated,
        pendingIndividualsError,
        meta,
        boostPreset,
        horizon: appliedHorizon,
        salesSmoothingEnabled: smoothingApplied,
        salesSmoothing: engine.salesSmoothing,
        unitPriceByTwId,
        purchasePriceNetByTwId,
        leadDays,
        supplierTiming,
        classicCompare,
        seed: input.uiSessionSeed ?? null,
      });
      const persisted = await persistZdEstimateUiSessionSnapshot({
        payload: snapshot,
        schemaVersion: ZD_ESTIMATE_UI_SESSION_SNAPSHOT_SCHEMA_VERSION,
      });
      uiSessionRotated = persisted.rotated;
      if (persisted.ok) {
        uiSessionId = persisted.sessionId;
        uiSessionCreatedAt = snapshot.createdAt;
      } else {
        console.warn(
          "[zd-ui-session] persist after Policz failed",
          persisted.message
        );
      }
    } catch (persistErr) {
      if (!(persistErr instanceof ZdEstimateRunSupersededSignal)) {
        console.warn("[zd-ui-session] persist after Policz threw", persistErr);
      }
    }

    if (progressId) completeZdEstimateRunProgress(progressId, user.id);
    return {
      ok: true,
      result,
      historyByTwId: historyDto,
      historyFetchFailed,
      pendingIndividuals,
      pendingIndividualsTruncated,
      pendingIndividualsError,
      prosbaReservedByTwId: prosbaReservedByTwIdDto,
      prosbaOverlapCandidateTwIds,
      prosbaOverlapResolved,
      scopesIncluded: engine.scopesIncluded,
      assignedElsewhere: engine.assignedElsewhere,
      otherSupplierHintByTwId: engine.otherSupplierHintByTwId,
      prosbyElsewhereByTwId: engine.prosbyElsewhereByTwId,
      stockOutByTwId: engine.stockOutByTwId,
      incompleteProsbyCount: engine.incompleteProsbyCount,
      horizon: appliedHorizon,
      leadDays,
      supplierTiming,
      orderPolicy: engine.orderPolicy,
      classicCompare,
      salesSmoothingEnabled: smoothingApplied,
      salesSmoothing: engine.salesSmoothing,
      unitPriceByTwId,
      purchasePriceNetByTwId,
      exclusions,
      onRequests,
      packaging,
      minStock,
      productPairs,
      productBoms,
      teethTwIds,
      boostPreset,
      meta,
      uiSessionId,
      uiSessionCreatedAt,
      uiSessionRotated,
    };
  } catch (e) {
    const pagesHint = progressPagesHint(progressId, user.id);
    if (e instanceof SubiektZdEstimateStoppedError) {
      failProgress(ZD_ESTIMATE_RUN_SUPERSEDED_MESSAGE);
      const feedback = getSubiektFeedback("empty_query", {
        title: "Liczenie zastąpione nowszym",
        message: ZD_ESTIMATE_RUN_SUPERSEDED_MESSAGE,
      });
      return { ok: false, message: feedback.message, feedback };
    }
    if (e instanceof SubiektZdEstimateFirstPageRejectedError) {
      failProgress(e.message);
      const feedback = getSubiektFeedback("empty_query", {
        title: e.title,
        message: e.message,
        hint: "Odśwież API ORDERS (live :5080 / test :5082) albo wybierz inny zakres.",
      });
      return { ok: false, message: feedback.message, feedback };
    }
    const feedback = feedbackFromException(e);
    if (feedback.code === "timeout") {
      failProgress(feedback.message);
      return {
        ok: false,
        message: feedback.message,
        feedback: {
          ...feedback,
          title: "Przekroczono czas oczekiwania szacunku",
          message:
            "Budowanie listy do zamówienia trwało zbyt długo (limit czasu API lub serwera).",
          hint: [
            "Spróbuj ponownie albo zawęź zakres.",
            pagesHint,
          ]
            .filter(Boolean)
            .join(" "),
        },
      };
    }
    if (e instanceof SubiektRequestError && e.status >= 500) {
      failProgress(feedback.message);
      const raw = (e.bodySnippet || "").replace(/\s+/g, " ").trim();
      const snippet =
        raw.length > 220 ? `${raw.slice(0, 220).trim()}…` : raw || null;
      return {
        ok: false,
        message:
          "Subiekt ORDERS nie policzył tego zakresu (błąd SQL/REST po stronie API).",
        feedback: {
          ...feedback,
          code: "server_error",
          title: "Subiekt nie policzył zakresu",
          message:
            "Usługa ORDERS zwróciła błąd wewnętrzny przy szacunku. " +
            "Duże cechy (np. Ivoclar) często przeciążają zapytanie SQL - to nie jest baza Postgres OnTime.",
          hint: [
            snippet
              ? `Odpowiedź API (HTTP ${e.status}): ${snippet}`
              : `HTTP ${e.status} bez treści. Spróbuj grupy „Ivoclar Technical/Clinical” zamiast całej cechy, albo sprawdź logi serwisu Subiekta :5080.`,
            pagesHint,
          ]
            .filter(Boolean)
            .join(" "),
        },
      };
    }
    failProgress(feedback.message);
    return {
      ok: false,
      message: feedback.message,
      feedback: pagesHint
        ? {
            ...feedback,
            hint: [feedback.hint, pagesHint].filter(Boolean).join(" "),
          }
        : feedback,
    };
  }
}

function progressPagesHint(
  progressId: string | null,
  ownerUserId: string
): string | null {
  if (!progressId) return null;
  const poll = getZdEstimateRunProgressForOwner(progressId, ownerUserId);
  if (!poll.found) return null;
  const { pagesCommitted, totalPages } = poll.snapshot;
  if (!(pagesCommitted > 0) || !(totalPages > 0)) return null;
  return `(Ostatni postęp: strona ${pagesCommitted}/${totalPages}.)`;
}

/**
 * „Policz listę” bez długiego żądania HTTP: akcja od razu oddaje `runId`, liczenie idzie po
 * odpowiedzi (`after`), a wynik odbiera `actionCollectZdEstimateRun`. Duże cechy liczą się
 * ponad minutę i jedno żądanie zrywało reverse proxy (504 przed końcem liczenia).
 */
export async function actionStartZdEstimateRun(
  input: ZdEstimateRunInput
): Promise<{ ok: true; runId: string; ownerUserId: string } | { ok: false; message: string }> {
  const user = await requireZdEstimateAdmin("read");
  const runId = isValidZdEstimateRunProgressId(input.progressId) ? input.progressId.trim() : crypto.randomUUID();
  if (!beginZdEstimateRunJob(runId, user.id)) {
    return { ok: false, message: "To liczenie już trwa. Poczekaj na wynik albo policz listę ponownie." };
  }
  after(async () => {
    let result: ZdEstimateRunResult;
    try {
      result = await actionRunZdEstimateManual({ ...input, progressId: runId });
    } catch (e) {
      console.error("[zd-estimate] liczenie w tle przerwane", e);
      const feedback = feedbackFromException(e);
      result = { ok: false, message: feedback.message, feedback };
    }
    // Zastąpione nowszym liczeniem (przerwane albo bez zapisu listy) — to nie błąd (zakładka w innej karcie).
    const supersededUnsaved =
      (!result.ok || !result.uiSessionId?.trim()) && isZdEstimateRunJobSuperseded(runId, user.id);
    finishZdEstimateRunJob(
      runId,
      user.id,
      result,
      supersededUnsaved ? { state: "failed", message: ZD_ESTIMATE_RUN_SUPERSEDED_MESSAGE } : zdEstimateRunOutcome(result)
    );
  });
  return { ok: true, runId, ownerUserId: user.id };
}

export async function actionCollectZdEstimateRun(
  runId: string
): Promise<ZdEstimateRunJobState<ZdEstimateRunResult>> {
  const user = await requireZdEstimateAdmin("read");
  if (!isValidZdEstimateRunProgressId(runId)) return { state: "missing" };
  return collectZdEstimateRunJob<ZdEstimateRunResult>(runId.trim(), user.id);
}

/** Pominięcie zapisu sesji przez liczenie zastąpione nowszym (nie błąd). */
class ZdEstimateRunSupersededSignal extends Error {}

/** Co wyszło z liczenia w tle — tyle potrzebuje zakładka poza Kreatorem (bez całej listy). */
type ZdEstimateRunOutcome = { state: "ready"; sessionId: string } | { state: "failed"; message: string };

function zdEstimateRunOutcome(result: ZdEstimateRunResult): ZdEstimateRunOutcome {
  if (!result.ok) return { state: "failed", message: result.message };
  const sessionId = result.uiSessionId?.trim();
  // Lista policzona, ale bez zapisanej sesji nie ma jej skąd otworzyć po powrocie.
  if (!sessionId) return { state: "failed", message: "Lista została policzona, ale nie udało się jej zapisać." };
  return { state: "ready", sessionId };
}

export type ZdEstimateRunStatus =
  | { state: "running"; pagesCommitted: number; totalPages: number }
  | ZdEstimateRunOutcome
  /** Serwer nie zna tego liczenia (restart usługi, wygasło). */
  | { state: "missing" }
  /** W tej karcie jest teraz zalogowane inne konto — to nie jego liczenie (bez komunikatu). */
  | { state: "not_yours" }
  /** Brak sesji albo chwilowo brak dostępu do Kreatora — zapytaj później, nic nie pokazuj. */
  | { state: "unavailable" };

/**
 * Lekki status liczenia dla zakładki poza Kreatorem. Pytany co kilka sekund z dowolnego ekranu,
 * więc brak sesji i brak dostępu są zwykłą odpowiedzią, a nie wyjątkiem.
 */
export async function actionGetZdEstimateRunStatus(runId: string, ownerUserId: string): Promise<ZdEstimateRunStatus> {
  const user = await getSessionUser();
  if (!user) return { state: "unavailable" };
  if (ownerUserId !== user.id) return { state: "not_yours" };
  if (!canAccessZdEstimate(user.role, user.assignedWorkspaces)) return { state: "unavailable" };
  if (!isValidZdEstimateRunProgressId(runId)) return { state: "missing" };
  const id = runId.trim();
  const job = peekZdEstimateRunJobSummary<ZdEstimateRunOutcome>(id, user.id);
  if (job.state === "missing") return job;
  if (job.state === "done") return job.summary;
  const progress = getZdEstimateRunProgressForOwner(id, user.id);
  return {
    state: "running",
    pagesCommitted: progress.found ? progress.snapshot.pagesCommitted : 0,
    totalPages: progress.found ? progress.snapshot.totalPages : 0,
  };
}

export async function actionPollZdEstimateRunProgress(
  progressId: string
): Promise<ZdEstimateRunProgressPollResult> {
  const user = await requireZdEstimateAdmin("read");
  if (!isValidZdEstimateRunProgressId(progressId)) {
    return { found: false };
  }
  return getZdEstimateRunProgressForOwner(progressId.trim(), user.id);
}


async function clearOnRequestRowsForTwIds(twIds: number[]): Promise<void> {
  const pairs = await fetchZdProductPairs();
  const ids = new Set<number>();
  for (const twId of twIds) {
    for (const id of onRequestIdsToClearForTw(twId, pairs)) ids.add(id);
  }
  if (ids.size) await deleteZdEstimateOnRequestsMany([...ids]);
}

/** Hard exclude — nie zdejmuj flagi packa przy wykluczeniu piece. */
async function clearOnRequestRowsForExcludedTwIds(
  twIds: number[]
): Promise<void> {
  const pairs = await fetchZdProductPairs();
  const ids = new Set<number>();
  for (const twId of twIds) {
    for (const id of onRequestIdsToClearForExcludedTw(twId, pairs)) {
      ids.add(id);
    }
  }
  if (ids.size) await deleteZdEstimateOnRequestsMany([...ids]);
}

export type ZdEstimateExclusionActionResult =
  | { ok: true; exclusions: ZdEstimateExclusionRow[] }
  | { ok: false; message: string };

export async function actionListZdEstimateExclusions(): Promise<ZdEstimateExclusionActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const exclusions = await fetchZdEstimateExclusions();
    return { ok: true, exclusions };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się pobrać wykluczeń."),
    };
  }
}

export async function actionListZdEstimateTeethTwIds(): Promise<
  | { ok: true; teethTwIds: number[] }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  try {
    const teethTwIds = [...(await fetchTeethProductTwIdSet())].sort(
      (a, b) => a - b
    );
    return { ok: true, teethTwIds };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się pobrać katalogu produktów zębowych."),
    };
  }
}

export async function actionExcludeZdEstimateProduct(input: {
  subiektTwId: number;
  twSymbol?: string | null;
  twNazwa: string;
  grtId?: number | null;
  grtNazwa?: string | null;
  note?: string;
}): Promise<ZdEstimateExclusionActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    await upsertZdEstimateExclusion({
      subiektTwId: input.subiektTwId,
      twSymbol: input.twSymbol,
      twNazwa: input.twNazwa,
      grtId: input.grtId,
      grtNazwa: input.grtNazwa,
      note: input.note,
      createdBy: user.id,
    });
    // Mutual exclusivity — hard exclude wygrywa; nie kasuj flagi packa przy piece.
    try {
      await clearOnRequestRowsForExcludedTwIds([input.subiektTwId]);
    } catch {
      /* ignore — brak wpisu / race */
    }
    const exclusions = await fetchZdEstimateExclusions();
    return { ok: true, exclusions };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się wykluczyć produktu."),
    };
  }
}

export async function actionRestoreZdEstimateProduct(
  subiektTwId: number
): Promise<ZdEstimateExclusionActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdEstimateExclusion(subiektTwId);
    const exclusions = await fetchZdEstimateExclusions();
    return { ok: true, exclusions };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się przywrócić produktu."),
    };
  }
}

export async function actionUpdateZdEstimateExclusionNote(input: {
  subiektTwId: number;
  note: string;
}): Promise<ZdEstimateExclusionActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await updateZdEstimateExclusionNote({
      subiektTwId: input.subiektTwId,
      note: input.note,
    });
    const exclusions = await fetchZdEstimateExclusions();
    return { ok: true, exclusions };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się zapisać notatki."),
    };
  }
}

/** Usunięcie z listy nic nie da: o trybie decyduje cecha w Subiekcie. */
const SERVICE_PART_CLEAR_MESSAGE = `Ten towar ma w Subiekcie cechę „${SERVICE_PARTS_CECHA_NAME}”, więc zamawiasz go tylko po prośbie. Żeby liczyć go normalnie, zdejmij cechę w Subiekcie.`;

export type ZdEstimateOnRequestActionResult =
  | { ok: true; onRequests: ZdEstimateOnRequestRow[] }
  | { ok: false; message: string };

export type ZdEstimateBulkOnRequestActionResult =
  | {
      ok: true;
      onRequests: ZdEstimateOnRequestRow[];
      succeededTwIds: number[];
      failed: ZdEstimateBulkFailure[];
      truncated: boolean;
    }
  | { ok: false; message: string };

async function resolveOnRequestUpsertTarget(input: {
  subiektTwId: number;
  twSymbol?: string | null;
  twNazwa: string;
  grtId?: number | null;
  grtNazwa?: string | null;
}): Promise<{
  subiektTwId: number;
  twSymbol: string | null;
  twNazwa: string;
  grtId: number | null;
  grtNazwa: string | null;
}> {
  const pairs = await fetchZdProductPairs();
  const hit = retargetTwIdToPackIfPiece(input.subiektTwId, pairs);
  if (!hit.retargeted || !hit.pair) {
    return {
      subiektTwId: Math.trunc(input.subiektTwId),
      twSymbol: input.twSymbol?.trim() || null,
      twNazwa: input.twNazwa,
      grtId: input.grtId ?? null,
      grtNazwa: input.grtNazwa ?? null,
    };
  }
  const pair = pairs.find(
    (p) =>
      p.packTwId === hit.pair!.packTwId && p.pieceTwId === hit.pair!.pieceTwId
  );
  return {
    subiektTwId: hit.twId,
    twSymbol: (pair?.packSymbol ?? input.twSymbol?.trim()) || null,
    twNazwa: pair?.packNazwa?.trim() || input.twNazwa,
    grtId: input.grtId ?? null,
    grtNazwa: input.grtNazwa ?? null,
  };
}

/** Sztuka z pary → flaga trafia na opakowanie; świadomego wykluczenia opakowania nie kasujemy po cichu. */
function excludedPackOnRequestMessage(packSymbol: string | null): string {
  return `Opakowanie ${packSymbol ?? "z pary"} jest wykluczone z ZD. Najpierw przywróć je w kreatorze, potem oznacz „Na prośbę”.`;
}

export async function actionListZdEstimateOnRequests(): Promise<ZdEstimateOnRequestActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return { ok: true, onRequests };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się pobrać listy „tylko na prośbę”."),
    };
  }
}

export async function actionMarkZdEstimateOnRequest(input: {
  subiektTwId: number;
  twSymbol?: string | null;
  twNazwa: string;
  grtId?: number | null;
  grtNazwa?: string | null;
  note?: string;
}): Promise<ZdEstimateOnRequestActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    const target = await resolveOnRequestUpsertTarget(input);
    const retargeted = target.subiektTwId !== Math.trunc(input.subiektTwId);
    if (retargeted && (await fetchZdEstimateExclusion(target.subiektTwId))) {
      return { ok: false, message: excludedPackOnRequestMessage(target.twSymbol) };
    }
    await upsertZdEstimateOnRequest({
      ...target,
      note: input.note,
      createdBy: user.id,
    });
    try {
      // Zdejmij wykluczenie zaznaczonego towaru (przy sztuce z pary — tylko jej; opakowanie sprawdzone wyżej).
      await deleteZdEstimateExclusion(Math.trunc(input.subiektTwId));
    } catch {
      /* ignore */
    }
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return { ok: true, onRequests };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się oznaczyć „tylko na prośbę”."),
    };
  }
}

export async function actionClearZdEstimateOnRequest(
  subiektTwId: number
): Promise<ZdEstimateOnRequestActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    // Najpierw odmowa dla części serwisowej — inaczej skasowalibyśmy jej ręczny wpis z notatką.
    const before = await fetchZdEstimateOnRequestsWithServiceParts();
    if (servicePartTwIdSet(before).has(Math.trunc(subiektTwId))) {
      return { ok: false, message: SERVICE_PART_CLEAR_MESSAGE };
    }
    await clearOnRequestRowsForTwIds([subiektTwId]);
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return { ok: true, onRequests };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się usunąć „tylko na prośbę”."),
    };
  }
}

export async function actionUpdateZdEstimateOnRequestNote(input: {
  subiektTwId: number;
  note: string;
}): Promise<ZdEstimateOnRequestActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await updateZdEstimateOnRequestNote({
      subiektTwId: input.subiektTwId,
      note: input.note,
    });
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return { ok: true, onRequests };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się zapisać notatki."),
    };
  }
}

export async function actionMarkZdEstimateOnRequestProducts(input: {
  products: ZdEstimateBulkProductInput[];
  note?: string;
}): Promise<ZdEstimateBulkOnRequestActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkProducts(input.products);
  const products = normalized.products;
  if (!products.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;
  const note = input.note?.trim().slice(0, 500) || undefined;

  const succeededTwIds: number[] = [];
  const failed: ZdEstimateBulkFailure[] = [];
  const pairs = await fetchZdProductPairs();
  // Najpierw opakowania i zwykłe towary, potem sztuki z par — sprawdzenie wykluczenia
  // opakowania widzi już zmiany z tej samej paczki (wynik nie zależy od kolejności zaznaczenia).
  const ordered = [...products].sort(
    (a, b) =>
      Number(retargetTwIdToPackIfPiece(a.subiektTwId, pairs).retargeted) -
      Number(retargetTwIdToPackIfPiece(b.subiektTwId, pairs).retargeted)
  );

  for (const p of ordered) {
    try {
      const hit = retargetTwIdToPackIfPiece(p.subiektTwId, pairs);
      const pair = hit.pair
        ? pairs.find(
            (x) =>
              x.packTwId === hit.pair!.packTwId &&
              x.pieceTwId === hit.pair!.pieceTwId
          )
        : null;
      const targetTwId = hit.twId;
      if (hit.retargeted && (await fetchZdEstimateExclusion(targetTwId))) {
        failed.push({
          subiektTwId: p.subiektTwId,
          twSymbol: p.twSymbol,
          error: excludedPackOnRequestMessage(pair?.packSymbol ?? null),
        });
        continue;
      }
      await upsertZdEstimateOnRequest({
        subiektTwId: targetTwId,
        twSymbol: hit.retargeted
          ? pair?.packSymbol ?? p.twSymbol
          : p.twSymbol,
        twNazwa: hit.retargeted
          ? pair?.packNazwa?.trim() || p.twNazwa
          : p.twNazwa,
        grtId: p.grtId,
        grtNazwa: p.grtNazwa,
        note,
        createdBy: user.id,
      });
      try {
        await deleteZdEstimateExclusion(p.subiektTwId);
      } catch {
        /* ignore */
      }
      succeededTwIds.push(targetTwId);
    } catch (e) {
      failed.push({
        subiektTwId: p.subiektTwId,
        twSymbol: p.twSymbol,
        error:
          e instanceof Error
            ? e.message
            : `Nie udało się oznaczyć ${bulkProductLabel(p)}.`,
      });
    }
  }

  if (!succeededTwIds.length) {
    return {
      ok: false,
      message:
        failed[0]?.error ?? "Nie udało się oznaczyć produktów „tylko na prośbę”.",
    };
  }

  try {
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return { ok: true, onRequests, succeededTwIds, failed, truncated };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Zapisano część wpisów, ale nie udało się odświeżyć listy."),
    };
  }
}

export async function actionClearZdEstimateOnRequestProducts(
  subiektTwIds: number[]
): Promise<ZdEstimateBulkOnRequestActionResult> {
  await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkTwIds(subiektTwIds);
  const ids = normalized.ids;
  if (!ids.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;

  try {
    // Części serwisowe pomijamy przed kasowaniem, żeby nie stracić ich ręcznych wpisów.
    const serviceIds = servicePartTwIdSet(await fetchZdEstimateOnRequestsWithServiceParts());
    await clearOnRequestRowsForTwIds(ids.filter((id) => !serviceIds.has(id)));
    const onRequests = await fetchZdEstimateOnRequestsWithServiceParts();
    return {
      ok: true,
      onRequests,
      succeededTwIds: ids.filter((id) => !serviceIds.has(id)),
      failed: ids
        .filter((id) => serviceIds.has(id))
        .map((subiektTwId) => ({ subiektTwId, error: SERVICE_PART_CLEAR_MESSAGE })),
      truncated,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się usunąć „tylko na prośbę”."),
    };
  }
}

export type ZdEstimatePackagingActionResult =
  | { ok: true; packaging: ZdEstimatePackagingRow[] }
  | { ok: false; message: string };

export async function actionListZdEstimatePackaging(): Promise<ZdEstimatePackagingActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const packaging = await fetchZdEstimatePackaging();
    return { ok: true, packaging };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się pobrać ustawień opakowań."),
    };
  }
}

export async function actionListZdEstimateMinStock(): Promise<ZdEstimateMinStockActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const minStock = await fetchZdEstimateMinStock();
    return { ok: true, minStock };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się pobrać minimum stanów."),
    };
  }
}

export async function actionUpsertZdEstimatePackaging(input: {
  subiektTwId: number;
  twSymbol?: string | null;
  twNazwa: string;
  grtId?: number | null;
  grtNazwa?: string | null;
  unitsPerPackage: number;
  packageLabel?: string;
  documentUnitMode?: ZdPackagingDocumentUnitMode | null;
  orderMultiple?: number | null;
  note?: string;
}): Promise<ZdEstimatePackagingActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const unitsCheck = assertPackagingUnits(input.unitsPerPackage);
  if (!unitsCheck.ok) {
    return { ok: false, message: unitsCheck.message };
  }
  const documentUnitMode = normalizePackagingDocumentUnitMode(
    input.documentUnitMode
  );
  const orderCheck = assertOrderMultiple(
    documentUnitMode === "pieces_multiple" ? null : input.orderMultiple
  );
  if (!orderCheck.ok) {
    return { ok: false, message: orderCheck.message };
  }
  let pairs: ZdProductPairRow[];
  try {
    pairs = await fetchZdProductPairs();
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(
        e,
        "Nie udało się sprawdzić par przed zapisem opakowania."
      ),
    };
  }
  const isPackSku = pairs.some(
    (p) => p.packTwId === Math.trunc(input.subiektTwId)
  );
  if (documentUnitMode === "pieces_multiple" && isPackSku) {
    return {
      ok: false,
      message:
        "Tryb „dobicie w sztukach” nie działa na paczce z pary montaż/demontaż - na ZD wpisuj opakowania albo usuń parę.",
    };
  }
  try {
    await upsertZdEstimatePackaging({
      ...input,
      unitsPerPackage: packagingUnitsForPairPack(
        input.subiektTwId,
        unitsCheck.units,
        indexZdProductPairs(pairs)
      ),
      documentUnitMode,
      // Brak w wejściu = bez zmian (np. „Ujednolić z parą” nie kasuje palety), null = wyłącz.
      orderMultiple:
        documentUnitMode === "pieces_multiple"
          ? null
          : input.orderMultiple === undefined
            ? undefined
            : orderCheck.orderMultiple,
      createdBy: user.id,
    });
    const packaging = await fetchZdEstimatePackaging();
    return { ok: true, packaging };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się zapisać opakowania."),
    };
  }
}

export async function actionDeleteZdEstimatePackaging(
  subiektTwId: number
): Promise<ZdEstimatePackagingActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdEstimatePackaging(subiektTwId);
    const packaging = await fetchZdEstimatePackaging();
    return { ok: true, packaging };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się usunąć opakowania."),
    };
  }
}

export type ZdEstimateMinStockActionResult =
  | { ok: true; minStock: ZdEstimateMinStockRow[] }
  | { ok: false; message: string };

export async function actionUpsertZdEstimateMinStock(input: {
  subiektTwId: number;
  twSymbol?: string | null;
  twNazwa: string;
  grtId?: number | null;
  grtNazwa?: string | null;
  minStockSzt: number;
  note?: string;
}): Promise<ZdEstimateMinStockActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const minStockSzt = Math.max(0, Math.trunc(Number(input.minStockSzt)));
  if (!Number.isFinite(minStockSzt) || minStockSzt > 1_000_000) {
    return {
      ok: false,
      message: "Minimum stanów musi być liczbą całkowitą 0-1 000 000.",
    };
  }
  try {
    await upsertZdEstimateMinStock({
      ...input,
      minStockSzt,
      createdBy: user.id,
    });
    const minStock = await fetchZdEstimateMinStock();
    return { ok: true, minStock };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się zapisać minimum stanów."),
    };
  }
}

export async function actionDeleteZdEstimateMinStock(
  subiektTwId: number
): Promise<ZdEstimateMinStockActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdEstimateMinStock(subiektTwId);
    const minStock = await fetchZdEstimateMinStock();
    return { ok: true, minStock };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się usunąć minimum stanów."),
    };
  }
}

export type ZdEstimateBulkFailure = {
  subiektTwId: number;
  twSymbol?: string | null;
  error: string;
};

export type ZdEstimateBulkExclusionActionResult =
  | {
      ok: true;
      exclusions: ZdEstimateExclusionRow[];
      succeededTwIds: number[];
      failed: ZdEstimateBulkFailure[];
      truncated: boolean;
    }
  | { ok: false; message: string };

export type ZdEstimateBulkPackagingActionResult =
  | {
      ok: true;
      packaging: ZdEstimatePackagingRow[];
      succeededTwIds: number[];
      failed: ZdEstimateBulkFailure[];
      truncated: boolean;
    }
  | { ok: false; message: string };

function bulkProductLabel(p: ZdEstimateBulkProductInput): string {
  return p.twSymbol?.trim() || `tw_Id ${p.subiektTwId}`;
}

/** Grupowe wykluczenie — wspólna notatka dla wszystkich zaznaczonych. */
export async function actionExcludeZdEstimateProducts(input: {
  products: ZdEstimateBulkProductInput[];
  note?: string;
}): Promise<ZdEstimateBulkExclusionActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkProducts(input.products);
  const products = normalized.products;
  if (!products.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;
  const note = input.note?.trim().slice(0, 500) || undefined;

  const succeededTwIds: number[] = [];
  const failed: ZdEstimateBulkFailure[] = [];

  for (const p of products) {
    try {
      await upsertZdEstimateExclusion({
        subiektTwId: p.subiektTwId,
        twSymbol: p.twSymbol,
        twNazwa: p.twNazwa,
        grtId: p.grtId,
        grtNazwa: p.grtNazwa,
        note,
        createdBy: user.id,
      });
      succeededTwIds.push(p.subiektTwId);
    } catch (e) {
      failed.push({
        subiektTwId: p.subiektTwId,
        twSymbol: p.twSymbol,
        error:
          e instanceof Error
            ? e.message
            : `Nie udało się wykluczyć ${bulkProductLabel(p)}.`,
      });
    }
  }

  if (succeededTwIds.length) {
    try {
      await clearOnRequestRowsForExcludedTwIds(succeededTwIds);
    } catch {
      /* ignore */
    }
  }

  if (!succeededTwIds.length) {
    return {
      ok: false,
      message: failed[0]?.error ?? "Nie udało się wykluczyć produktów.",
    };
  }

  try {
    const exclusions = await fetchZdEstimateExclusions();
    return { ok: true, exclusions, succeededTwIds, failed, truncated };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Zapisano część wykluczeń, ale nie udało się odświeżyć listy."),
    };
  }
}

/** Grupowe przywrócenie z listy wykluczeń. */
export async function actionRestoreZdEstimateProducts(
  subiektTwIds: number[]
): Promise<ZdEstimateBulkExclusionActionResult> {
  await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkTwIds(subiektTwIds);
  const ids = normalized.ids;
  if (!ids.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;

  try {
    await deleteZdEstimateExclusionsMany(ids);
    const exclusions = await fetchZdEstimateExclusions();
    return {
      ok: true,
      exclusions,
      succeededTwIds: ids,
      failed: [],
      truncated,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się przywrócić produktów."),
    };
  }
}

/**
 * Grupowe opakowanie — te same jednostki ZD dla wszystkich zaznaczonych.
 * unitsPerPackage ≥ 2 (sztuki 1:1 = delete / clear, nie upsert 1).
 */
export async function actionUpsertZdEstimatePackagingBulk(input: {
  products: ZdEstimateBulkProductInput[];
  /** Brak = N z pary (opakowanie z pary) albo dotychczasowe N produktu. */
  unitsPerPackage?: number;
  /** Brak = bez zmian (każdy produkt zachowuje swoją etykietę). */
  packageLabel?: string;
  documentUnitMode?: ZdPackagingDocumentUnitMode | null;
  /** Brak = bez zmian, null = wyłącz palety, liczba = ustaw. */
  orderMultiple?: number | null;
  note?: string;
}): Promise<ZdEstimateBulkPackagingActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkProducts(input.products);
  const products = normalized.products;
  if (!products.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;
  let units: number | null = null;
  if (input.unitsPerPackage !== undefined) {
    const unitsCheck = assertPackagingUnits(input.unitsPerPackage);
    if (!unitsCheck.ok) {
      return { ok: false, message: unitsCheck.message };
    }
    units = unitsCheck.units;
  }
  const documentUnitMode = normalizePackagingDocumentUnitMode(
    input.documentUnitMode
  );
  const orderCheck = assertOrderMultiple(
    documentUnitMode === "pieces_multiple" ? null : input.orderMultiple
  );
  if (!orderCheck.ok) {
    return { ok: false, message: orderCheck.message };
  }
  const orderMultiple =
    documentUnitMode === "pieces_multiple"
      ? null
      : input.orderMultiple === undefined
        ? undefined
        : orderCheck.orderMultiple;
  const packageLabel = input.packageLabel?.trim() ? input.packageLabel : undefined;

  let pairs: ZdProductPairRow[];
  try {
    pairs = await fetchZdProductPairs();
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(
        e,
        "Nie udało się sprawdzić par przed zapisem opakowań."
      ),
    };
  }
  const packTwIds = new Set(pairs.map((p) => p.packTwId));
  const pairIndex = indexZdProductPairs(pairs);
  // Bez N w wejściu: N z pary albo dotychczasowe N produktu (nigdy zgadywane).
  const existingUnitsByTw =
    units == null
      ? new Map(
          (await fetchZdEstimatePackaging()).map((r) => [
            r.subiektTwId,
            r.unitsPerPackage,
          ])
        )
      : null;

  const succeededTwIds: number[] = [];
  const failed: ZdEstimateBulkFailure[] = [];

  for (const p of products) {
    try {
      if (
        documentUnitMode === "pieces_multiple" &&
        packTwIds.has(p.subiektTwId)
      ) {
        failed.push({
          subiektTwId: p.subiektTwId,
          twSymbol: p.twSymbol,
          error:
            "Tryb „dobicie w sztukach” koliduje z parą (paczka) - pominięto.",
        });
        continue;
      }
      // Paczka z pary zachowuje N pary — bulk niesie etykietę i wielokrotność.
      const productUnits =
        packagingUnitsForPairPack(p.subiektTwId, units, pairIndex) ??
        existingUnitsByTw?.get(p.subiektTwId) ??
        null;
      if (productUnits == null) {
        failed.push({
          subiektTwId: p.subiektTwId,
          twSymbol: p.twSymbol,
          error: "Brak liczby sztuk w opakowaniu — ustaw ją w wierszu produktu.",
        });
        continue;
      }
      await upsertZdEstimatePackaging({
        subiektTwId: p.subiektTwId,
        twSymbol: p.twSymbol,
        twNazwa: p.twNazwa,
        grtId: p.grtId,
        grtNazwa: p.grtNazwa,
        unitsPerPackage: productUnits,
        packageLabel,
        documentUnitMode,
        orderMultiple,
        note: input.note?.trim()
          ? input.note.trim().slice(0, 500)
          : undefined,
        createdBy: user.id,
      });
      succeededTwIds.push(p.subiektTwId);
    } catch (e) {
      failed.push({
        subiektTwId: p.subiektTwId,
        twSymbol: p.twSymbol,
        error:
          e instanceof Error
            ? e.message
            : `Nie udało się zapisać opakowania dla ${bulkProductLabel(p)}.`,
      });
    }
  }

  if (!succeededTwIds.length) {
    return {
      ok: false,
      message: failed[0]?.error ?? "Nie udało się zapisać opakowań.",
    };
  }

  try {
    const packaging = await fetchZdEstimatePackaging();
    return { ok: true, packaging, succeededTwIds, failed, truncated };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Zapisano część opakowań, ale nie udało się odświeżyć listy."),
    };
  }
}

/** Grupowe usunięcie opakowań (powrót do 1:1 sztuk). */
export async function actionDeleteZdEstimatePackagingBulk(
  subiektTwIds: number[]
): Promise<ZdEstimateBulkPackagingActionResult> {
  await requireZdEstimateAdmin("mutate");
  const normalized = normalizeZdEstimateBulkTwIds(subiektTwIds);
  const ids = normalized.ids;
  if (!ids.length) {
    return { ok: false, message: "Zaznacz co najmniej jeden produkt." };
  }
  const truncated = normalized.truncated;

  try {
    await deleteZdEstimatePackagingMany(ids);
    const packaging = await fetchZdEstimatePackaging();
    return {
      ok: true,
      packaging,
      succeededTwIds: ids,
      failed: [],
      truncated,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się usunąć opakowań."),
    };
  }
}

export type ZdEstimateLinkCandidate = {
  dokId: number;
  dokNrPelny: string;
  dataWyst: string | null;
  status: number | null;
};

export type ZdEstimateSearchZdResult =
  | { ok: true; documents: ZdEstimateLinkCandidate[] }
  | { ok: false; message: string };

/** Ostatnie ZD z hosta ORDERS — do dialogu „Powiąż gotowe ZD”. */
export async function actionSearchZdForEstimateLink(input?: {
  search?: string | null;
  days?: number;
}): Promise<ZdEstimateSearchZdResult> {
  await requireZdEstimateAdmin("read");
  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    return { ok: false, message: orders.message };
  }

  try {
    const days = Math.min(90, Math.max(1, Math.round(input?.days ?? 21)));
    const dataDo = warsawNowParts().dateKey;
    const end = new Date(`${dataDo}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() - (days - 1));
    const dataOd = end.toISOString().slice(0, 10);
    const search = input?.search?.trim() || undefined;

    const list = await searchSubiektOrdersZd({
      dataOd,
      dataDo,
      search,
      page: 1,
      pageSize: 50,
    });

    const documents: ZdEstimateLinkCandidate[] = (list.data ?? [])
      .map((d) => ({
        dokId: Number(d.dok_Id),
        dokNrPelny: String(d.dok_NrPelny ?? "").trim() || `ZD/${d.dok_Id}`,
        dataWyst: d.dok_DataWyst ? String(d.dok_DataWyst).slice(0, 10) : null,
        status: d.dok_Status != null ? Number(d.dok_Status) : null,
      }))
      .filter((d) => d.dokId > 0);

    return { ok: true, documents };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się pobrać listy ZD."),
    };
  }
}

export type ZdEstimateLinkLineMeta = {
  twId: number;
  celAtLink?: number | null;
  deltaAtLink?: number | null;
};

export type ZdEstimateLinkSnapshotResult =
  | {
      ok: true;
      snapshot: ZdEstimateOrderSnapshotRow;
      lineCount: number;
      dokNrPelny: string;
      /** Jednostki dokumentu Subiekta (ob_Ilosc) — do bump otwarteZd / snap qty. */
      createdLines: Array<{ twId: number; ilosc: number }>;
    }
  | { ok: false; message: string };

/**
 * Pobiera ZD i zapisuje snapshot linii (idempotentnie po dok_id).
 * Persist na hoście ORDERS z host_kind=live (:5080) lub orders_test (:5082).
 */
export async function actionLinkZdEstimateSnapshot(input: {
  dokId?: number | null;
  dokNrPelny?: string | null;
  supplierId?: string | null;
  scopeMode?: ZdEstimateSnapshotScopeMode | null;
  grtId?: number | null;
  cechaId?: number | null;
  lineMeta?: ZdEstimateLinkLineMeta[] | null;
  /** tw_Id z orderable preview (Do ZD) — potwierdzone 1:1 przy braku opakowania. */
  orderableTwIds?: number[] | null;
}): Promise<ZdEstimateLinkSnapshotResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    return { ok: false, message: orders.message };
  }
  if (!shouldPersistZdEstimateOrderSnapshots(orders.config.baseUrl)) {
    return {
      ok: false,
      message: "Brak konfiguracji hosta ORDERS - nie można zapisać historii.",
    };
  }

  const scopeRes = requireSnapshotScopeMode(input.scopeMode, {
    grtId: input.grtId,
    cechaId: input.cechaId,
  });
  if (!scopeRes.ok) {
    return { ok: false, message: scopeRes.message };
  }

  const khRes = await resolveSupplierKhIdsForHistory(input.supplierId);
  if (!khRes.ok) {
    return {
      ok: false,
      message: `Powiąż gotowe ZD wymaga dostawcy z workbencha: ${khRes.message}`,
    };
  }

  try {
    let dokId =
      input.dokId != null && Number.isFinite(Number(input.dokId))
        ? Math.trunc(Number(input.dokId))
        : 0;

    const nrQuery = input.dokNrPelny?.trim() ?? "";
    if (!(dokId > 0) && nrQuery) {
      const list = await searchSubiektOrdersZd({
        search: nrQuery,
        page: 1,
        pageSize: 30,
      });
      const hits = (list.data ?? []).filter((d) => {
        const nr = String(d.dok_NrPelny ?? "").trim().toLowerCase();
        return (
          nr === nrQuery.toLowerCase() || nr.includes(nrQuery.toLowerCase())
        );
      });
      if (hits.length === 1) {
        dokId = Number(hits[0].dok_Id);
      } else if (hits.length > 1) {
        const q = nrQuery.toLowerCase();
        const exact = hits.filter(
          (d) => String(d.dok_NrPelny ?? "").trim().toLowerCase() === q
        );
        if (exact.length === 1) {
          dokId = Number(exact[0].dok_Id);
        } else {
          return {
            ok: false,
            message: `Znaleziono ${hits.length} dokumentów pasujących do „${nrQuery}” - wybierz ZD z listy albo podaj pełny numer.`,
          };
        }
      } else if (/^\d+$/.test(nrQuery)) {
        dokId = Number(nrQuery);
      }
    }

    if (!(dokId > 0)) {
      return {
        ok: false,
        message: "Podaj numer ZD lub wybierz dokument z listy.",
      };
    }

    const doc = await getSubiektOrdersZd(dokId);
    const dokNrPelny =
      String(doc.dok_NrPelny ?? "").trim() || `ZD/${dokId}`;

    const supplierKhIds = khRes.khIds;
    const docKhId =
      doc.dok_OdbiorcaId != null
        ? Number(doc.dok_OdbiorcaId)
        : doc.dok_PlatnikId != null
          ? Number(doc.dok_PlatnikId)
          : null;
    if (
      docKhId == null ||
      !Number.isFinite(docKhId) ||
      !supplierKhIds.includes(Math.trunc(docKhId))
    ) {
      return {
        ok: false,
        message:
          "Kontrahent na ZD nie należy do wybranego dostawcy (kh / aliasy). Sprawdź dostawcę w workbenchu.",
      };
    }

    let packagingByTwId: Map<number, number>;
    let packagingModeByTwId: Map<
      number,
      ZdPackagingDocumentUnitMode
    >;
    try {
      packagingByTwId = new Map();
      packagingModeByTwId = new Map();
      const packaging = await fetchZdEstimatePackaging();
      for (const row of packaging) {
        packagingByTwId.set(row.subiektTwId, row.unitsPerPackage);
        packagingModeByTwId.set(row.subiektTwId, row.documentUnitMode);
      }
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof Error
            ? `Nie udało się wczytać opakowań do historii: ${e.message}`
            : "Nie udało się wczytać opakowań do historii.",
      };
    }

    let pairRatioByTwId: Map<number, number>;
    try {
      const pairs = await fetchZdProductPairs();
      pairRatioByTwId = buildPairRatioByTwId(pairs);
    } catch (e) {
      return {
        ok: false,
        message:
          e instanceof Error
            ? `Nie udało się wczytać par kompletów do historii: ${e.message}`
            : "Nie udało się wczytać par kompletów do historii.",
      };
    }

    const orderableTwIds = resolveConfirmedEstimateTwIdsForLink({
      orderableTwIds: input.orderableTwIds,
      lineMeta: input.lineMeta,
    });

    const built = buildZdEstimateSnapshotLinesFromDocChecked(doc, {
      packagingByTwId,
      packagingModeByTwId,
      pairRatioByTwId,
      lineMeta: input.lineMeta ?? null,
      confirmedEstimateTwIds: orderableTwIds,
      requirePackaging: true,
    });
    if (!built.ok) {
      return {
        ok: false,
        message: enrichSnapshotPackagingErrorMessage(
          built.message,
          doc,
          orderableTwIds
        ),
      };
    }
    if (!built.lines.length) {
      return {
        ok: false,
        message: `Dokument ${dokNrPelny} nie ma pozycji z ilością > 0.`,
      };
    }

    const eligibleForHistory = !isFulfilledZdDocumentStatus(doc);
    const hostKind = requireZdEstimateSnapshotHostKind(orders.config.baseUrl);

    const { snapshot, lineCount } = await upsertZdEstimateOrderSnapshot({
      dokId,
      dokNrPelny,
      linkedBy: user.id,
      supplierKhId: Math.trunc(docKhId),
      scopeMode: scopeRes.scopeMode,
      grtId: scopeRes.grtId,
      cechaId: scopeRes.cechaId,
      hostKind,
      eligibleForHistory,
      lines: built.lines,
    });

    const createdByTw = new Map<number, number>();
    for (const l of doc.dok_Pozycja ?? []) {
      const twId = Math.trunc(Number(l.ob_TowId ?? 0));
      const ilosc = Math.max(0, Math.round(Number(l.ob_Ilosc) || 0));
      if (!(twId > 0) || !(ilosc > 0)) continue;
      createdByTw.set(twId, (createdByTw.get(twId) ?? 0) + ilosc);
    }
    const createdLines = [...createdByTw.entries()].map(([twId, ilosc]) => ({
      twId,
      ilosc,
    }));

    refreshStockWatchAfterOrder([input.supplierId]);
    return { ok: true, snapshot, lineCount, dokNrPelny, createdLines };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się powiązać ZD ze szacunkiem."),
    };
  }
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

/**
 * Tworzy ZD na hoście ORDERS (obecnie często live :5080 — aktualna baza).
 * Snapshot historii z host_kind zgodnym z URL (live | orders_test).
 * kontrahentId zawsze z DB po supplierId — nie z klienta.
 * Nie oznacza próśb ani planu — to decyzja w panelu po create.
 */
/** Utwórz ZD z Kreatora. `requestKey` jednego kliknięcia: powtórzone żądanie (zerwane połączenie) nie tworzy drugiego ZD. */
export async function actionCreateZdFromEstimate(
  input: Parameters<typeof createZdFromEstimate>[0] & { requestKey?: string | null }
): Promise<ZdEstimateCreateZdResult> {
  const user = await requireZdEstimateAdmin("mutate");
  return oncePerRequest(`zd-create:${user.id}`, requestKey(input.requestKey), () => createZdFromEstimate(input));
}

async function createZdFromEstimate(input: {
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
  /** Panel propozycji automatu: ZD zatwierdza tę propozycję (nie najnowszą dostawcy). */
  autoProposalId?: string | null;
}): Promise<ZdEstimateCreateZdResult> {
  const user = await requireZdEstimateAdmin("mutate");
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
    extraPiecesByTwId,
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

function revalidateAfterZdEstimateMark() {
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

export async function actionGetZdEstimateScheduleMarkContext(
  supplierId: string
): Promise<ZdEstimateScheduleMarkContext> {
  await requireZdEstimateAdmin("read");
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

export async function actionMarkZdEstimateIndividualsGlowne(input: {
  supplierId: string;
  orderIds: string[];
}): Promise<ZdEstimateMarkGlowneResult> {
  const user = await requireZdEstimateAdmin("mutate");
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

export async function actionMarkZdEstimateSupplierOrdered(input: {
  supplierId: string;
}): Promise<ZdEstimateMarkScheduleResult> {
  const user = await requireZdEstimateAdmin("mutate");
  const ctx = await actionGetZdEstimateScheduleMarkContext(input.supplierId);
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

export async function actionUndoZdEstimateDailyPanelChange(
  payload: DailyPanelUndoPayload
): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("mutate");
  try {
    const { actionUndoDailyPanelChange } = await import("@/app/actions/admin");
    await actionUndoDailyPanelChange(payload);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : "Nie udało się cofnąć oznaczenia.",
    };
  }
}

export type ZdEstimateFindRecentAfterCreateResult =
  | {
      ok: true;
      documents: ZdEstimateLinkCandidate[];
    }
  | { ok: false; message: string };

/** Świeże ZD dostawcy (np. po timeout create) — do ręcznego powiązania. */
export async function actionFindRecentZdAfterCreateAttempt(input: {
  supplierKhId: number;
  /** ISO — domyślnie ~15 min wstecz względem dziś (filtr dataOd). */
  minutesBack?: number;
}): Promise<ZdEstimateFindRecentAfterCreateResult> {
  await requireZdEstimateAdmin("read");
  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    return { ok: false, message: orders.message };
  }
  const khId = Math.trunc(Number(input.supplierKhId));
  if (!(khId > 0)) {
    return { ok: false, message: "Nieprawidłowy kh_Id." };
  }
  try {
    const minutes = Math.min(
      120,
      Math.max(5, Math.round(input.minutesBack ?? 15))
    );
    const dataDo = warsawNowParts().dateKey;
    const end = new Date(`${dataDo}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 1);
    const dataOd = end.toISOString().slice(0, 10);
    const list = await searchSubiektOrdersZd({
      dataOd,
      dataDo,
      page: 1,
      pageSize: 50,
    });
    const cutoff = Date.now() - minutes * 60_000;
    const documents: ZdEstimateLinkCandidate[] = (list.data ?? [])
      .filter((d) => zdListItemMatchesSupplierKhIds(d, [khId]))
      .map((d) => ({
        dokId: Number(d.dok_Id),
        dokNrPelny: String(d.dok_NrPelny ?? "").trim() || `ZD/${d.dok_Id}`,
        dataWyst: d.dok_DataWyst ? String(d.dok_DataWyst).slice(0, 10) : null,
        status: d.dok_Status != null ? Number(d.dok_Status) : null,
      }))
      .filter((d) => {
        if (!(d.dokId > 0)) return false;
        if (!d.dataWyst) return true;
        const t = Date.parse(`${d.dataWyst}T12:00:00Z`);
        // dataWyst jest datą dnia — filtr minutowy słaby; pokazujemy ZD z dziś/wczoraj dla kh
        return Number.isFinite(t) ? t >= cutoff - 48 * 3600_000 : true;
      })
      .slice(0, 20);
    return { ok: true, documents };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się wyszukać świeżych ZD."),
    };
  }
}

export type ZdEstimateListSnapshotsResult =
  | { ok: true; snapshots: ZdEstimateOrderSnapshotRow[] }
  | { ok: false; message: string };

export async function actionListZdEstimateSnapshots(): Promise<ZdEstimateListSnapshotsResult> {
  await requireZdEstimateAdmin("read");
  try {
    const snapshots = await fetchRecentZdEstimateOrderSnapshots(30);
    return { ok: true, snapshots };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się wczytać snapshotów ZD."),
    };
  }
}

export type ZdProductPairsActionResult =
  | { ok: true; pairs: ZdProductPairRow[] }
  | { ok: false; message: string; pairs?: ZdProductPairRow[] };

export async function actionListZdProductPairs(): Promise<ZdProductPairsActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const pairs = await fetchZdProductPairs();
    return { ok: true, pairs };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się wczytać par."),
    };
  }
}

export async function actionUpsertZdProductPair(input: {
  packTwId: number;
  pieceTwId: number;
  unitsPerPack: number;
  packSymbol?: string | null;
  packNazwa?: string | null;
  pieceSymbol?: string | null;
  pieceNazwa?: string | null;
  note?: string | null;
}): Promise<ZdProductPairsActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    await upsertZdProductPair({
      ...input,
      source: "manual",
      forceManual: true,
      createdBy: user.id,
    });
    // „Tylko na prośbę” kanonicznie na pack — przepnij istniejący wpis z piece.
    try {
      const pieceRow = await fetchZdEstimateOnRequest(input.pieceTwId);
      if (pieceRow && input.pieceTwId !== input.packTwId) {
        await upsertZdEstimateOnRequest({
          subiektTwId: input.packTwId,
          twSymbol: input.packSymbol ?? pieceRow.twSymbol,
          twNazwa: (input.packNazwa ?? pieceRow.twNazwa).trim() || pieceRow.twNazwa,
          grtId: pieceRow.grtId,
          grtNazwa: pieceRow.grtNazwa,
          note: pieceRow.note,
          createdBy: user.id,
        });
        await deleteZdEstimateOnRequest(input.pieceTwId);
      }
    } catch {
      /* ignore — lista on-request opcjonalna względem par */
    }
    const pairs = await fetchZdProductPairs();
    return { ok: true, pairs };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się zapisać pary."),
    };
  }
}

export async function actionDeleteZdProductPair(input: {
  id: string;
}): Promise<ZdProductPairsActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdProductPair(input.id);
    const pairs = await fetchZdProductPairs();
    return { ok: true, pairs };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się usunąć pary."),
    };
  }
}

export type ZdProductBomsActionResult =
  | { ok: true; boms: ZdProductBomRow[] }
  | { ok: false; message: string };

export async function actionListZdProductBoms(): Promise<ZdProductBomsActionResult> {
  await requireZdEstimateAdmin("read");
  try {
    const boms = await fetchZdProductBoms();
    return { ok: true, boms };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof Error ? e.message : ZD_BOM_UI.loadErrorShort,
    };
  }
}

export async function actionUpsertZdProductBom(input: {
  parentTwId: number;
  label?: string | null;
  stockAsCover?: boolean;
  preset?:
    | "assemble"
    | "buy_separate"
    | "kit_only"
    | "kit_from_components"
    | string
    | null;
  demandAllocation?: "explode" | "separate" | string | null;
  purchaseTarget?:
    | "components"
    | "as_sold"
    | "kit_only"
    | "kit_from_components"
    | string
    | null;
  note?: string | null;
  parentSymbol?: string | null;
  parentNazwa?: string | null;
  components: {
    componentTwId: number;
    qtyPerParent: number;
    componentSymbol?: string | null;
    componentNazwa?: string | null;
  }[];
}): Promise<ZdProductBomsActionResult> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    await upsertZdProductBom({
      ...input,
      createdBy: user.id,
    });
    const boms = await fetchZdProductBoms();
    return { ok: true, boms };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : ZD_BOM_UI.saveError,
    };
  }
}

export async function actionDeleteZdProductBom(input: {
  id: string;
}): Promise<ZdProductBomsActionResult> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdProductBom(input.id);
    const boms = await fetchZdProductBoms();
    return { ok: true, boms };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : ZD_BOM_UI.deleteError,
    };
  }
}

export async function actionLookupZdProductPairForTwId(
  twId: number
): Promise<
  | {
      ok: true;
      pair: ZdProductPairRow | null;
      role: "pack" | "piece" | null;
    }
  | { ok: false; message: string }
> {
  try {
    const { requireSubiektLookup } = await import("@/lib/auth");
    await requireSubiektLookup();
    const id = Math.trunc(Number(twId));
    if (!(id > 0)) return { ok: true, pair: null, role: null };
    const { fetchZdProductPairByTwId } = await import(
      "@/lib/data/zd-product-pairs"
    );
    const pair = await fetchZdProductPairByTwId(id);
    if (!pair) return { ok: true, pair: null, role: null };
    const role =
      pair.packTwId === id ? "pack" : pair.pieceTwId === id ? "piece" : null;
    return { ok: true, pair, role };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się sprawdzić pary."),
    };
  }
}

/**
 * Sync z GET /products/komplety gdy endpoint będzie dostępny.
 */
export async function actionSyncZdProductPairsFromSubiekt(): Promise<
  ZdProductPairsActionResult & { synced?: number; skipped?: number }
> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    const { searchSubiektProductKomplety } = await import("@/lib/subiekt/api");
    const { filterKompletyForZdProductPairSync } = await import(
      "@/lib/orders/zd-product-pair-sync"
    );
    const list = await searchSubiektProductKomplety({ pageSize: 200 });
    const { accepted, skipped: skippedFilter } =
      filterKompletyForZdProductPairSync(list.data ?? []);
    let synced = 0;
    let skipped = skippedFilter;
    for (const row of accepted) {
      try {
        await upsertZdProductPair({
          packTwId: row.kompletTwId,
          pieceTwId: row.skladnikTwId,
          unitsPerPack: Math.trunc(row.liczba),
          source: "subiekt_komplet",
          subiektKplId: row.kpl_Id,
          packSymbol: row.kompletSymbol,
          pieceSymbol: row.skladnikSymbol,
          createdBy: user.id,
        });
        synced += 1;
      } catch {
        skipped += 1;
      }
    }
    const pairs = await fetchZdProductPairs();
    return { ok: true, pairs, synced, skipped };
  } catch (e) {
    try {
      const pairs = await fetchZdProductPairs();
      return {
        ok: false,
        pairs,
        message:
          userFacingErrorText(e, "Sync kompletów niedostępny - dodaj pary ręcznie lub wdróż GET /products/komplety na hoście ORDERS."),
      };
    } catch {
      return {
        ok: false,
        message:
          userFacingErrorText(e, "Sync kompletów niedostępny - dodaj pary ręcznie lub wdróż GET /products/komplety na hoście ORDERS."),
      };
    }
  }
}

export type ZdEstimateSupplierContactResult =
  | {
      ok: true;
      id: string;
      name: string;
      notes: string;
      mails: string;
      extra_info: string;
      /** Polska → treść maila po polsku, zagranica/import → po angielsku. */
      location: SupplierLocation;
    }
  | { ok: false; message: string };

/** Kontakt karty dostawcy — mailto / kopiuj w panelu po create ZD. */
export async function actionGetSupplierContact(
  supplierId: string
): Promise<ZdEstimateSupplierContactResult> {
  await requireZdEstimateAdmin("read");
  const id = String(supplierId ?? "").trim();
  if (!id) {
    return { ok: false, message: "Brak identyfikatora dostawcy." };
  }
  try {
    const rows = await fetchSuppliersWithSchedules(undefined, {
      supplierIds: [id],
      // Kontakt po create — także dla kart nieaktywnych (szacunek mógł iść z aliasu).
      activeOnly: false,
    });
    const row = rows[0];
    if (!row) {
      return { ok: false, message: "Nie znaleziono dostawcy." };
    }
    return {
      ok: true,
      id: String(row.id),
      name: String(row.name ?? "").trim() || "Dostawca",
      notes: String(row.notes ?? ""),
      mails: String(row.mails ?? ""),
      extra_info: String(row.extra_info ?? ""),
      location: (row.location as SupplierLocation | null) ?? "POLSKA",
    };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się wczytać kontaktu dostawcy."),
    };
  }
}

export type ZdEstimateSupplierScopeResolveResult =
  | {
      ok: true;
      supplierId: string;
      supplierName: string;
      mode: "grupa" | "cecha";
      grupaId: number | null;
      cechaId: number | null;
      label: string;
      source: "db" | "heuristic";
    }
  | {
      ok: false;
      supplierId: string;
      supplierName: string | null;
      reason: "missing" | "ambiguous" | "unavailable" | "not_found";
      message: string;
    };

async function loadSupplierName(supplierId: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("suppliers")
    .select("id, name")
    .eq("id", supplierId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return String((data as { name?: string }).name ?? "").trim() || null;
}

/**
 * Mapuje dostawcę OnTime → zakres estimate (DB lub heurystyka + search Subiekta).
 * Udane trafienie heurystyczne zapisuje mapowanie (kolejne wejścia z DB).
 */
export async function actionResolveZdEstimateScopeForSupplier(
  supplierId: string
): Promise<ZdEstimateSupplierScopeResolveResult> {
  await requireZdEstimateAdmin("read");
  const id = String(supplierId ?? "").trim();
  if (!id) {
    return {
      ok: false,
      supplierId: "",
      supplierName: null,
      reason: "not_found",
      message: "Brak identyfikatora dostawcy.",
    };
  }

  let supplierName: string | null = null;
  try {
    supplierName = await loadSupplierName(id);
  } catch (e) {
    return {
      ok: false,
      supplierId: id,
      supplierName: null,
      reason: "unavailable",
      message:
        userFacingErrorText(e, "Nie udało się wczytać dostawcy."),
    };
  }
  if (!supplierName) {
    return {
      ok: false,
      supplierId: id,
      supplierName: null,
      reason: "not_found",
      message: "Nie znaleziono dostawcy.",
    };
  }

  let dbRow = null;
  try {
    dbRow = await fetchZdEstimateSupplierScope(id);
  } catch (e) {
    return {
      ok: false,
      supplierId: id,
      supplierName,
      reason: "unavailable",
      message:
        userFacingErrorText(e, "Nie udało się odczytać mapowania zakresu."),
    };
  }

  if (dbRow) {
    const resolved = resolveZdEstimateSupplierScopeFromSources({
      supplierName,
      db: {
        mode: dbRow.mode,
        grupaId: dbRow.grupaId,
        cechaId: dbRow.cechaId,
        label: dbRow.label,
      },
      groups: [],
      cechy: [],
    });
    if (resolved.ok) {
      return {
        ok: true,
        supplierId: id,
        supplierName,
        mode: resolved.mode,
        grupaId: resolved.grupaId,
        cechaId: resolved.cechaId,
        label: resolved.label,
        source: "db",
      };
    }
  }

  const orders = resolveSubiektOrdersConfig();
  if (!orders.ok) {
    return {
      ok: false,
      supplierId: id,
      supplierName,
      reason: "unavailable",
      message: orders.message,
    };
  }

  let groups: ZdEstimateScopeCandidate[] = [];
  let cechy: ZdEstimateScopeCandidate[] = [];
  try {
    const token =
      supplierName.split(/\s+/).find((t) => t.trim().length >= 3)?.trim() ??
      supplierName.slice(0, 24);
    const searchQ =
      /ivoclar/i.test(supplierName)
        ? "Ivoclar"
        : /falcon/i.test(supplierName)
          ? "Falcon"
          : token;

    const [gRes, cRes] = await Promise.all([
      searchSubiektProductGroups({ search: searchQ, page: 1, pageSize: 40 }),
      searchSubiektProductCechy({ search: searchQ, page: 1, pageSize: 40 }),
    ]);
    groups = (gRes.data ?? [])
      .map((g) => ({
        mode: "grupa" as const,
        id: Math.trunc(Number(g.grt_Id)),
        label: String(g.grt_Nazwa ?? "").trim() || `Grupa ${g.grt_Id}`,
      }))
      .filter((g) => g.id > 0);
    cechy = (cRes.data ?? [])
      .map((c) => ({
        mode: "cecha" as const,
        id: Math.trunc(Number(c.ctw_Id)),
        label: String(c.ctw_Nazwa ?? "").trim() || `Cecha ${c.ctw_Id}`,
      }))
      .filter((c) => c.id > 0);
  } catch (e) {
    return {
      ok: false,
      supplierId: id,
      supplierName,
      reason: "unavailable",
      message:
        userFacingErrorText(e, "Nie udało się wyszukać grup/cech w Subiekcie."),
    };
  }

  const resolved = resolveZdEstimateSupplierScopeFromSources({
    supplierName,
    db: null,
    groups,
    cechy,
  });

  if (!resolved.ok) {
    const message =
      resolved.reason === "ambiguous"
        ? "Wiele możliwych zakresów Subiekta - wybierz grupę lub cechę ręcznie."
        : "Nie udało się dobrać grupy ani cechy po nazwie dostawcy - przypisz zakres.";
    return {
      ok: false,
      supplierId: id,
      supplierName,
      reason: resolved.reason,
      message,
    };
  }

  try {
    await upsertZdEstimateSupplierScope({
      supplierId: id,
      mode: resolved.mode,
      grupaId: resolved.grupaId,
      cechaId: resolved.cechaId,
      label: resolved.label,
    });
  } catch {
    // Mapowanie opcjonalne przy pierwszym trafieniu — szacunek i tak działa.
  }

  return {
    ok: true,
    supplierId: id,
    supplierName,
    mode: resolved.mode,
    grupaId: resolved.grupaId,
    cechaId: resolved.cechaId,
    label: resolved.label,
    source: "heuristic",
  };
}

export async function actionUpsertZdEstimateSupplierScope(input: {
  /** Zmiana istniejącego zakresu; bez — dodanie kolejnego zakresu dostawcy. */
  scopeId?: string | null;
  supplierId: string;
  mode: "grupa" | "cecha";
  grupaId?: number | null;
  cechaId?: number | null;
  label?: string | null;
}): Promise<
  | { ok: true; scope: Awaited<ReturnType<typeof upsertZdEstimateSupplierScope>> }
  | { ok: false; message: string }
> {
  const user = await requireZdEstimateAdmin("mutate");
  try {
    const scope = await upsertZdEstimateSupplierScope({
      ...input,
      updatedBy: user.id,
    });
    return { ok: true, scope };
  } catch (e) {
    return {
      ok: false,
      message:
        userFacingErrorText(e, "Nie udało się zapisać mapowania zakresu."),
    };
  }
}

export async function actionGetZdBoostPowerPreset(): Promise<
  | { ok: true; preset: ZdBoostPowerPreset }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  try {
    const preset = await fetchZdBoostPowerPreset();
    return { ok: true, preset };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się wczytać mocy boosta."),
    };
  }
}

export async function actionSetZdBoostPowerPreset(input: {
  preset: ZdBoostPowerPreset | string;
}): Promise<
  | { ok: true; preset: ZdBoostPowerPreset }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("mutate");
  try {
    const preset = await upsertZdBoostPowerPreset(
      normalizeZdBoostPowerPreset(input.preset)
    );
    return { ok: true, preset };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się zapisać mocy boosta."),
    };
  }
}

export async function actionListZdEstimateSupplierScopes(): Promise<
  | {
      ok: true;
      scopes: Awaited<ReturnType<typeof listZdEstimateSupplierScopes>>;
    }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  try {
    const scopes = await listZdEstimateSupplierScopes();
    return { ok: true, scopes };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(
        e,
        "Nie udało się wczytać mapowań zakresów dostawców."
      ),
    };
  }
}

export async function actionSetPrimaryZdEstimateSupplierScope(input: {
  scopeId: string;
}): Promise<
  | { ok: true; scopes: Awaited<ReturnType<typeof setPrimaryZdEstimateSupplierScope>> }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("mutate");
  try {
    return { ok: true, scopes: await setPrimaryZdEstimateSupplierScope(input.scopeId) };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się ustawić zakresu głównego."),
    };
  }
}

export async function actionDeleteZdEstimateSupplierScope(input: {
  scopeId: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("mutate");
  try {
    await deleteZdEstimateSupplierScope(input.scopeId);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(
        e,
        "Nie udało się usunąć mapowania zakresu."
      ),
    };
  }
}

export async function actionSaveZdEstimateUiPrefs(input: {
  patch: Partial<import("@/lib/orders/zd-estimate-prefs").ZdEstimateUiPrefs>;
}): Promise<
  | { ok: true; prefs: import("@/lib/orders/zd-estimate-prefs").ZdEstimateUiPrefs }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("mutate");
  try {
    const prefs = await upsertOwnZdEstimateUiPrefs(input.patch);
    return { ok: true, prefs };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się zapisać preferencji."),
    };
  }
}

export async function actionGetZdEstimateExtrasPolicy(): Promise<
  | {
      ok: true;
      policy: import("@/lib/orders/zd-estimate-extras-policy").ZdEstimateExtrasPolicy;
    }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  try {
    return { ok: true, policy: await fetchZdEstimateExtrasPolicy() };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się wczytać polityki próśb."),
    };
  }
}

export async function actionSetZdEstimateExtrasPolicy(input: {
  policy: string;
}): Promise<
  | {
      ok: true;
      policy: import("@/lib/orders/zd-estimate-extras-policy").ZdEstimateExtrasPolicy;
    }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("mutate");
  try {
    const policy = await upsertZdEstimateExtrasPolicy(
      parseZdEstimateExtrasPolicy(input.policy)
    );
    return { ok: true, policy };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się zapisać polityki próśb."),
    };
  }
}

export async function actionGetZdEstimateSnapshotLines(input: {
  snapshotId: string;
}): Promise<
  | {
      ok: true;
      lines: import("@/lib/data/zd-estimate-order-snapshots").ZdEstimateOrderSnapshotLineRow[];
    }
  | { ok: false; message: string }
> {
  await requireZdEstimateAdmin("read");
  try {
    const lines = await fetchZdEstimateOrderSnapshotLines(input.snapshotId);
    return { ok: true, lines };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(e, "Nie udało się wczytać linii snapshotu."),
    };
  }
}

export async function actionSetZdEstimateSnapshotHistoryEligible(input: {
  snapshotId: string;
  eligible: boolean;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireZdEstimateAdmin("mutate");
  try {
    await updateZdEstimateSnapshotEligibleForHistory(
      input.snapshotId,
      input.eligible
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      message: userFacingErrorText(
        e,
        "Nie udało się zmienić kwalifikacji historii."
      ),
    };
  }
}

// ============================================================================
// Sesje UI kreatora ZD (/zakupy/szacunek) — snapshot + odtwarzanie po nawigacji
// ============================================================================

/** TTL w DB (housekeeping). Timer 3 min „away” liczy klient — DB musi żyć dłużej niż praca przy liście. */
const ZD_ESTIMATE_UI_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const ZD_ESTIMATE_UI_SESSION_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ZdEstimateUiSessionPayload = ZdEstimateUiSessionSnapshot;

function parseZdEstimateUiSessionId(
  raw: string | null | undefined
): string | null {
  const id = String(raw ?? "").trim();
  if (!id || !ZD_ESTIMATE_UI_SESSION_ID_RE.test(id)) return null;
  return id.toLowerCase();
}

function isUniqueViolationMessage(message: string | undefined): boolean {
  const m = (message ?? "").toLowerCase();
  return m.includes("duplicate key") || m.includes("unique constraint");
}

/**
 * Ephemeral snapshot workbencha „Policz ZD” (zd_estimate_ui_sessions).
 *
 * Świadomie bez revalidatePath/revalidateTag — snapshot nie jest źródłem RSC,
 * a pełny refresh po Server Action resetuje workbench / wyściguje z tokenem
 * sessionStorage. Wyjątek zarejestrowany w MissingRevalidateAfterMutation.ql.
 */
async function persistZdEstimateUiSessionSnapshot(input: {
  payload: ZdEstimateUiSessionPayload;
  schemaVersion: number;
}): Promise<
  | { ok: true; sessionId: string; rotated: true }
  | { ok: false; message: string; rotated: boolean }
> {
  // Ta sama bramka co pozostałe akcje sesji UI (dostęp do kreatora, nie każdy zalogowany).
  const user = await zdEstimateUiSessionUser();
  if (!user) {
    return { ok: false, message: "Brak sesji.", rotated: false };
  }

  const supabase = createAdminClient();

  const clearActive = async (): Promise<
    { ok: true } | { ok: false; message: string }
  > => {
    const { error } = await supabase
      .from("zd_estimate_ui_sessions")
      .delete()
      .eq("owner_user_id", user.id)
      .eq("status", "active");
    if (error) {
      console.error("[zd-ui-session] delete active failed", error.message);
      return { ok: false, message: error.message };
    }
    return { ok: true };
  };

  const insertActive = async (): Promise<
    | { ok: true; sessionId: string }
    | { ok: false; message: string }
  > => {
    const now = new Date();
    const { data, error } = await supabase
      .from("zd_estimate_ui_sessions")
      .insert({
        owner_user_id: user.id,
        status: "active",
        expires_at: new Date(
          now.getTime() + ZD_ESTIMATE_UI_SESSION_TTL_MS
        ).toISOString(),
        payload: input.payload as unknown,
        schema_version: input.schemaVersion,
      })
      .select("id")
      .single();

    if (error || !data) {
      return {
        ok: false,
        message: error?.message ?? "Nie udało się utworzyć sesji.",
      };
    }
    return { ok: true, sessionId: data.id };
  };

  // Nowe „Policz” zastępuje poprzednią aktywną sesję.
  const cleared = await clearActive();
  if (!cleared.ok) return { ...cleared, rotated: false };

  let created = await insertActive();
  if (!created.ok && isUniqueViolationMessage(created.message)) {
    // Wyścig dwóch Policz — spróbuj jeszcze raz po ponownym clear.
    const clearedAgain = await clearActive();
    if (!clearedAgain.ok) return { ...clearedAgain, rotated: true };
    created = await insertActive();
  }

  if (!created.ok) {
    console.error("[zd-ui-session] create failed", created.message);
    return { ...created, rotated: true };
  }

  return { ok: true, sessionId: created.sessionId, rotated: true };
}

/** Sesja UI kreatora: tylko użytkownik z dostępem do kreatora ZD (nie każdy zalogowany). */
async function zdEstimateUiSessionUser() {
  try {
    return await requireZdEstimateAdmin("read");
  } catch {
    return null;
  }
}

export async function actionCreateZdEstimateUiSession(input: {
  payload: ZdEstimateUiSessionPayload;
  schemaVersion: number;
}): Promise<
  | { ok: true; sessionId: string }
  | { ok: false; message: string }
> {
  const user = await zdEstimateUiSessionUser();
  if (!user) {
    return { ok: false, message: "Brak sesji." };
  }
  return persistZdEstimateUiSessionSnapshot(input);
}

export async function actionUpsertZdEstimateUiSessionSnapshot(input: {
  sessionId: string;
  payload: ZdEstimateUiSessionPayload;
  schemaVersion: number;
}): Promise<
  | { ok: true; sessionId: string }
  | { ok: false; message: string; reason: "not_found" | "error" }
> {
  const user = await zdEstimateUiSessionUser();
  if (!user) {
    return { ok: false, message: "Brak sesji.", reason: "error" };
  }

  const sessionId = parseZdEstimateUiSessionId(input.sessionId);
  if (!sessionId) {
    return { ok: false, message: "Nieprawidłowy identyfikator sesji.", reason: "error" };
  }

  const supabase = createAdminClient();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + ZD_ESTIMATE_UI_SESSION_TTL_MS
  ).toISOString();

  const { data, error } = await supabase
    .from("zd_estimate_ui_sessions")
    .update({
      status: "active",
      expires_at: expiresAt,
      payload: input.payload as unknown,
      schema_version: input.schemaVersion,
      updated_at: now.toISOString(),
    })
    .eq("id", sessionId)
    .eq("owner_user_id", user.id)
    .eq("status", "active")
    .select("id")
    .maybeSingle();

  if (error) {
    return { ok: false, message: error.message, reason: "error" };
  }

  if (!data) {
    // Nie odtwarzaj tu — recreate po stronie klienta tylko gdy sessionId nadal bieżący
    // (inaczej stary in-flight upsert kasowałby nowszą sesję po „Policz”).
    return {
      ok: false,
      message: "Nie udało się zaktualizować sesji - wygasła lub nie istnieje.",
      reason: "not_found",
    };
  }

  return { ok: true, sessionId: data.id };
}

export async function actionGetZdEstimateUiSession(input: {
  sessionId: string;
}): Promise<
  | {
      ok: true;
      payload: ZdEstimateUiSessionPayload;
      schemaVersion: number;
      status: string;
      expiresAt: string;
      updatedAt: string;
    }
  | { ok: false; message: string; reason: "not_found" | "expired" }
> {
  const user = await zdEstimateUiSessionUser();
  if (!user) {
    return { ok: false, message: "Brak sesji.", reason: "not_found" };
  }

  const sessionId = parseZdEstimateUiSessionId(input.sessionId);
  if (!sessionId) {
    return { ok: false, message: "Nieprawidłowy identyfikator sesji.", reason: "not_found" };
  }

  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("zd_estimate_ui_sessions")
    .select("payload, schema_version, status, expires_at, updated_at")
    .eq("id", sessionId)
    .eq("owner_user_id", user.id)
    .maybeSingle();

  if (error) {
    return { ok: false, message: error.message, reason: "not_found" };
  }

  if (!data) {
    return { ok: false, message: "Nie znaleziono sesji.", reason: "not_found" };
  }

  const expiresAt =
    data.expires_at instanceof Date ? data.expires_at : new Date(data.expires_at);
  const expired =
    data.status !== "active" || expiresAt.getTime() <= Date.now();

  if (expired) {
    await supabase
      .from("zd_estimate_ui_sessions")
      .delete()
      .eq("id", sessionId)
      .eq("owner_user_id", user.id);
    return { ok: false, message: "Zapamiętana lista wygasła - policz ją od nowa.", reason: "expired" };
  }

  return {
    ok: true,
    payload: data.payload as ZdEstimateUiSessionSnapshot,
    schemaVersion: Number(data.schema_version),
    status: data.status as string,
    expiresAt: expiresAt.toISOString(),
    updatedAt: (data.updated_at instanceof Date ? data.updated_at : new Date(data.updated_at)).toISOString(),
  };
}

export async function actionDeleteZdEstimateUiSession(input: {
  sessionId: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await zdEstimateUiSessionUser();
  if (!user) {
    return { ok: false, message: "Brak sesji." };
  }

  const sessionId = parseZdEstimateUiSessionId(input.sessionId);
  if (!sessionId) {
    return { ok: false, message: "Nieprawidłowy identyfikator sesji." };
  }

  const supabase = createAdminClient();

  const { error } = await supabase
    .from("zd_estimate_ui_sessions")
    .delete()
    .eq("id", sessionId)
    .eq("owner_user_id", user.id);

  if (error) {
    return { ok: false, message: error.message };
  }

  return { ok: true };
}


/** Klasa towaru w Kreatorze: ABC (zysk 12 mies.) × XYZ (zmienność), z ręcznym nadpisaniem z pulpitu automatu. */
export type ZdEstimateSkuClass = { abc: "A" | "B" | "C"; xyz: "X" | "Y" | "Z" | "N"; overridden: boolean };

/**
 * Kreator ZD → kolumna „Klasa” i kolejność przeglądu (A najpierw). Klasy nie zmieniają ilości (spec §8.2).
 * Tylko odczyt; bez migracji 194 / bez przeliczonych klas — pusto.
 */
export async function actionFetchZdEstimateSkuClasses(input: { twIds: number[] }): Promise<
  { ok: true; classes: Record<string, ZdEstimateSkuClass> } | { ok: false; message: string }
> {
  try {
    await requireZdEstimateAdmin("read");
    const ids = [...new Set((input.twIds ?? []).map((x) => Math.trunc(Number(x))).filter((x) => Number.isSafeInteger(x) && x > 0))].slice(0, 5000);
    if (!ids.length) return { ok: true, classes: {} };
    const res = await query<{ tw: number; abc: string; xyz: string; overridden: boolean }>(
      `SELECT subiekt_tw_id AS tw, COALESCE(override_abc, abc) AS abc, COALESCE(override_xyz, xyz) AS xyz,
              (override_abc IS NOT NULL OR override_xyz IS NOT NULL) AS overridden
         FROM zd_sku_class WHERE subiekt_tw_id = ANY($1::int[])`,
      [ids]
    );
    const classes: Record<string, ZdEstimateSkuClass> = {};
    for (const r of res.rows) {
      classes[String(r.tw)] = {
        abc: r.abc.trim() as ZdEstimateSkuClass["abc"],
        xyz: r.xyz.trim() as ZdEstimateSkuClass["xyz"],
        overridden: r.overridden === true,
      };
    }
    return { ok: true, classes };
  } catch (e) {
    if (isUndefinedTableError(e)) return { ok: true, classes: {} };
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wczytać klas towarów.") };
  }
}
