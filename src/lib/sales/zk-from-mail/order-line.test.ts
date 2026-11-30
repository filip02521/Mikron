import { describe, expect, it } from "vitest";
import { parseOrderLine, parseVariantContinuation } from "./order-line";

/** Linie z prawdziwych zamówień (pomiar 19.11.2026) — nazwy towarów z katalogu, bez danych klientów. */
const CASES: Array<[string, { quantity: number | null; unit?: string | null; codes: string[] }]> = [
  ["Worki strunowe 12x18cm kod 747  x 4 opakowowania", { quantity: 4, codes: ["747"] }],
  ["Oranwash L 140 ml kod 2053 x 2", { quantity: 2, codes: ["2053"] }],
  ["Końcówki mieszające szare Small Zhermack kod 2317 1x opakowanie 48szt", { quantity: 1, unit: "op", codes: ["2317"] }],
  ["Frez kod 17187 frez nr 205 x1", { quantity: 1, codes: ["17187"] }],
  ["Zirconium wosk do frezowania szary 98x18mm kod 13062 x4", { quantity: 4, codes: ["13062"] }],
  ["1877 - Elite HD+ Putty Normal 2opk", { quantity: 2, unit: "op", codes: ["1877"] }],
  ["969 - 10szt", { quantity: 10, unit: "szt", codes: ["969"] }],
  ["4580:", { quantity: null, codes: ["4580"] }],
  ["Izolator do modeli 3D 100 ml x3 15647", { quantity: 3, codes: ["15647"] }],
  ["Drut remanium 0,7mm okrągły 30m x2 706", { quantity: 2, codes: ["706"] }],
  ["Lutowie uniwersalne w krążku 700 °C 10g Dentaurum x3 2573", { quantity: 3, codes: ["2573"] }],
  ["Śruba zawiasowa dolna według Müllera 548  x5", { quantity: 5, codes: ["548"] }],
  ["Śruba Fischera Mini  50szt 1057", { quantity: 50, unit: "szt", codes: ["1057"] }],
  ["Śruba Fischera Medium  x50 692", { quantity: 50, codes: ["692"] }],
  ["1/-EcoWax wosk modelowy MIĘKKI  zestaw 3 opakowań PROMOCJA-- 1 zestaw", { quantity: 1, unit: "zestaw", codes: [] }],
  ["3/Stumpflack Durolan lakier dystansowy 25 ml--czerwony  -1szt", { quantity: 1, unit: "szt", codes: [] }],
  ["Zetalabor 10kg | mikran.pl x1op", { quantity: 1, unit: "op", codes: [] }],
  ["Poliresin 2kg lub 10kg | mikran.pl (1x 2kg)", { quantity: 1, codes: [] }],
  ["Pędzelek lay:art evo rozmiar 2 (1 sztuka pędzelek lub 2 sztuki uzupełnienie) 1899 x1", { quantity: 1, codes: ["1899"] }],
  ["IPS e.max CAD for CEREC/inLab MO C14/5sztuk MO1 113592", { quantity: null, codes: ["113592"] }],
  ["Detax żywica Freeprint crown 500g  a1", { quantity: null, codes: [] }],
  ["Worki strunowe 10x10 cm 200 szt (2 op)", { quantity: 200, unit: "szt", codes: [] }],
  ["Separator dwustronny 929/220-0,17mm 2 szt", { quantity: 2, unit: "szt", codes: [] }],
];

describe("parseOrderLine — kod i ilość (formaty z pomiaru)", () => {
  for (const [line, want] of CASES) {
    it(line, () => {
      const got = parseOrderLine(line);
      expect(got.quantity).toBe(want.quantity);
      expect(got.codes).toEqual(want.codes);
      if (want.unit !== undefined) expect(got.unit).toBe(want.unit);
    });
  }

  it("rozmiar opakowania nie jest ilością, ale zostaje jako notatka", () => {
    expect(parseOrderLine("Końcówki mieszające kod 2317 1x opakowanie 48szt").packNote).toMatch(/48szt/);
    expect(parseOrderLine("Ściernica 20/0,2 BF+ Fiolet 2 opakowania (po 20szt)").quantity).toBe(2);
  });

  it("nazwa bez kodu, ilości i dopisku sklepu — do kontroli zgodności z towarem z kodu", () => {
    expect(parseOrderLine("Worki strunowe 7x10cm kod 1447 x 4 opakowania").name).toBe("Worki strunowe 7x10cm");
    expect(parseOrderLine("Zetalabor 10kg | mikran.pl x1op").name).toBe("Zetalabor 10kg");
  });
});

describe("parseOrderLine — warianty", () => {
  it("warianty w nawiasie z ilościami", () => {
    const got = parseOrderLine("EVE Technik silikonowe gumki do akrylu **Promocja 5 +1 Gratis** | mikran.pl (nr.6 - 6szt, nr.12 - 6szt)");
    expect(got.variants).toEqual([
      { label: "6", quantity: 6 },
      { label: "12", quantity: 6 },
    ]);
    expect(got.quantity).toBeNull();
    expect(parseOrderLine("Filc montowany na trzymadełko 1 sztuka | mikran.pl (nr.1 x3szt, nr6 x3szt)").variants).toEqual([
      { label: "1", quantity: 3 },
      { label: "6", quantity: 3 },
    ]);
    expect(parseOrderLine("Frezy z węglika spiekanego | mikran.pl (nr.23 x 6szt)").variants).toEqual([{ label: "23", quantity: 6 }]);
  });

  it("warianty po kodzie: „493 - R1 5szt, R2 5szt, R4 5szt”", () => {
    const got = parseOrderLine("493 - R1 5szt, R2 5szt, R4 5szt");
    expect(got.codes).toEqual(["493"]);
    expect(got.variants.map((v) => [v.label, v.quantity])).toEqual([
      ["R1", 5],
      ["R2", 5],
      ["R4", 5],
    ]);
  });

  it("odcienie z jedną ilością: „w kolorze: B1, A1,A2 po 1 sztuce”", () => {
    expect(parseOrderLine("Zirconium DUO Multilayer 98x16 mm w kolorze: B1, A1,A2 po 1 sztuce").variants).toEqual([
      { label: "B1", quantity: 1 },
      { label: "A1", quantity: 1 },
      { label: "A2", quantity: 1 },
    ]);
  });

  it("pary „etykieta(Nszt)”: „17913 - A1(1szt),A2(1szt),A3(1szt)”", () => {
    expect(parseOrderLine("17913 - A1(1szt),A2(1szt),A3(1szt)").variants.map((v) => v.label)).toEqual(["A1", "A2", "A3"]);
  });

  it("„każdy kolor po 3szt” i „po 10 szt z każdego koloru” — ilość na wariant, bez ilości całej linii", () => {
    const a = parseOrderLine("1474 - każdy kolor po 3szt");
    expect([a.eachVariantQuantity, a.quantity, a.codes]).toEqual([3, null, ["1474"]]);
    expect(parseOrderLine("MOTYL tarcza zbrojona śr. 40mm po 10 szt z każdego koloru 2134").eachVariantQuantity).toBe(10);
  });

  it("wariant liczbą przed kodem rodziny: „… 129 17105”, „… 250ml 904 340”", () => {
    const a = parseOrderLine("Frez mikran z drobnym nacięciem krzyzowym do ceramiki, stopu chromu i niklu 129 17105");
    expect([a.codes, a.variants]).toEqual([["17105"], [{ label: "129", quantity: null }]]);
    const b = parseOrderLine("Vertex Orthoplast płyny koloryzujace 250ml 904 340");
    expect([b.codes, b.variants]).toEqual([["340"], [{ label: "904", quantity: null }]]);
  });

  it("linie doklejane do poprzedniej pozycji", () => {
    expect(parseVariantContinuation("Kształt: 7 x1")).toEqual([{ label: "7", quantity: 1 }]);
    expect(parseVariantContinuation("15 x2")).toEqual([{ label: "15", quantity: 2 }]);
    expect(parseVariantContinuation("Kolor: B1 x1")).toEqual([{ label: "B1", quantity: 1 }]);
    expect(parseVariantContinuation("505 - 2szt, 506 - 3szt, 507 - 1szt")).toEqual([
      { label: "505", quantity: 2 },
      { label: "506", quantity: 3 },
      { label: "507", quantity: 1 },
    ]);
    expect(parseVariantContinuation("Worki strunowe 7x10cm kod 1447 x 4")).toBeNull();
  });
});
