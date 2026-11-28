/** Podpięcie reguły mini-ZD w workerze: nocna 1 × 1 bez pilnych nie zapisuje propozycji, „Przygotuj teraz” zapisuje. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn(async () => ({ id: "p1" }));
vi.mock("@/lib/db/pool", () => ({ query: vi.fn(), getPool: vi.fn() }));
vi.mock("@/lib/data/zd-supplier-order-policy", () => ({
  fetchZdSupplierOrderPolicy: vi.fn(async () => ({ strategy: "max30_90", autoProposals: true, cycleDays: 7, targetDays: 25, autoLevel: 1 })),
  recordZdAutomatAttempt: vi.fn(),
  rollbackZdAutomatLevel: vi.fn(),
}));
vi.mock("@/lib/data/zd-auto-proposals", async (orig) => ({
  ...(await orig<typeof import("@/lib/data/zd-auto-proposals")>()),
  fetchZdAutoProposalCycleAnchorKey: vi.fn(async () => null),
  createZdAutoProposal: (...a: unknown[]) => create(...(a as [])),
  refreshZdAutoProposal: vi.fn(async () => null),
}));
vi.mock("@/lib/orders/zd-proposal-minimum", async (orig) => ({
  ...(await orig<typeof import("@/lib/orders/zd-proposal-minimum")>()),
  applyZdProposalMinimum: vi.fn(async (ctx: { lines: unknown[] }) => ({ lines: ctx.lines, outcome: { kind: "ok" }, notes: [] })),
}));
vi.mock("@/lib/orders/zd-proposal-guards", () => ({
  applyZdProposalGuards: vi.fn(async (ctx: { lines: unknown[] }) => ({ lines: ctx.lines, proposalFlags: [] })),
}));

import type { ZdAutoProposalLine } from "@/lib/data/zd-auto-proposals";
import { maybeCreateAutoProposal } from "@/lib/stock-watch/worker";

// Dane wymyślone (repo publiczne). Środa — dzień roboczy.
const line: ZdAutoProposalLine = { twId: 1, symbol: "S-1", nazwa: "Towar 1", zdUnits: 1, pieces: 1, unitLabel: "szt", priceNet: 10, prosbaPieces: 0, floor: false };
const input = (mode: "night" | "manual", dostepne: number) => ({
  supplierId: "00000000-0000-4000-8000-000000000001",
  mode,
  refreshId: null,
  todayKey: "2026-11-25",
  dataOd: "2026-10-26",
  dataDo: "2026-11-24",
  dniZapasuUsed: 25,
  lines: [line],
  serviceOrderIds: [],
  hook: {
    list: {
      lines: [{ line: { tw_Id: 1, dostepne, sprzedazDziennie: 1, otwarteZd: 0 }, zdUnits: 1, piecesArriving: 1 }],
      explodeBomIncomplete: false,
      orderExcludedTwIds: new Set<number>(),
      extraOnlyTwIds: new Set<number>(),
      serviceOrderIds: [],
    },
    engine: { packagingLookup: new Map() },
    horizon: { leadDays: 7 },
    prices: new Map(),
  },
});

describe("worker: mini-ZD", () => {
  beforeEach(() => create.mockClear());

  it("noc, 1 × 1 bez pilnych — bez propozycji, powód do panelu", async () => {
    const r = await maybeCreateAutoProposal(input("night", 100) as never);
    expect(r).toEqual({ kind: "nothing_to_order", reason: expect.stringMatching(/1 towar × 1 szt/) });
    expect(create).not.toHaveBeenCalled();
  });

  it("noc, 1 × 1 pilna — propozycja powstaje", async () => {
    expect(await maybeCreateAutoProposal(input("night", 2) as never)).toEqual({ kind: "created", id: "p1" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("„Przygotuj teraz” — 1 × 1 bez pilnych też powstaje (decyzja człowieka)", async () => {
    expect(await maybeCreateAutoProposal(input("manual", 100) as never)).toEqual({ kind: "created", id: "p1" });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
