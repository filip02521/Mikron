/**
 * Backtest = nocny przebieg także w tym, CO dzieje się z propozycją i KIEDY automat próbuje:
 * 1) bramka (`zdBacktestGate`) daje ten sam wynik co łańcuch workera: mini-ZD (`zdProposalHoldReason`) → minimum
 *    i próg (`decideZdProposalMinimum`) — na tych samych liniach;
 * 2) dni prób w symulacji = dni, w które worker by próbował (`isZdAutomatWorkday` + `isZdAutoProposalDue`
 *    od ostatniej zapisanej propozycji — utworzonej albo odłożonej; pusta i wstrzymana nie zapisują wiersza).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/pool", () => ({ query: vi.fn() }));

import { isZdAutoProposalDue, type ZdAutoProposalLine } from "@/lib/data/zd-auto-proposals";
import { addDaysKey, simulateZdBacktest, zdBacktestGate, type ZdBacktestInput, type ZdBacktestLeadSample } from "@/lib/orders/zd-backtest";
import { isZdAutomatWorkday } from "@/lib/orders/zd-automat-daily";
import type { ZdOrderListLine } from "@/lib/orders/zd-order-list";
import type { ZdProposalHookContext } from "@/lib/orders/zd-proposal-hook-context";
import { decideZdProposalMinimum, zdProposalHoldReason } from "@/lib/orders/zd-proposal-minimum";

// Dane wymyślone (repo publiczne).
type L = { tw: number; pieces: number; dostepne: number; v: number; price: number; cel?: number };
type Case = { name: string; lines: L[]; min?: number | null; free?: number | null; cycle?: number; lead?: number };

const CYCLE = 7;
const LEAD = 7;

/** Worker: pusta → nic; mini-ZD bez pilnych → wstrzymana; minimum/próg odkłada → odłożona; inaczej idzie. */
async function worker(c: Case): Promise<string> {
  const cycle = c.cycle ?? CYCLE;
  const lines: ZdAutoProposalLine[] = c.lines
    .filter((l) => l.pieces > 0)
    .map((l) => ({ twId: l.tw, symbol: `S-${l.tw}`, nazwa: `T${l.tw}`, zdUnits: l.pieces, pieces: l.pieces, unitLabel: "szt", priceNet: null, prosbaPieces: 0, floor: false }));
  if (!lines.length) return "nothing";
  const rows = c.lines.map(
    (l) =>
      ({
        line: { tw_Id: l.tw, tw_Symbol: `S-${l.tw}`, dostepne: l.dostepne, sprzedazDziennie: l.v, otwarteZd: 0, celZapasu: l.cel ?? 0, celZapasuTracked: l.cel ?? 0 },
        zdUnits: l.pieces,
        piecesArriving: l.pieces,
      }) as unknown as ZdOrderListLine
  );
  const ctx = {
    supplierId: "00000000-0000-4000-8000-000000000001",
    lines,
    list: { lines: rows, explodeBomIncomplete: false, orderExcludedTwIds: new Set(), extraOnlyTwIds: new Set(), serviceOrderIds: [] },
    engine: { packagingLookup: new Map() },
    horizon: { leadDays: c.lead ?? LEAD },
    prices: new Map(),
    dniZapasuUsed: 25,
    dataDo: "2026-10-22",
  } as unknown as ZdProposalHookContext;
  if (zdProposalHoldReason(ctx, cycle)) return "held";
  const r = await decideZdProposalMinimum(ctx, {
    terms: { minOrderValue: c.min ?? null, minOrderCurrency: "PLN", freeShippingThreshold: c.free ?? null },
    cycleDays: cycle,
    readCatalogPrices: async (ids) => new Map(ids.map((id) => [id, c.lines.find((l) => l.tw === id)!.price])),
    readAbc: async () => new Map(),
  });
  return r.outcome.kind === "deferred" ? "deferred" : "order";
}

function backtest(c: Case): string {
  const cand = c.lines.map((l) => ({
    qty: l.pieces,
    rate: l.v,
    celTracked: l.cel ?? 0,
    position: l.dostepne,
    s: { p: { id: l.tw, cost: l.price, active: true, pack: null } },
  }));
  return zdBacktestGate(cand, {
    terms: { minOrderValue: c.min ?? null, freeShippingThreshold: c.free ?? null },
    cycleDays: c.cycle ?? CYCLE,
    leadDays: c.lead ?? LEAD,
    hasAbc: false,
    holdMini: true,
  }).kind;
}

const calm = (tw: number, pieces: number, price = 50): L => ({ tw, pieces, dostepne: 100, v: 1, price });
const short = (tw: number, pieces: number, price = 50): L => ({ tw, pieces, dostepne: 2, v: 1, price });

const cases: Case[] = [
  { name: "nic do zamówienia", lines: [calm(1, 0)] },
  { name: "1 × 1 bez pilnych, dostawca bez minimum", lines: [calm(1, 1)] },
  { name: "1 × 1 pilna", lines: [short(1, 1)] },
  { name: "1 towar × 3 szt.", lines: [calm(1, 3)] },
  { name: "2 towary × 1 szt.", lines: [calm(1, 1), calm(2, 1)] },
  { name: "pilność: dostawa 2 dni — pokrycie 10 dni nie jest pilne", lines: [{ tw: 1, pieces: 1, dostepne: 10, v: 1, price: 50 }], lead: 2 },
  { name: "pilność: dostawa 7 dni — pokrycie 10 dni jest pilne", lines: [{ tw: 1, pieces: 1, dostepne: 10, v: 1, price: 50 }], lead: 7 },
  { name: "towar bez sprzedaży, bez stanu (minimum stanów) — 1 × 1 pilna", lines: [{ tw: 1, pieces: 1, dostepne: 0, v: 0, price: 50 }] },
  { name: "towar bez sprzedaży ze stanem — 1 × 1 czeka", lines: [{ tw: 1, pieces: 1, dostepne: 2, v: 0, price: 50 }] },
  { name: "towar bez sprzedaży, bez stanu, poniżej minimum — idzie", lines: [{ tw: 1, pieces: 2, dostepne: 0, v: 0, price: 50 }], min: 500 },
  { name: "poniżej minimum bez pilnych", lines: [calm(1, 2), calm(2, 2)], min: 500 },
  { name: "poniżej minimum z pilną", lines: [short(1, 2), calm(2, 2)], min: 500 },
  { name: "1 × 1 poniżej minimum bez pilnych — wstrzymana, nie odłożona", lines: [calm(1, 1)], min: 500 },
  { name: "1 × 1 pilna poniżej minimum — idzie", lines: [short(1, 1)], min: 500 },
  { name: "powyżej minimum", lines: [calm(1, 6), calm(2, 6)], min: 500 },
  { name: "daleko poniżej darmowej dostawy bez pilnych", lines: [calm(1, 2), calm(2, 2)], free: 1000 },
];

describe("bramka propozycji: backtest = nocny przebieg", () => {
  for (const c of cases) {
    it(c.name, async () => {
      expect(backtest(c)).toBe(await worker(c));
    });
  }
  it("scenariusze dają wszystkie cztery wyniki (test nie jest pusty)", async () => {
    const kinds = new Set(await Promise.all(cases.map(worker)));
    expect([...kinds].sort()).toEqual(["deferred", "held", "nothing", "order"]);
  });
});

// --- Harmonogram prób ---
const START = "2026-04-27"; // poniedziałek; w okresie 1 i 3 maja, Boże Ciało
const lead = (placement: string, full: number): ZdBacktestLeadSample => ({
  placement_date: placement,
  delivery_date: addDaysKey(placement, Math.ceil(full * 1.4)),
  business_days_full: full,
  business_days_first: full,
  order_type: "Glowne",
  source: "subiekt",
});

/** Wolno rotujący towar: 1 szt. co 5 dni — automat chce go dokupować po sztuce. */
function slowInput(): ZdBacktestInput {
  const demand: Array<[string, number]> = [];
  for (let i = -400; i < 120; i += 5) demand.push([addDaysKey(START, i), 1]);
  const snapshots = Array.from({ length: 18 }, (_, w) => ({ day: addDaysKey(START, -1 + w * 7), qty: new Map([[1, w === 0 ? 6 : 3]]) }));
  return {
    simStart: START,
    days: 120,
    windowDays: 30,
    products: [{ id: 1, cost: 20, margin: 10, active: true, pack: null }],
    demand: new Map([[1, demand]]),
    snapshots,
    lead: Array.from({ length: 10 }, (_, i) => lead(addDaysKey(START, -300 + i * 25), 3)),
    imputeLostDemand: false,
  };
}

describe("harmonogram prób automatu: backtest = nocny przebieg", () => {
  for (const cycleDays of [1, 3, 7]) {
    it(`cykl ${cycleDays} d: próby w te dni, w które worker by próbował`, () => {
      const m = simulateZdBacktest(slowInput(), { kind: "automat", targetDays: 25, cycleDays, arrival: "first" }, { log: true });
      const attempts = m.attempts!;
      let lastRow: string | null = null;
      const expected: number[] = [];
      const byT = new Map(attempts.map((a) => [a.t, a]));
      for (let t = 0; t < 120; t++) {
        const key = addDaysKey(START, t);
        if (!(isZdAutomatWorkday(key) && isZdAutoProposalDue({ cycleDays, lastCreatedDateKey: lastRow, todayKey: key }))) continue;
        expected.push(t);
        const a = byT.get(t);
        if (a && (a.kind === "order" || a.kind === "deferred")) lastRow = key;
      }
      expect(attempts.map((a) => a.t)).toEqual(expected);
    });
  }

  it("mini-ZD: bez reguły automat wysyła 1 × 1; z regułą je wstrzymuje, a pilne 1 × 1 nadal idą", () => {
    const policy = { kind: "automat" as const, targetDays: 25, cycleDays: 1, arrival: "first" as const };
    // Bez punktu zamówienia — test samej reguły mini-ZD (próg sam usuwa drobne ZD, patrz test niżej).
    const off = simulateZdBacktest(slowInput(), policy, { holdMini: false, reorderPoint: false });
    const on = simulateZdBacktest(slowInput(), policy, { log: true, reorderPoint: false });
    expect(off.sizes!.singleOne).toBeGreaterThan(3);
    expect(off.sizes!.held).toBe(0);
    expect(on.sizes!.held).toBeGreaterThan(0);
    expect(on.sizes!.orders).toBeLessThan(off.sizes!.orders);
    // co poszło jako 1 × 1, poszło, bo było pilne
    expect(on.attempts!.filter((a) => a.kind === "order" && a.lines === 1 && a.pieces <= 1).every((a) => a.urgent)).toBe(true);
    // po wstrzymaniu automat próbuje następnego dnia roboczego
    const held = on.attempts!.findIndex((a) => a.kind === "held");
    const next = on.attempts![held + 1]!;
    let k = addDaysKey(START, on.attempts![held]!.t + 1);
    while (!isZdAutomatWorkday(k)) k = addDaysKey(k, 1);
    expect(addDaysKey(START, next.t)).toBe(k);
  });

  it("punkt zamówienia: drobne ZD „do celu” znikają, braków nie przybywa", () => {
    const policy = { kind: "automat" as const, targetDays: 25, cycleDays: 1, arrival: "first" as const };
    const off = simulateZdBacktest(slowInput(), policy, { holdMini: false, reorderPoint: false });
    const on = simulateZdBacktest(slowInput(), policy, { holdMini: false });
    expect(off.sizes!.singleOne).toBeGreaterThan(3);
    expect(on.sizes!.singleOne).toBe(0);
    expect(on.orders).toBeLessThan(off.orders);
    expect(on.zeroShare!).toBeLessThanOrEqual(off.zeroShare!);
  });
});
