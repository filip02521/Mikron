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

  // Pokrycie 15 dni: nie pilna (< cykl 7 + dostawa 7 = 14), ale w punkcie zamówienia (14 + bufor 1,75).
  it("noc, 1 × 1 bez pilnych — bez propozycji, powód do panelu", async () => {
    const r = await maybeCreateAutoProposal(input("night", 15) as never);
    expect(r).toEqual({ kind: "nothing_to_order", reason: expect.stringMatching(/1 towar × 1 szt/) });
    expect(create).not.toHaveBeenCalled();
  });

  it("noc, 1 × 1 pilna — propozycja powstaje", async () => {
    expect(await maybeCreateAutoProposal(input("night", 2) as never)).toEqual({ kind: "created", id: "p1" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("„Przygotuj teraz” — 1 × 1 bez pilnych też powstaje (decyzja człowieka)", async () => {
    expect(await maybeCreateAutoProposal(input("manual", 15) as never)).toEqual({ kind: "created", id: "p1" });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("worker: punkt zamówienia", () => {
  beforeEach(() => create.mockClear());

  it("zapasu starczy do kolejnej dostawy — propozycja nie powstaje w żadnym trybie", async () => {
    for (const mode of ["night", "manual"] as const) {
      const r = await maybeCreateAutoProposal(input(mode, 100) as never);
      expect(r).toEqual({ kind: "nothing_to_order", reason: expect.stringMatching(/starczy do kolejnej dostawy/) });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("linia z zapasem odpada, reszta idzie; liczba pominiętych zapisana w propozycji", async () => {
    const base = input("night", 2);
    const second: ZdAutoProposalLine = { ...line, twId: 2, symbol: "S-2", nazwa: "Towar 2", zdUnits: 3, pieces: 3 };
    const r = await maybeCreateAutoProposal({
      ...base,
      lines: [line, second],
      hook: {
        ...base.hook,
        list: {
          ...base.hook.list,
          lines: [...base.hook.list.lines, { line: { tw_Id: 2, dostepne: 60, sprzedazDziennie: 1, otwarteZd: 0 }, zdUnits: 3, piecesArriving: 3 }],
        },
      },
    } as never);
    expect(r).toEqual({ kind: "created", id: "p1" });
    const write = (create.mock.calls[0] as unknown as [{ lines: ZdAutoProposalLine[]; policy: { reorderSkipped: number } }])[0];
    expect(write.lines.map((l) => l.twId)).toEqual([1]);
    expect(write.policy.reorderSkipped).toBe(1);
  });
});
