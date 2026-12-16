import { describe, expect, it } from "vitest";
import { explainZdOrderQty } from "./zd-estimate-explain";
import { computeZdPackOrderQty } from "./zd-estimate-packaging";
import type { ManualZdEstimateLine } from "./zd-estimate-manual";

const line = (p: Partial<ManualZdEstimateLine>) =>
  ({ celZapasu: 0, celZapasuTracked: 0, dostepne: 0, pair: null, ...p }) as ManualZdEstimateLine;

const byKey = (steps: ReturnType<typeof explainZdOrderQty>) =>
  Object.fromEntries(steps.map((s) => [s.key, s.value]));

describe("explainZdOrderQty", () => {
  it("cel − dostępne − w drodze + prośby → worki → palety", () => {
    // cel 210, dostępne 12, w drodze 50 → brak 148; + prośby 40 → 188 szt → 38 worków → 72 (2 palety po 36)
    const qty = computeZdPackOrderQty(188, 5, "worek", "packages", 36);
    const s = explainZdOrderQty({
      line: line({ celZapasu: 210, celZapasuTracked: 210, dostepne: 12 }),
      qty,
      openZdPieces: 50,
      extraPieces: 40,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(byKey(s)).toMatchObject({ cel: 210, stock: 12, zd: 50, short: 148, extra: 40, need: 188, packs: 38, pallets: 72 });
    expect(s.find((x) => x.key === "pallets")?.label).toContain("2 pal.");
    expect(s.some((x) => x.key === "adjust")).toBe(false);
  });

  it("różnica względem wyliczenia tabeli pokazana jako jawna korekta", () => {
    const qty = computeZdPackOrderQty(180, 5, "worek", "packages", null);
    const s = explainZdOrderQty({
      line: line({ celZapasu: 210, celZapasuTracked: 210, dostepne: 12 }),
      qty,
      openZdPieces: 50,
      extraPieces: 40,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(s.find((x) => x.key === "adjust")).toMatchObject({ value: 8, kind: "minus" });
    expect(byKey(s).need).toBe(180);
  });

  it("minimum stanów wyższe niż cel i ręczne nadpisanie", () => {
    const qty = computeZdPackOrderQty(6, 1, "op.");
    const s = explainZdOrderQty({
      line: line({ celZapasu: 0, celZapasuTracked: 0, dostepne: 4 }),
      qty,
      openZdPieces: 0,
      extraPieces: 0,
      extraOnly: false,
      extrasPolicy: "sum",
      minStockSzt: 10,
      overrideZdUnits: 3,
    });
    expect(s[0]).toMatchObject({ label: "Minimum stanów (wyższe niż cel)", value: 10 });
    expect(s.at(-1)).toMatchObject({ key: "override", value: 3 });
  });
});

describe("explainZdOrderQty — strategia testowa", () => {
  it("podłoga 90 d pokazana jako osobny krok przed celem", () => {
    const qty = computeZdPackOrderQty(10, 1, "op.");
    const s = explainZdOrderQty({
      line: line({ celZapasu: 10, celZapasuTracked: 10, dostepne: 0, demandFloor: { sales90: 36, rateBefore: 0.2, rateAfter: 0.4 } }),
      qty,
      openZdPieces: 0,
      extraPieces: 0,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(s[0]).toMatchObject({ key: "floor", value: 36, kind: "note" });
    expect(s[0]!.label).toContain("6 → 12 szt / 30 d");
  });
  it("tryb „trend”: ograniczenie do średniej 60 d pokazane jako krok", () => {
    const qty = computeZdPackOrderQty(10, 1, "op.");
    const s = explainZdOrderQty({
      line: line({
        celZapasu: 110,
        celZapasuTracked: 110,
        dostepne: 69,
        demandCap: { sales60: 166, sales90: 239, rateBefore: 112 / 30, rateAfter: 166 / 60 },
      }),
      qty,
      openZdPieces: 0,
      extraPieces: 0,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(s[0]).toMatchObject({ key: "cap", value: 166, kind: "note" });
    expect(s[0]!.label).toContain("112 → 83 szt / 30 d");
  });
});

describe("explainZdOrderQty - korekty sprzedaży widoczne w krokach", () => {
  it("sprzedaż pod prośby odjęta i dni braku pokazane jako kroki", () => {
    const qty = computeZdPackOrderQty(20, 1, "op.");
    const s = explainZdOrderQty({
      line: line({
        celZapasu: 20,
        celZapasuTracked: 20,
        dostepne: 0,
        salesProfile: { applied: true, prosbaPieces: 12 } as ManualZdEstimateLine["salesProfile"],
        stockoutAdjust: { windowDays: 22, recordedDays: 22, outDays: 6, factor: 1.38 },
      }),
      qty,
      openZdPieces: 0,
      extraPieces: 0,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(byKey(s)).toMatchObject({ prosba_sales: 12, stockout: 1.38, cel: 20, short: 20 });
  });
});

describe("explainZdOrderQty — prośby z wolnego towaru", () => {
  it("nadwyżka ponad cel: krok „wydaj z magazynu”, bez korekty Kreatora", () => {
    // cel 10, dostępne 13 → brak 0; prośba 5, 3 z nadwyżki → 2 szt
    const qty = { ...computeZdPackOrderQty(2, 1, "op."), prosbaFromSupplyPieces: 3 };
    const s = explainZdOrderQty({
      line: line({ celZapasu: 10, celZapasuTracked: 10, dostepne: 13 }),
      qty,
      openZdPieces: 0,
      extraPieces: 5,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(byKey(s)).toMatchObject({ short: 0, extra: 5, prosba_supply: 3, need: 2 });
    expect(s.find((x) => x.key === "prosba_supply")?.label).toContain("wydaj z magazynu");
    expect(s.some((x) => x.key === "adjust")).toBe(false);
  });

  it("tylko na prośbę: krok wolnego towaru", () => {
    const qty = { ...computeZdPackOrderQty(0, 1, "op."), prosbaFromSupplyPieces: 2 };
    const s = explainZdOrderQty({
      line: line({ dostepne: 10 }),
      qty,
      openZdPieces: 0,
      extraPieces: 2,
      extraOnly: true,
      extrasPolicy: "sum",
    });
    expect(byKey(s)).toMatchObject({ extra: 2, prosba_supply: 2, need: 0 });
  });
});

describe("explainZdOrderQty — czytelny rachunek celu", () => {
  it("korekta celu jako działanie: cel z historii + korekta = cel zapasu", () => {
    // Subiekt 258,3 → śledzony 277,3 (podbity o 19); dostępne 179 → brak 99 → 1 op. po 100.
    const qty = computeZdPackOrderQty(99, 100, "op.", "packages", null);
    const s = explainZdOrderQty({
      line: line({ celZapasu: 258.3, celZapasuTracked: 277.3, dostepne: 179 }),
      qty,
      openZdPieces: 0,
      extraPieces: 0,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(s.slice(0, 3)).toMatchObject([
      { key: "cel_subiekt", value: 258.3, kind: "base" },
      { key: "cel_adjust", value: 19, kind: "plus" },
      { key: "cel", value: 277.3, kind: "result" },
    ]);
    // „Do zamówienia” = „Brak do celu” → nie powtarzamy tej samej liczby.
    expect(s.some((x) => x.key === "need")).toBe(false);
    expect(byKey(s)).toMatchObject({ short: 99, packs: 1 });
  });

  it("„Do zamówienia” zostaje, gdy prośby zmieniają wynik", () => {
    const qty = computeZdPackOrderQty(120, 5, "worek", "packages", null);
    const s = explainZdOrderQty({
      line: line({ celZapasu: 100, celZapasuTracked: 100, dostepne: 20 }),
      qty,
      openZdPieces: 0,
      extraPieces: 40,
      extraOnly: false,
      extrasPolicy: "sum",
    });
    expect(byKey(s)).toMatchObject({ short: 80, extra: 40, need: 120 });
  });
});
