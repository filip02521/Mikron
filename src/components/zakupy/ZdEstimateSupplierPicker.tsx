"use client";

import { useId, useMemo, useRef, useState } from "react";
import { IconSearch } from "@/components/icons/StrokeIcons";
import { cn } from "@/lib/cn";
import {
  stockSignalHasWork,
  stockSignalUrgentLabel,
  supplierStockSignalRank,
} from "@/components/summary/SupplierStockSignal";
import { buildZdEstimateLaunchHref } from "@/lib/orders/zd-estimate-supplier-scope";
import {
  stockWatchPrepareZdUsesHorizon,
  stockWatchSignalStale,
  type StockWatchSupplierSignal,
} from "@/lib/stock-watch/signal";
import { matchesSearchWords } from "@/lib/search/keywords";

type Option = { id: string; name: string; stockLabel: string };

function signalLabel(s: StockWatchSupplierSignal | undefined): { text: string; urgent: boolean } | null {
  if (!s) return null;
  if (!stockSignalHasWork(s)) {
    return {
      text: stockWatchSignalStale(s.computedAt) ? "analiza nieaktualna" : "nic do zamówienia",
      urgent: false,
    };
  }
  const parts = [
    s.criticalCount > 0 ? stockSignalUrgentLabel(s.criticalCount) : null,
    s.beforeDeliveryCount > 0 ? `${s.beforeDeliveryCount} przed dostawą` : null,
    s.lineCount > 0 ? `Do ZD ${s.lineCount} poz.` : null,
  ].filter(Boolean);
  return { text: parts.join(" · "), urgent: s.criticalCount > 0 || s.beforeDeliveryCount > 0 };
}

const fold = (s: string) =>
  s
    .toLocaleLowerCase("pl")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");

/**
 * Start od dostawcy (zamiast grupy / cechy): wybór uruchamia tę samą ścieżkę co
 * „Przygotuj ZD” w panelu — zakresy, dni zapasu i okno ustawiają się same,
 * a przy otwartej liście Kreator pyta przed jej zastąpieniem.
 * Bez wpisanej frazy: najpilniejsi wg nocnej analizy Braki.
 */
export function ZdEstimateSupplierPicker({
  suppliers,
  signals,
  disabled = false,
  salesWindow = null,
}: {
  /** Tylko dostawcy z przypisanym zakresem (bez niego nie ma czego liczyć). */
  suppliers: readonly Option[];
  signals: Record<string, StockWatchSupplierSignal>;
  disabled?: boolean;
  /** Okno sprzedaży do zachowania po zmianie dostawcy (null = okno z karty). */
  salesWindow?: { dataOd: string; dataDo: string; manual: boolean } | null;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const blurTimer = useRef<number | null>(null);

  const options = useMemo(() => {
    const q = fold(query.trim());
    const list = q ? suppliers.filter((s) => matchesSearchWords(s.name, q)) : [...suppliers];
    list.sort(
      (a, b) =>
        supplierStockSignalRank(signals[b.id]) - supplierStockSignalRank(signals[a.id]) ||
        (signals[b.id]?.criticalCount ?? 0) - (signals[a.id]?.criticalCount ?? 0) ||
        (signals[b.id]?.lineCount ?? 0) - (signals[a.id]?.lineCount ?? 0) ||
        a.name.localeCompare(b.name, "pl")
    );
    return list.slice(0, 8);
  }, [query, suppliers, signals]);

  const choose = (o: Option | undefined) => {
    if (!o) return;
    setOpen(false);
    // Pełne przejście: Kreator startuje od nowa dla dostawcy (jak „Przygotuj ZD” z panelu).
    const sig = signals[o.id];
    window.location.assign(
      buildZdEstimateLaunchHref(o.id, {
        leadTimeHorizon: Boolean(sig && stockWatchPrepareZdUsesHorizon(sig)),
        salesWindow,
      })
    );
  };

  return (
    <div className="relative min-w-0">
      <div className="relative">
        <IconSearch
          size={15}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
          aria-hidden
        />
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          aria-label="Dostawca - zacznij od dostawcy"
          placeholder="Wpisz dostawcę, np. Everall7…"
          disabled={disabled}
          value={query}
          className="h-9 w-full cursor-text rounded-md border border-slate-200/90 bg-card pl-8 pr-3 text-sm leading-none text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/10 disabled:cursor-not-allowed disabled:opacity-50"
          onFocus={() => {
            if (blurTimer.current) window.clearTimeout(blurTimer.current);
            setOpen(true);
          }}
          onBlur={() => {
            blurTimer.current = window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(i + 1, Math.max(0, options.length - 1)));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(options[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>
      {open && !disabled ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-md border border-slate-200 bg-card py-1 shadow-[var(--shadow-elevated)]"
        >
          {!query.trim() && options.length > 0 ? (
            <li className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-slate-500" aria-hidden>
              Najpilniejsi wg nocnej analizy
            </li>
          ) : null}
          {options.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">
              Brak dostawcy z przypisanym zakresem o tej nazwie - przypisz w „Dostawcy → Zakresy”.
            </li>
          ) : (
            options.map((o, i) => {
              const sig = signalLabel(signals[o.id]);
              return (
                <li
                  key={o.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm",
                    i === active ? "bg-indigo-50" : "hover:bg-slate-50"
                  )}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(o);
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">{o.name}</span>
                    <span className="block text-xs text-slate-500">{o.stockLabel}</span>
                  </span>
                  {sig ? (
                    <span
                      className={cn(
                        "shrink-0 text-xs tabular-nums",
                        sig.urgent ? "font-semibold text-red-700" : "text-slate-600"
                      )}
                    >
                      {sig.text}
                    </span>
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
