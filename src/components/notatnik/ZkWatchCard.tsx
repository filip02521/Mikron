"use client";

import { SearchHighlightText } from "@/components/moje/SearchHighlightText";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";
import { useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { actionRefreshZkWatchFromSubiekt, actionRestoreZkWatch, actionDeleteArchivedZkWatch } from "@/app/actions/sales-notepad";
import { ActionLoadingOverlay, actionLoadingVirtualItemScopeClass } from "@/components/ui/ActionLoadingOverlay";
import { cn } from "@/lib/cn";
import { formatZkWatchDisplayNumber, zkWatchStatusLabel } from "@/lib/sales/notepad-format";
import { isFollowUpDue, buildMojeClientLink, formatFollowUpLabel } from "@/lib/sales/notepad-follow-up";
import {
  prosbaHrefFromZkWatch,
  stashZkProsbaPrefill,
  type ZkProsbaPrefillOptions,
} from "@/lib/orders/zk-watch-prosba-prefill";
import { zkWatchTeethDraftsReady } from "@/lib/sales/zk-watch-teeth-draft";
import { appendMojeFocusOrderIds } from "@/lib/orders/moje-order-focus";
import type { ZkLinkableOrder, ZkWatchOrderHints } from "@/lib/sales/zk-watch-order-link";
import { collectPartialLineKeysFromCoverage } from "@/lib/sales/zk-watch-order-link";
import {
  deriveZkCaseNotePendingAttachKind,
  deriveZkCaseNoteProsbaStatus,
  openZkLinkedOrdersWithCaseNoteState,
  zkCaseNoteProsbaStatusCopy,
} from "@/lib/sales/zk-watch-case-note-prosba";
import {
  allZkWatchLinesCheckboxChecked,
  applyZkProsbaStockFilterToCardAction,
  deriveZkWatchProsbaCardAction,
  buildZkWatchLineStatusSummary,
  formatZkProsbaCardActionLabelAfterStockFilter,
  formatZkWatchLineCheckboxPreview,
  formatZkWatchLineCheckboxShort,
  formatZkWatchProsbaRowMeta,
  resolveZkWatchProsbaCardLineKeys,
  resolveZkWatchProsbaPrefillLineKeys,
} from "@/lib/sales/zk-watch-line-ui-state";
import type { ZkWatchRefreshDiff } from "@/lib/sales/zk-watch-refresh-diff";
import type { SalesZkWatch } from "@/types/database";
import { panelTypography } from "@/lib/ui/ontime-theme";
import {
  buildZkWatchCardMetaSummary,
  deriveZkWatchFollowUpDueBadge,
  deriveZkWatchRowAttention,
  deriveZkWatchRowSecondaryMeta,
} from "@/lib/sales/zk-watch-row-attention";
import {
  zkWatchArchivedRowShellClass,
  zkWatchDefaultRowShellClass,
} from "@/lib/ui/zk-watch-attention-styles";
import { zkWatchRowActionBarClass } from "@/lib/ui/zk-watch-row-action-styles";
import { formatZkWatchNotePreview } from "@/lib/sales/zk-watch-row-display";
import { ZkCaseNoteProsbaChip } from "./ZkCaseNoteProsbaChip";
import { ZkWatchFollowUpButton } from "./ZkWatchFollowUpButton";
import { ZkWatchOverflowMenu } from "./ZkWatchOverflowMenu";
import { ZkWatchProsbaActions } from "./ZkWatchProsbaActions";
import { ZkWatchRowStatusBadge } from "./ZkWatchRowStatusBadge";
import { IconArchive, IconCircleCheck, IconNotepad, IconPackageCheck } from "@/components/icons/StrokeIcons";
import { Badge } from "@/components/ui/Badge";
import { formatPlDate } from "@/lib/display-labels";
import { zkWatchRowActionPickupClass, zkWatchRowActionPrimaryClass } from "@/lib/ui/zk-watch-row-action-styles";
import Link from "next/link";
import { buildZkWatchOpenProsbaPreviewEntries } from "@/lib/sales/zk-watch-prosba-preview";
import { deriveZkWatchRowStatus, type ZkWatchRowDelivery } from "@/lib/sales/zk-watch-row-status";
import { buildZkWatchLineViews } from "@/lib/sales/zk-watch-lines";
import {
  countZkWatchLinesOutsideTrackedScope,
  filterZkWatchProductLineViewsForScope,
  formatZkWatchProsbaScopeSummary,
  hasZkWatchTrackedProsbaScope,
  productLineViews,
} from "@/lib/sales/zk-watch-prosba-scope";
import { zkWatchLineViewToProsbaScopeLine } from "@/lib/orders/prosba-stock-check";
import { useZkProsbaLineKeysStockFilter } from "@/hooks/useZkProsbaLineKeysStockFilter";
import { isTextSelectionInside } from "@/lib/ui/panel-row-actions-reveal";
import { askConfirm } from "@/components/ui/ConfirmHost";

export function ZkWatchCard({
  watch,
  anchorId,
  orderHints,
  linkableOrders = [],
  readOnly,
  delegatePreview = false,
  tourPreview = false,
  onRestored,
  onRefreshed,
  onDeleted,
  archived,
  subiektReachable = true,
  compact = true,
  onLinesModalOpenChange,
  hasNewWarehouseArrival = false,
  hasNewZkLines = false,
  isNewlyAdded = false,
  newLineKeys,
  searchQuery = null,
  onProsbaScopeRequested,
  onTeethDraftRequested,
  teethRegistry,
  onRequestCloseWatch,
  closePreviewLoading = false,
  autoProsbaPending = false,
  closeFlowError,
}: {
  watch: SalesZkWatch;
  /** Kotwica #watch-… — na karcie, nie na liście (unika obcinania obwódki). */
  anchorId?: string;
  orderHints?: ZkWatchOrderHints;
  linkableOrders?: ZkLinkableOrder[];
  readOnly?: boolean;
  delegatePreview?: boolean;
  tourPreview?: boolean;
  onRestored?: (watch: SalesZkWatch) => void;
  onRefreshed?: (
    watch: SalesZkWatch,
    refreshDiff?: ZkWatchRefreshDiff,
    options?: { skipRouterRefresh?: boolean }
  ) => void;
  onDeleted?: () => void;
  archived?: boolean;
  compact?: boolean;
  subiektReachable?: boolean;
  onLinesModalOpenChange?: (open: boolean, options?: { focusNote?: boolean }) => void;
  hasNewWarehouseArrival?: boolean;
  hasNewZkLines?: boolean;
  isNewlyAdded?: boolean;
  newLineKeys?: string[];
  /** Fraza z „Szukaj na liście ZK” — dopasowanie zaznaczone w numerze, kliencie i towarach. */
  searchQuery?: string | null;
  /** Ponowne otwarcie modala zakresu prośby (gdy jeszcze nie skonfigurowano). */
  onProsbaScopeRequested?: (watchId: string) => void;
  onTeethDraftRequested?: (watchId: string) => void;
  teethRegistry?: import("@/lib/sales/zk-watch-teeth-draft").TeethDraftRegistryLookup;
  onRequestCloseWatch?: (watch: SalesZkWatch) => void;
  closePreviewLoading?: boolean;
  autoProsbaPending?: boolean;
  closeFlowError?: string;
}) {
  const [restoring, setRestoring] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [prosbaStockArmed, setProsbaStockArmed] = useState(false);
  const [error, setError] = useState<{ watchId: string; message: string } | null>(null);
  const displayError =
    closeFlowError ??
    (error?.watchId === watch.id ? error.message : null);

  const lineViews = useMemo(() => buildZkWatchLineViews(watch), [watch]);
  const scopedLineViews = useMemo(
    () => filterZkWatchProductLineViewsForScope(lineViews, watch, { showAllLines: false }),
    [lineViews, watch]
  );
  const hasTrackedScope = useMemo(() => hasZkWatchTrackedProsbaScope(watch), [watch]);
  const hiddenOutsideScope = useMemo(
    () => countZkWatchLinesOutsideTrackedScope(watch, lineViews),
    [watch, lineViews]
  );
  const checkboxContext = useMemo(
    () => ({
      newLineKeys: newLineKeys ?? [],
      inStockLineKeys: orderHints?.inStockLineKeys ?? [],
      informacjaReadyLineKeys: orderHints?.informacjaReadyLineKeys ?? [],
      informacjaAcknowledgedLineKeys: orderHints?.informacjaAcknowledgedLineKeys ?? [],
      scopeExcludedLineKeys: orderHints?.scopeExcludedLineKeys ?? [],
      lineCoverageByKey: orderHints?.lineCoverageByKey,
    }),
    [newLineKeys, orderHints]
  );
  const linesShort = formatZkWatchLineCheckboxShort({
    lineViews: scopedLineViews,
    ...checkboxContext,
  });
  const linesPreview = formatZkWatchLineCheckboxPreview({
    lineViews: scopedLineViews,
    ...checkboxContext,
  });
  const hasLines = lineViews.length > 0 || Boolean(watch.line_summary?.trim());

  const followUpDue = !archived && isFollowUpDue(watch.follow_up_at);
  const notePreview = formatZkWatchNotePreview(watch.note);
  const noteProsbaState = useMemo(
    () => openZkLinkedOrdersWithCaseNoteState(watch, linkableOrders),
    [watch, linkableOrders]
  );
  const noteProsbaStatus = deriveZkCaseNoteProsbaStatus({
    note: watch.note,
    includeNoteInProsba: Boolean(watch.include_note_in_prosba),
    openOrderCount: noteProsbaState.openOrders.length,
    openOrdersWithMatchingNoteCount: noteProsbaState.withNote.length,
  });
  const noteProsbaPendingKind = deriveZkCaseNotePendingAttachKind(
    noteProsbaState.withoutNote
  );
  const noteProsbaCopy = zkCaseNoteProsbaStatusCopy(
    noteProsbaStatus,
    noteProsbaPendingKind
  );
  const mojeClientHref = buildMojeClientLink(watch.sales_person_id, watch.client_label, {
    preview: readOnly || tourPreview,
    clientKhId: watch.client_kh_id,
    zkWatchId: watch.id,
    zkNumber: watch.zk_number,
  });
  const hasOpenMatchingProsba = (orderHints?.matchingOpenRequestCount ?? 0) > 0;
  const prosbaInTokuHref = appendMojeFocusOrderIds(
    mojeClientHref,
    orderHints?.matchingOpenRequestIds ?? []
  );
  const allLinesChecked = allZkWatchLinesCheckboxChecked({
    lineViews: scopedLineViews,
    ...checkboxContext,
  });
  const subiektRealized = zkWatchStatusLabel(watch) === "Zrealizowane";
  const readyToClose = !archived && (allLinesChecked || subiektRealized);
  const regalWaitingCount = orderHints?.regalWaitingLineKeys?.length ?? 0;
  const hasRegalWaiting = regalWaitingCount > 0;
  const hasInformacjaReady = (orderHints?.informacjaReadyLineKeys?.length ?? 0) > 0;
  const uncoveredLineKeys = useMemo(
    () => orderHints?.uncoveredLineKeys ?? [],
    [orderHints?.uncoveredLineKeys]
  );
  const openProsbaLineKeys = orderHints?.openProsbaCoveredLineKeys ?? [];
  const productLineCount = lineViews.filter((line) => line.key !== "summary").length;
  const prosbaScopeConfigured = orderHints?.prosbaScopeConfigured ?? false;
  const prosbaCardAction = deriveZkWatchProsbaCardAction({
    lineCount: productLineCount,
    uncoveredLineKeys,
    openProsbaLineKeys,
    partialLineKeys: collectPartialLineKeysFromCoverage(orderHints?.lineCoverageByKey),
    regalWaitingLineKeys: orderHints?.regalWaitingLineKeys ?? [],
    informacjaReadyLineKeys: orderHints?.informacjaReadyLineKeys ?? [],
    scopeExcludedLineKeys: orderHints?.scopeExcludedLineKeys ?? [],
    newLineKeys: newLineKeys ?? [],
    hasOpenMatchingProsba,
  });

  const prosbaScopeLines = useMemo(
    () =>
      lineViews
        .filter((line) => line.key !== "summary")
        .map((line) => zkWatchLineViewToProsbaScopeLine(line)),
    [lineViews]
  );
  const prosbaActionLineKeys = useMemo(() => {
    if (prosbaCardAction.kind !== "new_prosba" && prosbaCardAction.kind !== "supplement") {
      return [] as string[];
    }
    return resolveZkWatchProsbaCardLineKeys({
      action: prosbaCardAction,
      uncoveredLineKeys,
    });
  }, [prosbaCardAction, uncoveredLineKeys]);
  const prosbaStockFilterEnabled =
    prosbaStockArmed &&
    !archived &&
    !readOnly &&
    !tourPreview &&
    uncoveredLineKeys.length > 0 &&
    (prosbaCardAction.kind === "new_prosba" || prosbaCardAction.kind === "supplement");
  const {
    stockLoading: prosbaStockLoading,
    allOnStock: prosbaAllOnStock,
    lineKeysToOrder: prosbaStockFilteredKeys,
    rawStockByTwId: prosbaRawStockByTwId,
  } = useZkProsbaLineKeysStockFilter(
    prosbaScopeLines,
    uncoveredLineKeys,
    prosbaStockFilterEnabled,
    prosbaScopeConfigured ? { orderMarkedKeys: prosbaActionLineKeys } : undefined
  );
  const displayProsbaCardAction = useMemo(
    () =>
      applyZkProsbaStockFilterToCardAction({
        action: prosbaCardAction,
        stockLoading: prosbaStockLoading,
        allOnStock: prosbaAllOnStock,
        hasOpenMatchingProsba,
        explicitScopeSelection: prosbaScopeConfigured,
      }),
    [
      prosbaCardAction,
      prosbaStockLoading,
      prosbaAllOnStock,
      hasOpenMatchingProsba,
      prosbaScopeConfigured,
    ]
  );
  const prosbaButtonLabel = useMemo(() => {
    if (displayProsbaCardAction.kind === "view_open") {
      return displayProsbaCardAction.label;
    }
    if (
      displayProsbaCardAction.kind === "covered" ||
      displayProsbaCardAction.kind === "none"
    ) {
      return undefined;
    }
    const sourceCount = prosbaActionLineKeys.length;
    const filteredCount =
      prosbaScopeConfigured || !prosbaStockFilterEnabled
        ? sourceCount
        : prosbaStockFilteredKeys.length;
    return formatZkProsbaCardActionLabelAfterStockFilter({
      action: displayProsbaCardAction,
      stockLoading: prosbaStockLoading,
      allOnStock: prosbaAllOnStock,
      filteredCount,
      sourceCount,
      hasOpenMatchingProsba,
      explicitScopeSelection: prosbaScopeConfigured,
    });
  }, [
    displayProsbaCardAction,
    prosbaActionLineKeys.length,
    prosbaScopeConfigured,
    prosbaStockFilterEnabled,
    prosbaStockFilteredKeys.length,
    prosbaStockLoading,
    prosbaAllOnStock,
    hasOpenMatchingProsba,
  ]);

  const prosbaPrefillOptions: ZkProsbaPrefillOptions | undefined = useMemo(() => {
    const lineKeys = resolveZkWatchProsbaPrefillLineKeys({
      action: prosbaCardAction,
      uncoveredLineKeys,
      prosbaScopeConfigured,
      stockFilteredKeys: prosbaStockFilteredKeys,
      applyStockFilter: prosbaStockFilterEnabled,
    });
    if (prosbaCardAction.kind === "supplement") {
      return lineKeys?.length
        ? { lineKeys, mode: "supplement" }
        : undefined;
    }
    if (prosbaCardAction.kind === "new_prosba") {
      return lineKeys?.length ? { lineKeys } : undefined;
    }
    return undefined;
  }, [
    prosbaCardAction,
    uncoveredLineKeys,
    prosbaScopeConfigured,
    prosbaStockFilteredKeys,
    prosbaStockFilterEnabled,
  ]);

  const prosbaHref = prosbaHrefFromZkWatch(watch, prosbaPrefillOptions);

  const teethDraftsIncomplete = useMemo(() => {
    if (!teethRegistry) return false;
    if (prosbaCardAction.kind !== "new_prosba" && prosbaCardAction.kind !== "supplement") {
      return false;
    }
    // Przed ustaleniem zakresu nie wymagaj list — modal early draft odpala się po zapisie scope.
    if (!prosbaScopeConfigured && teethRegistry.catalogAvailable !== false) {
      return false;
    }
    return !zkWatchTeethDraftsReady(watch, teethRegistry, {
      lineKeys: prosbaPrefillOptions?.lineKeys,
      requestKind: "zamowienie",
    });
  }, [
    teethRegistry,
    watch,
    prosbaCardAction.kind,
    prosbaPrefillOptions?.lineKeys,
    prosbaScopeConfigured,
  ]);

  const prosbaScopeSummary = prosbaScopeConfigured
    ? formatZkWatchProsbaScopeSummary(watch, lineViews)
    : null;

  const lineStatusSummary = orderHints
    ? buildZkWatchLineStatusSummary({
        lineViews: scopedLineViews,
        newLineKeys: newLineKeys ?? [],
        inStockLineKeys: orderHints.inStockLineKeys,
        informacjaReadyLineKeys: orderHints.informacjaReadyLineKeys,
        informacjaAcknowledgedLineKeys: orderHints.informacjaAcknowledgedLineKeys,
        scopeExcludedLineKeys: orderHints.scopeExcludedLineKeys,
        lineCoverageByKey: orderHints.lineCoverageByKey,
      })
    : null;

  const attentionInput = {
    archived,
    hasNewWarehouseArrival,
    followUpDue,
    followUpLabel: followUpDue ? formatFollowUpLabel(watch.follow_up_at) : null,
    regalWaitingCount,
    hasRegalWaiting,
    hasInformacjaReady,
    hasNewZkLines,
    isNewlyAdded,
    readyToClose,
    subiektRealized,
    hiddenOutsideScope,
  };
  const primaryAttention = deriveZkWatchRowAttention(attentionInput);
  const followUpDueBadge = deriveZkWatchFollowUpDueBadge(attentionInput);
  const prosbaRowMeta = prosbaScopeConfigured
    ? formatZkWatchProsbaRowMeta(displayProsbaCardAction)
    : null;
  const cardMetaSummary = buildZkWatchCardMetaSummary({
    prosbaScopeSummary,
    prosbaRowMeta,
    lineStatusSummary,
    secondaryMeta: deriveZkWatchRowSecondaryMeta(attentionInput),
    primaryAttention,
  });

  const prosbaActionCount = uncoveredLineKeys.length;

  function handleProsbaClick(event: MouseEvent<HTMLAnchorElement>) {
    // Także przed ustaleniem zakresu: bez list zębów formularz i tak nie przyjmie pozycji,
    // więc klik prowadzi najpierw do wyboru zębów (kolor, wzór, rozmiar).
    const teethMissing =
      teethDraftsIncomplete ||
      (teethRegistry != null &&
        (prosbaCardAction.kind === "new_prosba" || prosbaCardAction.kind === "supplement") &&
        !zkWatchTeethDraftsReady(watch, teethRegistry, {
          lineKeys: prosbaPrefillOptions?.lineKeys,
          requestKind: "zamowienie",
        }));
    if (teethMissing) {
      event.preventDefault();
      onTeethDraftRequested?.(watch.id);
      return;
    }
    setProsbaStockArmed(true);
    const ok = stashZkProsbaPrefill(watch, {
      ...prosbaPrefillOptions,
      stockByTwId: prosbaRawStockByTwId,
      ...(teethRegistry ? { teethRegistry } : {}),
    });
    if (!ok) {
      event.preventDefault();
      setError({
        watchId: watch.id,
        message: teethDraftsIncomplete
          ? "Najpierw uzupełnij listę zębów dla pozycji ZK."
          : "Brak pozycji do dodania do prośby - odśwież ZK z Subiekta.",
      });
    }
  }

  function handleInformacjaClick(event: MouseEvent<HTMLAnchorElement>) {
    // Informacja nie wymaga list zębów — teeth gate dotyczy tylko zamówienia.
    setProsbaStockArmed(true);
    const ok = stashZkProsbaPrefill(watch, {
      ...prosbaPrefillOptions,
      requestKind: "informacja",
      stockByTwId: prosbaRawStockByTwId,
      ...(teethRegistry ? { teethRegistry } : {}),
    });
    if (!ok) {
      event.preventDefault();
      setError({
        watchId: watch.id,
        message: "Brak pozycji do dodania do prośby - odśwież ZK z Subiekta.",
      });
    }
  }
  const canEdit = !readOnly && !tourPreview && !archived;
  const canEditZkActions = canEdit && !delegatePreview;
  const informacjaHref =
    canEdit &&
    (prosbaCardAction.kind === "new_prosba" || prosbaCardAction.kind === "supplement")
      ? prosbaHrefFromZkWatch(watch, {
          ...prosbaPrefillOptions,
          requestKind: "informacja",
        })
      : null;
  const pending =
    restoring ||
    deleting ||
    refreshing ||
    closePreviewLoading ||
    autoProsbaPending;
  const showCardOverlay = closePreviewLoading || autoProsbaPending;

  const prosbaViewHref =
    displayProsbaCardAction.kind === "view_open" &&
    displayProsbaCardAction.label === "Odbierz w Moje"
      ? mojeClientHref
      : prosbaInTokuHref;

  const displayNumber = formatZkWatchDisplayNumber(watch.zk_number);
  // Bez podglądu checklisty (np. nic nie idzie do prośby): nazwa i liczba z pozycji towaru,
  // nie z line_summary — tamto liczy też koszty dostawy i pakowanie.
  const productOnlyLines = productLineViews(lineViews);
  const productPreview =
    linesPreview ??
    (productOnlyLines.length
      ? productOnlyLines.length === 1
        ? productOnlyLines[0]!.product
        : `${productOnlyLines[0]!.product} · +${productOnlyLines.length - 1} poz.`
      : null) ??
    (watch.line_summary?.trim()
      ? watch.line_summary.trim().length > 52
        ? `${watch.line_summary.trim().slice(0, 51)}…`
        : watch.line_summary.trim()
      : null);
  // „Nazwa · 1/2” z podglądu: nazwa i postęp idą do osobnych elementów wiersza.
  const productName = productPreview?.replace(/ · \d+\/\d+$/, "") ?? null;
  const lineProgress = linesShort?.match(/^(\d+)\/(\d+)$/) ?? null;
  const allLinesDone = Boolean(lineProgress && lineProgress[1] === lineProgress[2]);
  // Ta sama lista co okno pozycji, więc wiersz i okno pokazują ten sam termin.
  const openProsbaEntries = useMemo(
    () => buildZkWatchOpenProsbaPreviewEntries(watch, linkableOrders, orderHints),
    [watch, linkableOrders, orderHints]
  );
  // Jeden stan wiersza zamiast odznaki przy numerze + kilku odznak w „Pozycjach” (zk-watch-row-status.ts).
  // Szczegóły pozycji („2 w prośbie · 1 odebrane z regału”) są w podpowiedzi i w oknie pozycji.
  const rowStatus = deriveZkWatchRowStatus({
    archived,
    attention: primaryAttention,
    followUpDue: followUpDueBadge,
    uncoveredCount: subiektRealized ? 0 : uncoveredLineKeys.length,
    deliveries: openProsbaEntries.map((entry) => ({
      display: entry.deliveryDisplay,
      tone: entry.deliveryTone as ZkWatchRowDelivery["tone"],
      informacja: entry.requestKind === "informacja",
    })),
  });
  // Przycisk zamknięcia tylko tam, gdzie stan mówi „Do zamknięcia” — inaczej zamknięcie zostaje w menu ⋮.
  const closeFromRow = rowStatus?.kind === "close" && canEdit && Boolean(onRequestCloseWatch);
  const linesMenuLabel =
    linesShort ??
    String(scopedLineViews.filter((line) => line.key !== "summary").length || lineViews.length || 1);

  function openLinesModal(focusNote = false) {
    onLinesModalOpenChange?.(true, { focusNote });
  }

  const rowAriaLabel = [
    // To samo, co widać: klient, numer, jeden stan wiersza.
    `${watch.client_label}, ZK ${displayNumber}`,
    rowStatus?.label,
    "pokaż szczegóły ZK",
  ]
    .filter(Boolean)
    .join(" - ");

  function handleRowClick(event: MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest("[data-zk-row-action]")) return;
    if (isTextSelectionInside(event.currentTarget)) return;
    openLinesModal(false);
  }

  function handleRowKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    if ((event.target as HTMLElement).closest("[data-zk-row-action]")) return;
    event.preventDefault();
    openLinesModal(false);
  }

  function handleNoteClick(event: MouseEvent<HTMLElement>) {
    event.stopPropagation();
    openLinesModal(true);
  }

  async function restore() {
    if (readOnly || tourPreview || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const { watch: restored } = await actionRestoreZkWatch(watch.id);
      onRestored?.(restored);
    } catch (e) {
      setError({
        watchId: watch.id,
        message: userFacingErrorText(e, "Nie udało się przywrócić ZK."),
      });
    } finally {
      setRestoring(false);
    }
  }

  async function refreshFromSubiekt() {
    if (!canEdit || refreshing || !subiektReachable) return;
    setRefreshing(true);
    setError(null);
    try {
      const { watch: refreshed, refreshDiff } = await actionRefreshZkWatchFromSubiekt(watch.id);
      onRefreshed?.(refreshed, refreshDiff);
    } catch (e) {
      setError({
        watchId: watch.id,
        message: userFacingErrorText(e, "Nie udało się odświeżyć danych z Subiekta."),
      });
    } finally {
      setRefreshing(false);
    }
  }

  async function removeFromArchive() {
    if (readOnly || tourPreview || deleting || !archived) return;
    if (
      !(await askConfirm({
        title: "Usunąć ZK z archiwum?",
        message: "Usunięcie jest trwałe — tej operacji nie można cofnąć.",
        confirmLabel: "Usuń na stałe",
        danger: true,
      }))
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await actionDeleteArchivedZkWatch(watch.id);
      onDeleted?.();
    } catch (e) {
      setError({
        watchId: watch.id,
        message: userFacingErrorText(e, "Nie udało się usunąć wpisu."),
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article
      id={anchorId}
      className={anchorId ? "scroll-mt-3 scroll-mb-3" : undefined}
    >
      <div
        className={cn(
          // Bez kolorowego tła wiersza: stan niesie odznaka w kolumnie stanu (wcześniej tło + legenda „Kolory wierszy”).
          archived ? zkWatchArchivedRowShellClass : zkWatchDefaultRowShellClass,
          showCardOverlay && actionLoadingVirtualItemScopeClass
        )}
      >
      {closePreviewLoading ? (
        <ActionLoadingOverlay message="Sprawdzam pozycje…" variant="section" />
      ) : null}
      {autoProsbaPending ? (
        <ActionLoadingOverlay message="Tworzę prośbę…" variant="section" />
      ) : null}
      <div className="min-w-0 flex-1">
      {/* Trzy kolumny od sm: stan (stała szerokość — stany w jednej linii pionowej, oko przebiega je w dół),
          kto i co (klient jest tytułem: handlowiec myśli „zamówienie Gabinetu Przykładowego”, nie numerem ZK), jedna akcja.
          Na telefonie: stan i akcje w pierwszej linii, pod nimi klient, numer i towar (bez osobnej linii na sam „⋮”). */}
      <div
        className={cn(
          // Telefon: zawijana linia — stan, akcje (obok, a gdy szerokie, pod stanem), potem klient na całą szerokość.
          "flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)_auto] sm:items-start sm:gap-x-4",
          compact ? "px-3 py-3 sm:px-4" : "px-4 py-3.5"
        )}
        onClick={handleRowClick}
      >
        <div className="order-1 flex min-h-8 items-center sm:order-none sm:col-start-1 sm:row-start-1">
          {rowStatus ? (
            <ZkWatchRowStatusBadge status={rowStatus} />
          ) : archived && (watch.closed_at ?? watch.archived_at) ? (
            // W archiwum kolumna stanu mówi, kiedy sprawę zamknięto — zamiast pustego miejsca.
            <Badge className="gap-1 whitespace-nowrap py-1">
              <IconArchive size={13} strokeWidth={2.25} className="shrink-0" aria-hidden />
              Zamknięte {formatPlDate(watch.closed_at ?? watch.archived_at)}
            </Badge>
          ) : null}
        </div>

        <div
          className="order-3 min-w-0 basis-full sm:order-none sm:col-start-2 sm:row-start-1 sm:basis-auto sm:self-center"
          role="button"
          tabIndex={0}
          onKeyDown={handleRowKeyDown}
          aria-label={rowAriaLabel}
        >
          <p className={cn(panelTypography.rowTitle, "break-words")}>
            <SearchHighlightText text={watch.client_label} searchQuery={searchQuery} />
          </p>
          <p
            className={cn(panelTypography.rowMeta, "mt-0.5 flex min-w-0 items-baseline gap-x-1.5 text-slate-600")}
            title={cardMetaSummary ?? undefined}
          >
            <span className="shrink-0 font-mono tabular-nums">
              <SearchHighlightText text={displayNumber} searchQuery={searchQuery} />
            </span>
            {productName ? (
              <>
                <span aria-hidden className="text-slate-400">·</span>
                <span
                  className="min-w-0 truncate"
                  title={
                    hasTrackedScope && hiddenOutsideScope > 0
                      ? `${productName} - w podglądzie widać wybrane pozycje; +${hiddenOutsideScope} poz. spoza zakresu`
                      : productName
                  }
                >
                  <SearchHighlightText text={productName} searchQuery={searchQuery} />
                </span>
              </>
            ) : null}
            {lineProgress && !allLinesDone && lineProgress[1] !== "0" ? (
              <>
                <span aria-hidden className="text-slate-400">·</span>
                {/* To samo słowo co w oknie szczegółów („Odhaczone 1 z 2”). */}
                <span className="shrink-0 tabular-nums">odhaczone {lineProgress[1]} z {lineProgress[2]}</span>
              </>
            ) : null}
          </p>
          {notePreview ? (
            <p className={cn(panelTypography.rowMeta, "mt-1 flex min-w-0 items-center gap-1.5 text-slate-600")}>
              <IconNotepad size={13} className="shrink-0 text-slate-400" aria-hidden />
              {noteProsbaStatus !== "none" ? (
                <ZkCaseNoteProsbaChip
                  status={noteProsbaStatus}
                  pendingKind={noteProsbaPendingKind}
                  variant="row"
                  className="h-auto px-1.5 py-0 text-[0.6875rem] font-medium ring-0"
                />
              ) : null}
              <button
                type="button"
                data-zk-row-action=""
                onClick={handleNoteClick}
                className="min-w-0 flex-1 truncate text-left transition hover:text-indigo-900"
                title={noteProsbaCopy.description}
                aria-label={`Notatka: ${notePreview}`}
              >
                {notePreview}
              </button>
            </p>
          ) : null}
        </div>

        <div
          className={cn(
            "order-2 ml-auto cursor-auto empty:hidden sm:order-none sm:col-start-3 sm:row-start-1 sm:ml-0"
          )}
          data-zk-row-action=""
        >
          <div
            className={zkWatchRowActionBarClass}
            onMouseEnter={() => setProsbaStockArmed(true)}
            onFocusCapture={() => setProsbaStockArmed(true)}
            onMouseDown={() => setProsbaStockArmed(true)}
          >
            {/* Stan „Do zamknięcia” i przycisk mówią to samo: zamknięcie zamiast prośby o pozycje, które już są. */}
            {closeFromRow ? (
              <button
                type="button"
                className={zkWatchRowActionPrimaryClass}
                disabled={pending}
                onClick={() => onRequestCloseWatch?.(watch)}
              >
                <IconCircleCheck size={13} className="shrink-0" strokeWidth={2.25} aria-hidden />
                Zamknij ZK
              </button>
            ) : rowStatus?.kind === "regal" && !archived ? (
              // Stan „Czeka na odbiór” → akcja odbioru (ten sam cel co „Odbierz w Moje” w ZkWatchProsbaActions).
              <Link
                href={mojeClientHref}
                className={zkWatchRowActionPickupClass}
                title="Przejdź do odbioru w Moje zamówienia"
              >
                <IconPackageCheck size={13} className="shrink-0" strokeWidth={2.25} aria-hidden />
                Odbierz w Moje
              </Link>
            ) : (subiektRealized || rowStatus?.kind === "close") && !archived ? null : (
            <ZkWatchProsbaActions
              archived={archived}
              pending={pending}
              prosbaCardAction={displayProsbaCardAction}
              prosbaHref={prosbaHref}
              prosbaInTokuHref={prosbaViewHref}
              onProsbaClick={handleProsbaClick}
              informacjaHref={informacjaHref}
              onInformacjaClick={handleInformacjaClick}
              uncoveredCount={prosbaActionCount}
              buttonLabel={prosbaButtonLabel}
              teethDraftsIncomplete={teethDraftsIncomplete}
              teethCatalogUnavailable={teethRegistry?.catalogAvailable === false}
              canEditTeethDrafts={canEdit}
              onTeethDraftRequested={() => onTeethDraftRequested?.(watch.id)}
              ctaWatchId={watch.id}
            />
            )}

            {!archived ? (
              <ZkWatchFollowUpButton
                watch={watch}
                readOnly={readOnly || delegatePreview}
                tourPreview={tourPreview}
                archived={archived}
                disabled={pending}
                onSaved={(updated) =>
                  onRefreshed?.(updated, undefined, { skipRouterRefresh: true })
                }
              />
            ) : null}

            <ZkWatchOverflowMenu
              label={`Opcje - ${watch.zk_number}`}
              disabled={pending}
              archived={archived}
              readOnly={readOnly || tourPreview}
              hasLines={hasLines}
              linesLabel={linesMenuLabel}
              onOpenLines={() => openLinesModal(false)}
              onAddNote={!notePreview && canEditZkActions ? () => openLinesModal(true) : undefined}
              onEditProsbaScope={
                canEditZkActions && productLineCount > 0
                  ? () => onProsbaScopeRequested?.(watch.id)
                  : undefined
              }
              onRefresh={canEditZkActions ? () => void refreshFromSubiekt() : undefined}
              refreshDisabled={refreshing || !subiektReachable}
              mojeClientHref={mojeClientHref}
              onClose={canEdit && onRequestCloseWatch ? () => onRequestCloseWatch(watch) : undefined}
              closeDisabled={closePreviewLoading}
              onRestore={archived && !readOnly && !tourPreview ? () => void restore() : undefined}
              restoreDisabled={restoring}
              onDelete={
                archived && !readOnly && !tourPreview ? () => void removeFromArchive() : undefined
              }
              deleteDisabled={deleting}
            />
          </div>
        </div>
      </div>

      {displayError ? (
        <p className="border-t border-slate-100/90 px-3 py-1.5 text-xs text-red-700">
          {displayError}
        </p>
      ) : null}

      </div>
      </div>
    </article>
  );
}
