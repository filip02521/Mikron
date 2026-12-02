import { describe, expect, it } from "vitest";
import {
  analyzeStockWatchItem,
  compareStockWatchAlerts,
  computeStockHealthScore,
  pairStockPieces,
  unitPricePerPiece,
  zdPriceToCardUnit,
  type StockWatchInput,
} from "@/lib/stock-watch/analysis";

function input(over: Partial<StockWatchInput> = {}): StockWatchInput {
  return {
    availableQty: 20,
    openZdQty: 0,
    velocityDaily: 1,
    targetQty: 14,
    minStockQty: null,
    unitPriceNet: null,
    salesEndDate: "2026-10-02",
    ...over,
  };
}

describe("analyzeStockWatchItem", () => {
  it("dni do wyczerpania i data z rotacji", () => {
    // v = 1/dzień, 20 szt → 20 dni od 2026-10-02
    const r = analyzeStockWatchItem(input());
    expect(r.daysOfCover).toBe(20);
    expect(r.runOutDate).toBe("2026-10-22");
    expect(r.status).toBe("ok");
  });

  it("≤ 48 h zapasu = critical; 0 dostępnych = out_of_stock", () => {
    expect(analyzeStockWatchItem(input({ availableQty: 2 })).status).toBe("critical");
    expect(analyzeStockWatchItem(input({ availableQty: 0 })).status).toBe("out_of_stock");
    expect(analyzeStockWatchItem(input({ availableQty: -3 })).daysOfCover).toBe(0);
  });

  it("kompletacja: pusta karta, ale części starczą → to_assemble, dni po złożeniu", () => {
    const r = analyzeStockWatchItem(
      input({ availableQty: 0, targetQty: 0, assemblyQty: 10, assemblyActionable: true })
    );
    expect(r.status).toBe("to_assemble");
    expect(r.daysOfCover).toBe(10);
    expect(r.runOutDate).toBe("2026-10-12");
  });

  it("kompletacja nie ukrywa braku: po złożeniu nadal ≤ 48 h → critical", () => {
    expect(
      analyzeStockWatchItem(input({ availableQty: 0, assemblyQty: 2, assemblyActionable: true })).status
    ).toBe("critical");
  });

  it("kompletacja bez działania (np. składnik tylko w zestawach) liczy się do pokrycia, bez to_assemble", () => {
    expect(
      analyzeStockWatchItem(input({ availableQty: 0, targetQty: 0, assemblyQty: 10, assemblyActionable: false }))
        .status
    ).toBe("ok");
  });

  it("własny stan na długo — kompletacja nie zmienia statusu", () => {
    expect(
      analyzeStockWatchItem(input({ availableQty: 20, assemblyQty: 10, assemblyActionable: true })).status
    ).toBe("ok");
  });

  it("warning gdy dostępne + otwarte ZD < cel z Kreatora", () => {
    expect(analyzeStockWatchItem(input({ availableQty: 5, openZdQty: 3 })).status).toBe("warning");
    expect(analyzeStockWatchItem(input({ availableQty: 5, openZdQty: 9 })).status).toBe("ok");
  });

  it("minimum stanów podnosi cel i alarmuje bez sprzedaży", () => {
    const r = analyzeStockWatchItem(
      input({ velocityDaily: 0, targetQty: 0, availableQty: 1, minStockQty: 5 })
    );
    expect(r.status).toBe("warning");
    expect(r.daysOfCover).toBeNull();
  });

  it("brak sprzedaży i brak minimum = no_sales", () => {
    const r = analyzeStockWatchItem(input({ velocityDaily: 0, availableQty: 0 }));
    expect(r.status).toBe("no_sales");
    expect(r.daysOfCover).toBeNull();
  });

  it("wartość dzienna = rotacja × cena za sztukę", () => {
    expect(analyzeStockWatchItem(input({ velocityDaily: 2, unitPriceNet: 10 })).dailyValue).toBe(20);
  });
});

describe("unitPricePerPiece", () => {
  it("para paczka↔sztuka: cena karty paczki dzielona przez sztuki w paczce", () => {
    expect(
      unitPricePerPiece(50, { unitsPerPackage: 5, documentUnitMode: "packages", pricePerPackage: true })
    ).toBe(10);
  });

  it("reguła opakowania w trybie paczek: cena z ZD już za sztukę karty (Subiekt bierze cenę z kartoteki)", () => {
    // Triplex Cold Polymer: 2 szt./zbiorcze, ZD przed regułą i po niej po 101,76 zł.
    expect(unitPricePerPiece(101.76, { unitsPerPackage: 2, documentUnitMode: "packages" })).toBe(101.76);
  });

  it("tryb wielokrotności sztuk: cena już za sztukę", () => {
    expect(
      unitPricePerPiece(12, { unitsPerPackage: 6, documentUnitMode: "pieces_multiple" })
    ).toBe(12);
  });

  it("brak / zerowa cena = null", () => {
    expect(unitPricePerPiece(null, null)).toBeNull();
    expect(unitPricePerPiece(0, null)).toBeNull();
  });
});

describe("zdPriceToCardUnit", () => {
  const rule = (preRuleMedianPrice: number | null, unitsPerPackage = 20) => ({
    unitsPerPackage,
    documentUnitMode: "packages" as const,
    preRuleMedianPrice,
  });

  it("ręcznie wpisana cena paczki (≈ N × cena sprzed reguły) dzielona przez N", () => {
    // Łyżka wyciskowa nr 2: ZD przed regułą po 4,45 zł/szt, po regule 89 zł za paczkę 20 szt (FZ: 20 × 4,45).
    expect(zdPriceToCardUnit(89, rule(4.45))).toBe(4.45);
  });

  it("cena jak przed regułą (z kartoteki, także po podwyżce) zostaje", () => {
    expect(zdPriceToCardUnit(112.64, rule(110.24))).toBe(112.64);
    expect(zdPriceToCardUnit(29.02, rule(24.27, 2))).toBe(29.02);
  });

  it("bez cen sprzed reguły, bez reguły albo w trybie sztuk — bez zmian", () => {
    expect(zdPriceToCardUnit(89, rule(null))).toBe(89);
    expect(zdPriceToCardUnit(89, null)).toBe(89);
    expect(zdPriceToCardUnit(89, { ...rule(4.45), documentUnitMode: "pieces_multiple" as const })).toBe(89);
  });
});

describe("compareStockWatchAlerts", () => {
  it("brak przed krytycznym, potem większa wartość dzienna", () => {
    const rows = [
      { id: "crit-low", status: "critical" as const, dailyValue: 5, velocityDaily: 1, daysOfCover: 1 },
      { id: "oos", status: "out_of_stock" as const, dailyValue: 1, velocityDaily: 1, daysOfCover: 0 },
      { id: "crit-high", status: "critical" as const, dailyValue: 50, velocityDaily: 1, daysOfCover: 2 },
    ];
    expect(rows.sort(compareStockWatchAlerts).map((r) => r.id)).toEqual([
      "oos",
      "crit-high",
      "crit-low",
    ]);
  });

  it("wśród braków: najpierw bez towaru w drodze", () => {
    const rows = [
      {
        id: "with-zd",
        status: "out_of_stock" as const,
        dailyValue: 90,
        velocityDaily: 2,
        daysOfCover: 0,
        openZdQty: 20,
      },
      {
        id: "empty",
        status: "out_of_stock" as const,
        dailyValue: 10,
        velocityDaily: 1,
        daysOfCover: 0,
        openZdQty: 0,
      },
    ];
    expect(rows.sort(compareStockWatchAlerts).map((r) => r.id)).toEqual(["empty", "with-zd"]);
  });
});

describe("isStockWatchEmptyNoIncoming", () => {
  it("wymaga braku i zerowego open ZD", async () => {
    const { isStockWatchEmptyNoIncoming } = await import("@/lib/stock-watch/analysis");
    expect(isStockWatchEmptyNoIncoming({ status: "out_of_stock", openZdQty: 0 })).toBe(true);
    expect(isStockWatchEmptyNoIncoming({ status: "out_of_stock", openZdQty: 5 })).toBe(false);
    expect(isStockWatchEmptyNoIncoming({ status: "critical", openZdQty: 0 })).toBe(false);
  });
});

describe("computeStockHealthScore", () => {
  it("udział OK wśród aktywnych (standard, z rotacją)", () => {
    expect(
      computeStockHealthScore([
        { status: "ok", rule: "standard" },
        { status: "warning", rule: "standard" },
        { status: "no_sales", rule: "standard" },
        { status: "out_of_stock", rule: "excluded" },
      ])
    ).toEqual({ score: 50, active: 2, ok: 1 });
  });
});

describe("pairStockPieces", () => {
  const wirofine = {
    role: "pack" as const,
    unitsPerPack: 45,
    pieceDostepne: 240,
    packDostepne: 5,
    coverSzt: 240 + 5 * 45 + 2 * 45, // + 2 kartony na otwartym ZD
  };

  it("paczka: stan w sztukach = sztuki + paczki × przelicznik, ZD = reszta pokrycia", () => {
    expect(pairStockPieces(wirofine)).toEqual({ availableQty: 465, openZdQty: 90 });
  });

  it("Wirofine nie jest krytyczny (dawniej 5 kartonów / 8 szt. dziennie = 0,6 dnia)", () => {
    const stock = pairStockPieces(wirofine)!;
    const r = analyzeStockWatchItem(input({ ...stock, velocityDaily: 7.97, targetQty: 175 }));
    expect(r.status).toBe("ok");
    expect(r.daysOfCover).toBe(58.3);
  });

  it("linia sztuk, brak pary albo brak partnera → zwykłe liczenie", () => {
    expect(pairStockPieces({ ...wirofine, role: "piece" })).toBeNull();
    expect(pairStockPieces({ ...wirofine, partnerMissing: true })).toBeNull();
    expect(pairStockPieces(null)).toBeNull();
  });
});
