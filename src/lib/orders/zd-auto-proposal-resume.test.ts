import { describe, expect, it } from "vitest";
import type { ZdAutoProposalLine } from "@/lib/data/zd-auto-proposals";
import { zdAutoProposalResumePreviewLines } from "@/lib/orders/zd-auto-proposal-resume";

const line = (twId: number, zdUnits: number, extra: Partial<ZdAutoProposalLine> = {}): ZdAutoProposalLine => ({
  twId,
  symbol: `S${twId}`,
  nazwa: `Towar ${twId}`,
  zdUnits,
  pieces: zdUnits,
  unitLabel: "szt",
  priceNet: 10,
  prosbaPieces: 0,
  floor: false,
  ...extra,
});

describe("zdAutoProposalResumePreviewLines", () => {
  it("pokazuje pozycje ZD, nie listę automatu (dostawca A, 14.12: wiertło 5 + filtr 6 → ZD sam filtr 2)", () => {
    const out = zdAutoProposalResumePreviewLines({ lines: [line(1, 5), line(2, 6)], finalLines: { "2": 2 } });
    expect(out.map((l) => [l.twId, l.ilosc])).toEqual([[2, 2]]);
    expect(out[0]!.nazwa).toBe("Towar 2");
  });

  it("dopisuje pozycję spoza propozycji na końcu i przelicza sztuki opakowań", () => {
    const out = zdAutoProposalResumePreviewLines({
      lines: [line(1, 2, { pieces: 20, unitLabel: "op. 10 szt" })],
      finalLines: { "9": 3, "1": 1 },
    });
    expect(out.map((l) => l.twId)).toEqual([1, 9]);
    expect(out[0]).toMatchObject({ ilosc: 1, piecesArriving: 10, packagingHint: "op. 10 szt" });
    expect(out[1]).toMatchObject({ symbol: "tw_9", ilosc: 3 });
  });

  it("bez final_lines (stara propozycja) zostaje lista automatu", () => {
    const out = zdAutoProposalResumePreviewLines({ lines: [line(1, 5)], finalLines: null });
    expect(out.map((l) => [l.twId, l.ilosc])).toEqual([[1, 5]]);
  });
});
