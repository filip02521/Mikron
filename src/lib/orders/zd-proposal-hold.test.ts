import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/pool", () => ({ query: vi.fn() }));

import type { ZdAutoProposalLine } from "@/lib/data/zd-auto-proposals";
import type { ZdOrderListLine } from "@/lib/orders/zd-order-list";
import type { ZdProposalHookContext } from "@/lib/orders/zd-proposal-hook-context";
import { zdProposalIsMini, zdProposalMiniHoldReason } from "@/lib/orders/zd-proposal-hold";
import { zdProposalHoldReason } from "@/lib/orders/zd-proposal-minimum";

// Dane wymyślone (repo publiczne).
const row = (tw: number, dostepne: number, v: number, otwarteZd = 0): ZdOrderListLine =>
  ({
    line: { tw_Id: tw, tw_Symbol: `S-${tw}`, tw_Nazwa: `Towar ${tw}`, dostepne, sprzedazDziennie: v, otwarteZd, celZapasu: 0 },
    zdUnits: 0,
    piecesArriving: 0,
  }) as unknown as ZdOrderListLine;

const pl = (tw: number, pieces: number, over: Partial<ZdAutoProposalLine> = {}): ZdAutoProposalLine => ({
  twId: tw,
  symbol: `S-${tw}`,
  nazwa: `Towar ${tw}`,
  zdUnits: pieces,
  pieces,
  unitLabel: "szt",
  priceNet: null,
  prosbaPieces: 0,
  floor: false,
  ...over,
});

const ctx = (lines: ZdAutoProposalLine[], rows: ZdOrderListLine[], leadDays = 7): ZdProposalHookContext =>
  ({
    supplierId: "00000000-0000-4000-8000-000000000001",
    lines,
    list: { lines: rows, explodeBomIncomplete: false, orderExcludedTwIds: new Set(), extraOnlyTwIds: new Set(), serviceOrderIds: [] },
    engine: { packagingLookup: new Map() },
    horizon: { leadDays },
    prices: new Map(),
    dniZapasuUsed: 25,
    dataDo: "2026-10-22",
  }) as unknown as ZdProposalHookContext;

// Pokrycie 100 dni — nic się nie kończy przed kolejną dostawą (cykl 7 + dostawa 7).
const calm = row(1, 100, 1);
// Pokrycie 2 dni — skończy się przed kolejną dostawą.
const short = row(1, 2, 1);

describe("mini-ZD w nocnym przebiegu (zdProposalHoldReason)", () => {
  it("pusta propozycja nie powstaje", () => {
    expect(zdProposalHoldReason(ctx([], [calm]), 7)).toBe("nic do zamówienia");
  });

  it("1 towar × 1 szt. bez pilnych — wstrzymana do kolejnej nocy", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [calm]), 7)).toMatch(/1 towar × 1 szt/);
  });

  it("pilna 1 × 1 (stan skończy się przed kolejną dostawą) idzie", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [short]), 7)).toBeNull();
  });

  it("pilność liczy cykl + czas dostawy: pokrycie 10 dni pilne przy cyklu 7 i dostawie 7, nie przy dostawie 2", () => {
    const ten = row(1, 10, 1);
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [ten], 7), 7)).toBeNull();
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [ten], 2), 7)).not.toBeNull();
  });

  it("towar bez sprzedaży (minimum stanów): bez stanu i bez ZD w drodze — pilny; ze stanem — czeka", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [row(1, 0, 0)]), 7)).toBeNull();
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [row(1, 0, 0, 1)]), 7)).not.toBeNull();
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [row(1, 2, 0)]), 7)).not.toBeNull();
  });

  it("1 × 1 pod prośbę handlowca idzie (towar pod klienta)", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 1, { prosbaPieces: 1 })], [calm]), 7)).toBeNull();
  });

  it("w drodze liczy się do pokrycia: mały stan, ale otwarte ZD — nadal nie pilna", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [row(1, 1, 1, 40)]), 7)).not.toBeNull();
  });

  it("więcej niż 1 szt. albo więcej niż jeden towar — propozycja idzie", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 2)], [calm]), 7)).toBeNull();
    expect(zdProposalHoldReason(ctx([pl(1, 1), pl(2, 1)], [calm, row(2, 100, 1)]), 7)).toBeNull();
  });

  it("1 paczka po 10 szt. to nie mini-ZD (liczą się sztuki, które przyjadą)", () => {
    expect(zdProposalHoldReason(ctx([pl(1, 10, { zdUnits: 1, unitLabel: "op." })], [calm]), 7)).toBeNull();
  });

  it("brak cyklu w polityce = 7 dni", () => {
    const ten = row(1, 10, 1);
    expect(zdProposalHoldReason(ctx([pl(1, 1)], [ten], 7), null)).toBeNull();
  });
});

describe("zdProposalIsMini / zdProposalMiniHoldReason", () => {
  it("linie z zerem się nie liczą", () => {
    expect(zdProposalIsMini([0, 1])).toBe(true);
    expect(zdProposalIsMini([0, 0])).toBe(true);
    expect(zdProposalIsMini([1, 1])).toBe(false);
    expect(zdProposalMiniHoldReason([1], true)).toBeNull();
  });
});
