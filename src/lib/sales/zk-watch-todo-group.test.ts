import { describe, expect, it } from "vitest";
import type { ZkWatchOrderHints } from "@/lib/sales/zk-watch-order-link";
import type { SalesZkWatch } from "@/types/database";
import { groupZkWatchesForList, ZK_TODO_GROUP_KEY, ZK_WAITING_GROUP_KEY, zkWatchNeedsAction } from "./zk-watch-todo-group";

function watch(id: string, zkNumber: string, extra: Partial<SalesZkWatch> = {}): SalesZkWatch {
  return {
    id,
    zk_number: zkNumber,
    zk_issued_at: null,
    created_at: "2026-08-01T10:00:00.000Z",
    follow_up_at: null,
    line_summary: "Towar testowy",
    line_checks: null,
    lines: null,
    ...extra,
  } as unknown as SalesZkWatch;
}

function hints(extra: Partial<ZkWatchOrderHints> = {}): ZkWatchOrderHints {
  return {
    matchingOpenRequestCount: 0,
    matchingOpenRequestIds: [],
    matchedDeliveredLineKeys: [],
    allLinesMatchedByOrders: false,
    lineCoverageByKey: {},
    uncoveredLineKeys: [],
    openProsbaCoveredLineKeys: [],
    prosbaScopeConfigured: true,
    inStockLineKeys: [],
    regalWaitingLineKeys: [],
    informacjaReadyLineKeys: [],
    informacjaAcknowledgedLineKeys: [],
    scopeExcludedLineKeys: [],
    ...extra,
  };
}

describe("zkWatchNeedsAction", () => {
  it("pozycja bez prośby, towar na regale, dostępność i przypomnienie po terminie wymagają działania", () => {
    const w = watch("a", "100/M/08/2026");
    expect(zkWatchNeedsAction(w, hints({ uncoveredLineKeys: ["1"] }))).toBe(true);
    expect(zkWatchNeedsAction(w, hints({ regalWaitingLineKeys: ["1"] }))).toBe(true);
    expect(zkWatchNeedsAction(w, hints({ informacjaReadyLineKeys: ["1"] }))).toBe(true);
    expect(
      zkWatchNeedsAction(watch("b", "101/M/08/2026", { follow_up_at: "2026-01-01" }), hints(), Date.parse("2026-11-12"))
    ).toBe(true);
    // Zrealizowane w Subiekcie: wiersz mówi „Do zamknięcia”, więc ZK jest w „Do zrobienia”, choć nic nie odhaczono.
    expect(zkWatchNeedsAction(watch("c", "102/M/08/2026", { subiekt_snapshot: { dok_Status: 8 } } as never), hints())).toBe(true);
    expect(zkWatchNeedsAction(watch("d", "103/M/08/2026", { subiekt_snapshot: { dok_Status: 7 } } as never), hints())).toBe(false);
  });
});

describe("groupZkWatchesForList", () => {
  const waiting = watch("w", "200/M/08/2026");
  const todo = watch("t", "300/M/09/2026");
  const hintsById = new Map([
    ["w", hints({ openProsbaCoveredLineKeys: ["1"] })],
    ["t", hints({ uncoveredLineKeys: ["1"] })],
  ]);

  it("ZK wymagające działania idą do „Do zrobienia”, reszta do jednej grupy „Czeka na towar”", () => {
    const groups = groupZkWatchesForList([waiting, todo], hintsById);
    expect(groups.map((g) => g.key)).toEqual([ZK_TODO_GROUP_KEY, ZK_WAITING_GROUP_KEY]);
    expect(groups[0]?.watches.map((x) => x.id)).toEqual(["t"]);
    expect(groups[1]?.label).toBe("Czeka na towar");
    expect(groups[1]?.watches.map((x) => x.id)).toEqual(["w"]);
  });

  it("„Do zrobienia” według rodzaju pracy: regał przed prośbą przed przypomnieniem, a w obrębie rodzaju od najstarszego", () => {
    const ref = Date.parse("2026-11-30");
    const prosbaNew = watch("p2", "400/M/10/2026", { created_at: "2026-10-01T10:00:00.000Z" });
    const prosbaOld = watch("p1", "399/M/07/2026", { created_at: "2026-07-01T10:00:00.000Z" });
    const regal = watch("r", "401/M/11/2026", { created_at: "2026-11-01T10:00:00.000Z" });
    const reminder = watch("f", "402/M/06/2026", { created_at: "2026-06-01T10:00:00.000Z", follow_up_at: "2026-11-01" });
    const byId = new Map([
      ["p2", hints({ uncoveredLineKeys: ["1"] })],
      ["p1", hints({ uncoveredLineKeys: ["1"] })],
      ["r", hints({ regalWaitingLineKeys: ["1"] })],
      ["f", hints()],
    ]);
    const groups = groupZkWatchesForList([reminder, prosbaNew, regal, prosbaOld], byId, { referenceMs: ref });
    expect(groups[0]?.watches.map((x) => x.id)).toEqual(["r", "p1", "p2", "f"]);
    // Każdy ZK dokładnie raz.
    expect(groups.flatMap((g) => g.watches)).toHaveLength(4);
  });

  it("archiwum grupuje tylko po miesiącach", () => {
    const groups = groupZkWatchesForList([waiting, todo], hintsById, { archived: true });
    expect(groups.some((g) => g.key === ZK_TODO_GROUP_KEY)).toBe(false);
  });
});
