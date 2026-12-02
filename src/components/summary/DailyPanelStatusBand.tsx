"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { DailyInboxSummary } from "@/lib/orders/procurement-daily-ui";
import { useSupplierHubContext } from "@/components/layout/AppRoleContext";
import { supplierVacationsHref } from "@/lib/supplier-hub";
import { withAutomatDayProgress, type DailyDayProgress } from "@/lib/orders/daily-day-progress";
import type { DailyPanelView } from "@/lib/orders/daily-panel-view";
import { DailyDayProgressBar } from "@/components/summary/DailyDayProgressBar";
import { DailyPanelShortcutsPopover } from "@/components/summary/DailyPanelShortcutsPopover";
import { DailyPanelVacationNotice } from "@/components/summary/DailyPanelVacationNotice";
import { cn } from "@/lib/cn";
import { polishPluralWord } from "@/lib/email/polish-plural";
import { panelChromeInsetClass, panelTextLinkClass, panelTypography } from "@/lib/ui/ontime-theme";
import { IconClipboardPen } from "@/components/icons/StrokeIcons";

/** Linki do pracy spoza kolejki dnia — inne widoki, nie sekcje tej strony (te mają własne nagłówki niżej). */
function SupplementaryLinks({ summary, onOpenOnDemand }: { summary: DailyInboxSummary; onOpenOnDemand?: () => void }) {
  const items: ReactNode[] = [];
  if (summary.onDemandCount > 0 && onOpenOnDemand) {
    items.push(
      <button key="demand" type="button" className={cn(panelTextLinkClass, "text-xs")} onClick={onOpenOnDemand}>
        {/* „Wszyscy” — filtr listy niżej też nazywa się „Na żądanie”, ale liczy tylko dzisiejsze wiersze. */}
        Wszyscy na żądanie {summary.onDemandCount}
      </button>
    );
  }
  if (summary.hiddenScheduleCount > 0) {
    items.push(
      <Link key="hidden" href="/podsumowanie?view=wyjatki#poza-harmonogramem" className={cn(panelTextLinkClass, "text-xs")}>
        Poza harmonogramem {summary.hiddenScheduleCount}
      </Link>
    );
  }
  if (!items.length) return null;
  return (
    // Bez kropek między linkami — po zawinięciu na telefonie kropka zostawała na początku linii.
    <p className={cn("flex flex-wrap items-center gap-x-3 gap-y-0.5", panelTypography.caption)}>
      <span className="text-slate-600">Poza kolejką:</span>
      {items}
    </p>
  );
}

/**
 * Status Panel zakładki Dziś (DESIGN.md → Status Panel): zdanie stanu z liczbą i postęp dnia.
 * Rozbicie na grupy niosą nagłówki sekcji niżej — strona idzie w kolejności pracy, bez drugiego spisu.
 */
export function DailyPanelStatusBand({
  view,
  summary,
  dayProgress,
  dayProgressReady = true,
  queueTotal,
  verificationCount = 0,
  showVerification = true,
  urgentVacationCount = 0,
  automat = null,
  onOpenOnDemand,
}: {
  view: DailyPanelView;
  summary: DailyInboxSummary;
  dayProgress: DailyDayProgress;
  /** Pozycje kolejki dnia: dostawcy z grup do zrobienia, grupy próśb i braków, rezygnacje. */
  queueTotal: number;
  /** Zamówienia automatu ZD na dziś: ile jest i ile domkniętych (wysłane albo odrzucone). */
  automat?: { done: number; total: number } | null;
  dayProgressReady?: boolean;
  verificationCount?: number;
  showVerification?: boolean;
  urgentVacationCount?: number;
  onOpenOnDemand?: () => void;
}) {
  const hubContext = useSupplierHubContext();
  if (view !== "dzis") return null;

  const progress = withAutomatDayProgress(dayProgress, automat);
  const headline =
    queueTotal > 0 ? (
      <>
        <span className="tabular-nums">{queueTotal}</span> {polishPluralWord(queueTotal, "sprawa", "sprawy", "spraw")} do
        zrobienia dziś
      </>
    ) : progress.combined.hasWork ? (
      "Kolejka na dziś zrobiona"
    ) : (
      "Nic w kolejce na dziś"
    );

  return (
    <div className={cn("space-y-2.5 py-3.5 sm:py-4", panelChromeInsetClass)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="text-base font-semibold text-slate-900">{headline}</p>
        <div className="flex shrink-0 items-center gap-2">
          {showVerification && verificationCount > 0 ? (
            <Link
              href="/weryfikacja"
              className="inline-flex min-h-9 items-center gap-1 rounded-md bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-200/90 sm:min-h-0 sm:py-0.5"
            >
              <IconClipboardPen size={12} strokeWidth={2.25} aria-hidden />
              <span className="tabular-nums">{verificationCount}</span>
              do weryfikacji
            </Link>
          ) : null}
          <DailyPanelShortcutsPopover view={view} />
        </div>
      </div>
      <DailyDayProgressBar progress={progress} variant="compact" ready={dayProgressReady} />
      <SupplementaryLinks summary={summary} onOpenOnDemand={onOpenOnDemand} />
      {urgentVacationCount > 0 ? (
        <DailyPanelVacationNotice
          count={urgentVacationCount}
          vacationsHref={supplierVacationsHref(hubContext)}
          density="compact"
        />
      ) : null}
    </div>
  );
}
