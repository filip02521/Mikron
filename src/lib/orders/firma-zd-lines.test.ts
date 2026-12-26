import { describe, expect, it } from "vitest";
import { buildZdPackagingLookup } from "./zd-estimate-packaging";
import { checkFirmaZdLines, wrongCardReason, type FirmaZdRules } from "./firma-zd-lines";

const [KARTON, SZTUKI, PALETA, PACZKA, LUZ, ZLOZONY, SKLADNIK, KOMPLET, W_KOMPLECIE, OSOBNY, W_OSOBNYM, WYKLUCZONY, NA_PROSBE, ZWYKLY] = Array.from({ length: 14 }, (_, i) => i + 1);

const rules: FirmaZdRules = {
  packaging: buildZdPackagingLookup(
    [
      { subiektTwId: KARTON, unitsPerPackage: 20, packageLabel: "karton", documentUnitMode: "packages", orderMultiple: null },
      { subiektTwId: SZTUKI, unitsPerPackage: 12, packageLabel: "paczka", documentUnitMode: "pieces_multiple", orderMultiple: null },
      { subiektTwId: PALETA, unitsPerPackage: 10, packageLabel: "op.", documentUnitMode: "packages", orderMultiple: 48 },
    ],
    [{ packTwId: PACZKA, unitsPerPack: 100 }]
  ),
  pairs: [{ packTwId: PACZKA, pieceTwId: LUZ, unitsPerPack: 100, packSymbol: "ALFA-100" }],
  sets: [
    { parentTwId: ZLOZONY, parentSymbol: "ZESTAW-A", demandAllocation: "explode", purchaseTarget: "components", components: [{ componentTwId: SKLADNIK, componentSymbol: "CZESC-1" }] },
    { parentTwId: KOMPLET, parentSymbol: "KOMPLET-B", demandAllocation: "separate", purchaseTarget: "kit_only", components: [{ componentTwId: W_KOMPLECIE, componentSymbol: "CZESC-2" }, { componentTwId: SKLADNIK, componentSymbol: "CZESC-1" }] },
    { parentTwId: OSOBNY, parentSymbol: "ZESTAW-C", demandAllocation: "separate", purchaseTarget: "as_sold", components: [{ componentTwId: W_OSOBNYM, componentSymbol: "CZESC-3" }] },
  ],
  excluded: new Set([WYKLUCZONY]),
  onRequest: new Set([NA_PROSBE]),
  requested: new Map(),
  proposed: null,
};
const check = (twId: number, ilosc: number, jednostka: string, sztuk: number, over: Partial<FirmaZdRules> = {}, powod?: string) =>
  checkFirmaZdLines([{ twId, symbol: "X", ilosc, jednostka, sztuk, powod }], { ...rules, ...over });

describe("checkFirmaZdLines", () => {
  it("karton 20 szt.: 1 karton przechodzi, 20 zamiast 1 zostaje zatrzymane", () => {
    expect(check(KARTON, 1, "karton", 20)).toEqual({ bledy: [], pozycje: [expect.objectContaining({ ilosc: 1, sztuk: 20, sztukWJednostce: 20 })] });
    expect(check(KARTON, 20, "szt.", 20).bledy[0]).toContain("20 na ZD to 400 szt.");
    expect(check(KARTON, 20, "karton", 20).bledy).toHaveLength(1);
    expect(check(KARTON, 1, "szt.", 1).bledy).toHaveLength(1);
  });
  it("powód nie obchodzi błędnej jednostki", () => {
    expect(check(KARTON, 20, "szt.", 20, {}, "klient prosi").bledy).toHaveLength(1);
  });
  it("tryb sztuk: tylko pełne opakowania", () => {
    expect(check(SZTUKI, 24, "szt", 24).bledy).toEqual([]);
    expect(check(SZTUKI, 25, "szt", 25).bledy[0]).toContain("po 12");
    expect(check(SZTUKI, 2, "paczka", 24).bledy).toHaveLength(1);
    expect(check(SZTUKI, 24, "paczka", 24).bledy).toHaveLength(1);
  });
  it("paleta: wielokrotność liczby opakowań, wyjątek tylko z powodem", () => {
    expect(check(PALETA, 48, "op", 480).bledy).toEqual([]);
    expect(check(PALETA, 47, "op", 470).bledy).toHaveLength(1);
    expect(check(PALETA, 47, "op", 470, {}, "dostawca ma tylko tyle").bledy).toEqual([]);
  });
  it("para: zamawia się opakowanie", () => {
    expect(check(PACZKA, 2, "op.", 200).bledy).toEqual([]);
    expect(check(LUZ, 200, "szt.", 200, {}, "bo tak").bledy[0]).toContain("ALFA-100");
  });
  it("zestawy: cztery reguły zakupu", () => {
    expect(wrongCardReason(ZLOZONY, rules)).toContain("CZESC-1");
    expect(wrongCardReason(KOMPLET, rules)).toBeNull();
    expect(wrongCardReason(W_KOMPLECIE, rules)).toContain("KOMPLET-B");
    expect(wrongCardReason(OSOBNY, rules)).toBeNull();
    expect(wrongCardReason(W_OSOBNYM, rules)).toBeNull();
    const fromParts = [{ ...rules.sets[1]!, purchaseTarget: "kit_from_components" }];
    expect(wrongCardReason(W_KOMPLECIE, { ...rules, sets: fromParts })).toContain("KOMPLET-B");
  });
  it("składnik potrzebny też do zestawu, który składamy, wolno kupić", () => {
    expect(wrongCardReason(SKLADNIK, rules)).toBeNull();
    expect(wrongCardReason(SKLADNIK, { ...rules, sets: [...rules.sets].reverse() })).toBeNull();
  });
  it("wykluczony i tylko na prośbę", () => {
    expect(check(WYKLUCZONY, 1, "szt.", 1).bledy).toHaveLength(1);
    expect(check(NA_PROSBE, 1, "szt.", 1).bledy).toHaveLength(1);
    expect(check(NA_PROSBE, 1, "szt.", 1, { requested: new Map([[NA_PROSBE, 1]]) }).bledy).toEqual([]);
    expect(check(NA_PROSBE, 1, "szt.", 1, { requested: new Map([[NA_PROSBE, 3]]) }).bledy[0]).toContain("to 3 szt.");
  });
  it("ilość inna niż w Kreatorze wymaga powodu, a obie liczby zostają", () => {
    const proposed = new Map([[ZWYKLY, 6]]);
    expect(check(ZWYKLY, 6, "szt.", 6, { proposed }).bledy).toEqual([]);
    expect(check(ZWYKLY, 9, "szt.", 9, { proposed }).bledy[0]).toContain("Kreator policzył 6");
    const ok = check(ZWYKLY, 9, "szt.", 9, { proposed }, "większa promocja");
    expect(ok.bledy).toEqual([]);
    expect(ok.pozycje[0]).toMatchObject({ zKreatora: 6, ilosc: 9, powod: "większa promocja" });
    expect(check(KARTON, 1, "karton", 20, { proposed }).bledy[0]).toContain("nie zamawia teraz");
  });
});
