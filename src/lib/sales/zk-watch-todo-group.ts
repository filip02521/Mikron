import { isFollowUpDue } from "@/lib/sales/notepad-follow-up";
import { zkWatchStatusLabel } from "@/lib/sales/notepad-format";
import { allZkWatchLinesCheckboxChecked } from "@/lib/sales/zk-watch-line-ui-state";
import { buildZkWatchLineViews } from "@/lib/sales/zk-watch-lines";
import type { ZkWatchOrderHints } from "@/lib/sales/zk-watch-order-link";
import { filterZkWatchProductLineViewsForScope } from "@/lib/sales/zk-watch-prosba-scope";
import { groupZkWatchesByMonth, type ZkWatchMonthGroup } from "@/lib/sales/zk-watch-sort";
import type { SalesZkWatch } from "@/types/database";

export const ZK_TODO_GROUP_KEY = "todo";
export const ZK_TODO_GROUP_LABEL = "Do zrobienia";
export const ZK_WAITING_GROUP_KEY = "waiting";
export const ZK_WAITING_GROUP_LABEL = "Czeka na towar";

/**
 * ZK, przy którym handlowiec ma coś do zrobienia: pozycja bez prośby, towar do odbioru
 * z regału, potwierdzona dostępność, przypomnienie po terminie albo sprawa do zamknięcia.
 * Te same sygnały, z których karta ZK buduje odznaki i główny przycisk.
 */
export function zkWatchNeedsAction(
  watch: SalesZkWatch,
  hints: ZkWatchOrderHints | undefined,
  referenceMs?: number
): boolean {
  return zkWatchTodoRank(watch, hints, referenceMs) !== null;
}

/**
 * Ranga w „Do zrobienia” (mniejsza = wyżej), null = nic do zrobienia. Kolejność jak stan wiersza
 * (zk-watch-row-status.ts): najpierw to, co kończy sprawę, potem towar dla klienta, potem praca handlowca —
 * podobne zadania stoją obok siebie, więc robi się je jedno po drugim bez przełączania.
 */
export function zkWatchTodoRank(
  watch: SalesZkWatch,
  hints: ZkWatchOrderHints | undefined,
  referenceMs?: number
): number | null {
  // Zrealizowane w Subiekcie liczy się jak odhaczone: wiersz pokazuje wtedy „Do zamknięcia” (ZkWatchCard).
  const realized = zkWatchStatusLabel(watch) === "Zrealizowane";
  if ((realized || zkWatchAllLinesChecked(watch, hints)) && !(hints?.regalWaitingLineKeys?.length ?? 0)) return 0;
  if ((hints?.regalWaitingLineKeys?.length ?? 0) > 0) return 1;
  if ((hints?.informacjaReadyLineKeys?.length ?? 0) > 0) return 2;
  if ((hints?.uncoveredLineKeys?.length ?? 0) > 0) return 3;
  if (isFollowUpDue(watch.follow_up_at, referenceMs)) return 4;
  return null;
}

function zkWatchAllLinesChecked(watch: SalesZkWatch, hints: ZkWatchOrderHints | undefined): boolean {
  const lineViews = buildZkWatchLineViews(watch);
  const scoped = filterZkWatchProductLineViewsForScope(lineViews, watch, { showAllLines: false });
  return allZkWatchLinesCheckboxChecked({
    lineViews: scoped,
    newLineKeys: [],
    inStockLineKeys: hints?.inStockLineKeys ?? [],
    informacjaReadyLineKeys: hints?.informacjaReadyLineKeys ?? [],
    informacjaAcknowledgedLineKeys: hints?.informacjaAcknowledgedLineKeys ?? [],
    scopeExcludedLineKeys: hints?.scopeExcludedLineKeys ?? [],
    lineCoverageByKey: hints?.lineCoverageByKey,
  });
}

/** Lista ZK: najpierw „Do zrobienia” (według rodzaju pracy), pod nią „Czeka na towar”; archiwum po miesiącach. */
export function groupZkWatchesForList(
  watches: SalesZkWatch[],
  hintsByWatchId: Map<string, ZkWatchOrderHints> | undefined,
  options?: { archived?: boolean; referenceMs?: number }
): ZkWatchMonthGroup[] {
  if (options?.archived) return groupZkWatchesByMonth(watches, options.referenceMs);

  const todo: Array<{ watch: SalesZkWatch; rank: number }> = [];
  const rest: SalesZkWatch[] = [];
  for (const watch of watches) {
    const rank = zkWatchTodoRank(watch, hintsByWatchId?.get(watch.id), options?.referenceMs);
    if (rank === null) rest.push(watch);
    else todo.push({ watch, rank });
  }

  // W obu grupach kolejność miesięcy jak dotąd (najstarsze najdłużej czekają); w „Do zrobienia” najpierw ranga.
  // Czekające to jedna grupa bez podziału na miesiące: miesiąc wystawienia nie mówi, co zrobić,
  // a termin dostawy stoi w kolumnie stanu wiersza.
  const byMonth = (list: SalesZkWatch[]) => groupZkWatchesByMonth(list, options?.referenceMs).flatMap((group) => group.watches);
  const monthOrder = new Map(byMonth(todo.map((t) => t.watch)).map((w, i) => [w.id, i]));
  const todoSorted = [...todo]
    .sort((a, b) => a.rank - b.rank || (monthOrder.get(a.watch.id) ?? 0) - (monthOrder.get(b.watch.id) ?? 0))
    .map((t) => t.watch);
  const waiting = byMonth(rest);
  return [
    ...(todoSorted.length ? [{ key: ZK_TODO_GROUP_KEY, label: ZK_TODO_GROUP_LABEL, watches: todoSorted }] : []),
    ...(waiting.length ? [{ key: ZK_WAITING_GROUP_KEY, label: ZK_WAITING_GROUP_LABEL, watches: waiting }] : []),
  ];
}
