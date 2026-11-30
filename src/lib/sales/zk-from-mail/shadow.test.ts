import { describe, expect, it } from "vitest";
import type { TruthLine } from "./backtest";
import type { ZkProductOption } from "./match";
import { applyLearnedClient, applyLearnedLine, learnedIsSure, pairShadowLines, shadowLineKey, shadowSenderKey, type ShadowLine } from "./shadow";

const opt = (towarId: number, nazwa = `Towar ${towarId}`): ZkProductOption => ({ towarId, symbol: `S${towarId}`, nazwa });
const zk = (towarId: number, qty: number, nazwa = `Towar ${towarId}`, service = false): TruthLine => ({ towarId, symbol: `S${towarId}`, nazwa, qty, service });
const line = (over: Partial<ShadowLine>): ShadowLine => ({
  text: "x",
  key: "n:jakis towar",
  quantity: 1,
  level: "do_sprawdzenia",
  chosen: null,
  candidates: [],
  reason: "",
  ...over,
});

describe("shadowLineKey", () => {
  it("kod klienta z wariantem ma pierwszeństwo przed nazwą", () => {
    expect(shadowLineKey({ codes: ["W20"], name: "Wiertło motylek" }, "20/0,3")).toBe("k:w20|20/0,3");
    expect(shadowLineKey({ codes: ["A12"], name: "Coś" })).toBe("k:a12");
    expect(shadowLineKey({ symbols: ["DUP-100"], nameStems: ["gips"] })).toBe("k:dup-100");
    expect(shadowLineKey({ nameStems: ["wosk", "modelow"] })).toBe("n:modelow wosk");
  });
  it("nazwa bez kodu jest znormalizowana (bez polskich znaków, wielkości liter i interpunkcji)", () => {
    expect(shadowLineKey({ name: "Gips  KLASA IV – żółty!" })).toBe("n:gips klasa iv zolty");
  });
  it("za krótka nazwa nie jest kluczem", () => {
    expect(shadowLineKey({ name: "Gips" })).toBeNull();
    expect(shadowLineKey({})).toBeNull();
  });
});

describe("pairShadowLines", () => {
  it("paruje, gdy dokładnie jedna propozycja jest w ZK", () => {
    const pairs = pairShadowLines([line({ key: "k:a1", candidates: [opt(1), opt(2)] })], [zk(2, 1)]);
    expect(pairs).toEqual([{ key: "k:a1", tw: { id: 2, symbol: "S2", nazwa: "Towar 2" } }]);
  });

  it("nie paruje, gdy w ZK są dwie propozycje tej samej linii", () => {
    expect(pairShadowLines([line({ candidates: [opt(1), opt(2)] })], [zk(1, 1), zk(2, 1)])).toEqual([]);
  });

  it("bez trafienia w propozycjach bierze jedyną wolną pozycję z tą samą ilością i zgodną nazwą", () => {
    const pairs = pairShadowLines(
      [line({ key: "n:wosk modelowy rozowy", name: "Wosk modelowy różowy", quantity: 3, candidates: [opt(9)] })],
      [zk(5, 3, "Wosk modelowy różowy 500 g"), zk(6, 2, "Wosk modelowy różowy 250 g"), zk(7, 3, "Gips klasa IV")],
    );
    expect(pairs.map((p) => p.tw.id)).toEqual([5]);
  });

  it("pozycja ZK już przypisana propozycji nie trafia do zgadywania po ilości", () => {
    const pairs = pairShadowLines(
      [
        line({ key: "k:a1", candidates: [opt(5, "Wosk modelowy różowy 500 g")] }),
        line({ key: "n:wosk modelowy rozowy", name: "Wosk modelowy różowy", quantity: 3 }),
      ],
      [zk(5, 3, "Wosk modelowy różowy 500 g")],
    );
    expect(pairs).toEqual([{ key: "k:a1", tw: { id: 5, symbol: "S5", nazwa: "Wosk modelowy różowy 500 g" } }]);
  });

  it("towar wskazany przez dwie linie odpada z nauki", () => {
    const pairs = pairShadowLines([line({ key: "k:a1", candidates: [opt(1)] }), line({ key: "k:a2", candidates: [opt(1)] })], [zk(1, 2)]);
    expect(pairs).toEqual([]);
  });

  it("pomija linie ze zdjęć, linie bez klucza i usługi w ZK", () => {
    expect(pairShadowLines([line({ fromImage: true, candidates: [opt(1)] })], [zk(1, 1)])).toEqual([]);
    expect(pairShadowLines([line({ key: null, candidates: [opt(1)] })], [zk(1, 1)])).toEqual([]);
    expect(pairShadowLines([line({ candidates: [opt(1)] })], [zk(1, 1, "Transport", true)])).toEqual([]);
  });
});

describe("learnedIsSure", () => {
  it("pewne dopiero po 2 potwierdzeniach i bez sprzeczności", () => {
    expect(learnedIsSure({ confirmations: 1, contradictions: 0 })).toBe(false);
    expect(learnedIsSure({ confirmations: 2, contradictions: 0 })).toBe(true);
    expect(learnedIsSure({ confirmations: 5, contradictions: 1 })).toBe(false);
    expect(learnedIsSure(null)).toBe(false);
  });
});

describe("shadowSenderKey", () => {
  it("adres małymi literami; własne adresy i puste pomijane", () => {
    expect(shadowSenderKey(" Zamowienia@Gabinet-Przyklad.pl ")).toBe("zamowienia@gabinet-przyklad.pl");
    expect(shadowSenderKey("handlowiec@mikran.pl")).toBeNull();
    expect(shadowSenderKey("")).toBeNull();
    expect(shadowSenderKey(null)).toBeNull();
  });
});

describe("applyLearnedClient", () => {
  const card = (khId: number, nazwa = `Gabinet ${khId}`) => ({ khId, nazwa, nip: "", miejscowosc: "", email: "" });
  const learned = (khId: number, confirmations: number, contradictions = 0) => ({ confirmations, contradictions, option: card(khId) });
  const none = { level: "brak" as const, chosen: null, candidates: [], reason: "brak karty" };

  it("2 potwierdzenia bez sprzeczności → pewne", () => {
    const r = applyLearnedClient(none, [learned(7, 2)]);
    expect(r.level).toBe("pewne");
    expect(r.chosen?.khId).toBe(7);
  });
  it("1 potwierdzenie → tylko pierwsza podpowiedź", () => {
    const r = applyLearnedClient({ ...none, level: "do_sprawdzenia", candidates: [card(3), card(7)] }, [learned(7, 1)]);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.khId)).toEqual([7, 3]);
  });
  it("sprzeczność → nigdy pewne i nie przesuwa na górę", () => {
    const r = applyLearnedClient({ ...none, level: "do_sprawdzenia", candidates: [card(3)] }, [learned(7, 5, 1)]);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.khId)).toEqual([3, 7]);
  });
  it("pewna karta z adresu inna niż pewna nauka → do sprawdzenia, nauczona pierwsza", () => {
    const r = applyLearnedClient({ level: "pewne", chosen: card(3), candidates: [], reason: "adres" }, [learned(7, 3)]);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.khId)).toEqual([7, 3]);
  });
  it("pewna karta z adresu nie ustępuje jednemu potwierdzeniu innej", () => {
    const pewny = { level: "pewne" as const, chosen: card(3), candidates: [], reason: "adres" };
    expect(applyLearnedClient(pewny, [learned(7, 1)])).toBe(pewny);
  });
});

describe("applyLearnedLine", () => {
  const base = { text: "W20 x 2", quantity: 2, level: "do_sprawdzenia" as const, chosen: null, candidates: [opt(1), opt(2)], reason: "kilka" };
  const alias = (towarId: number, confirmations: number, contradictions = 0) => ({ confirmations, contradictions, option: opt(towarId) });

  it("2 potwierdzenia przy pewnym kliencie → pewne", () => {
    const r = applyLearnedLine(base, alias(2, 2), true);
    expect(r.level).toBe("pewne");
    expect(r.chosen?.towarId).toBe(2);
  });
  it("2 potwierdzenia przy niepewnym kliencie → tylko pierwsze miejsce", () => {
    const r = applyLearnedLine(base, alias(2, 2), false);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.towarId)).toEqual([2, 1]);
  });
  it("1 potwierdzenie → pierwsze miejsce, bez pewności", () => {
    const r = applyLearnedLine(base, alias(9, 1), true);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates[0]?.towarId).toBe(9);
  });
  it("sprzeczność → tylko dołącza do podpowiedzi", () => {
    const r = applyLearnedLine(base, alias(9, 4, 1), true);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.towarId)).toEqual([1, 2, 9]);
  });
  it("zdjęcie nigdy nie dostaje pewne z nauki", () => {
    expect(applyLearnedLine({ ...base, fromImage: true }, alias(2, 5), true).level).toBe("do_sprawdzenia");
  });
  it("pewne po kodzie na inny towar niż nauka → do sprawdzenia", () => {
    const pewne = { ...base, level: "pewne" as const, chosen: opt(1), candidates: [] };
    const r = applyLearnedLine(pewne, alias(2, 1), true);
    expect(r.level).toBe("do_sprawdzenia");
    expect(r.candidates.map((c) => c.towarId)).toEqual([1, 2]);
    expect(applyLearnedLine(pewne, alias(1, 3), true)).toBe(pewne);
  });
});
