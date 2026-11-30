import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { brandLinkSubtleClass, salesChromeInsetClass, salesTypography } from "@/lib/ui/ontime-theme";

/**
 * Jedno podsumowanie nad listą: ile wymaga ruchu i ile czeka — tymi samymi słowami co nagłówki grup
 * („Do zrobienia”, „Czeka na towar”). Wcześniej stały tu statystyki (14 ZK · 32 pozycje · 1 na regale),
 * odznaki powtarzające stany wierszy i legenda kolorów wierszy: „14” powtarzało licznik zakładki, a żadna
 * z liczb nie mówiła, co zrobić.
 */
function ZkListStats({
  watchCount,
  filteredWatchCount,
  searchActive,
  todoCount,
}: {
  watchCount: number;
  filteredWatchCount: number;
  searchActive: boolean;
  todoCount: number;
}) {
  if (searchActive) {
    return (
      <p className={cn(salesTypography.chrome, "leading-relaxed")} aria-live="polite">
        Pokazano <span className={salesTypography.statValue}>{filteredWatchCount}</span>
        {" z "}
        <span className={salesTypography.statValue}>{watchCount}</span> ZK
      </p>
    );
  }
  const waiting = Math.max(0, watchCount - todoCount);
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="inline-flex items-baseline gap-1.5">
        <span className={cn(salesTypography.statValue, todoCount > 0 && "text-amber-800")}>{todoCount}</span>
        <span className={salesTypography.statLabel}>do zrobienia</span>
      </span>
      <span className="hidden h-3.5 w-px bg-slate-200 sm:block" aria-hidden />
      <span className="inline-flex items-baseline gap-1.5">
        <span className={salesTypography.statValue}>{waiting}</span>
        <span className={salesTypography.statLabel}>czeka na towar</span>
      </span>
    </p>
  );
}

export function ZkListMetaStrip({
  watchCount,
  filteredWatchCount,
  searchActive,
  todoCount,
  onOpenStatusGuide,
  trailing,
  bare = false,
  className,
}: {
  watchCount: number;
  filteredWatchCount: number;
  searchActive: boolean;
  /** ZK w grupie „Do zrobienia” (zkWatchNeedsAction) — reszta to „Czeka na towar”. */
  todoCount: number;
  onOpenStatusGuide?: () => void;
  trailing?: ReactNode;
  bare?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-x-4",
        !bare && cn(salesChromeInsetClass, "border-b border-slate-100 bg-slate-50/35 py-2.5"),
        className
      )}
    >
      <div className="min-w-0 flex-1">
        <ZkListStats
          watchCount={watchCount}
          filteredWatchCount={filteredWatchCount}
          searchActive={searchActive}
          todoCount={todoCount}
        />
      </div>
      {onOpenStatusGuide || trailing ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 sm:justify-end">
          {onOpenStatusGuide ? (
            <button
              type="button"
              onClick={onOpenStatusGuide}
              className={cn(brandLinkSubtleClass, "shrink-0 text-xs font-semibold whitespace-nowrap underline decoration-indigo-300 underline-offset-2")}
            >
              Co znaczą statusy?
            </button>
          ) : null}
          {trailing ? <div className="shrink-0">{trailing}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
