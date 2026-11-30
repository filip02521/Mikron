import { describe, expect, it } from "vitest";
import { clientOutcome, backtestMarkdown, backtestSplit, backtestTotals, forwardedDates, orderDate, orderRefs, photoDateFromFilename, pickTruthDocs, scoreMail, type TruthDoc } from "./backtest";
import type { MatchedZkLine } from "./match";

const opt = (towarId: number, symbol = `S${towarId}`) => ({ towarId, symbol, nazwa: `Towar ${towarId}` });
const line = (over: Partial<MatchedZkLine>): MatchedZkLine => ({ text: "linia", quantity: 1, level: "do_sprawdzenia", chosen: null, candidates: [], reason: "", ...over });
const doc = (over: Partial<TruthDoc>): TruthDoc => ({ kind: "zk", id: 1, number: "ZK 1/M/11/2026", date: "2026-11-10", ref: "", lines: [], ...over });

describe("backtestSplit", () => {
  it("stały dla nazwy pliku, mniej więcej co trzeci mail w kontroli", () => {
    expect(backtestSplit("a.eml")).toBe(backtestSplit("a.eml"));
    const n = Array.from({ length: 300 }, (_, i) => backtestSplit(`mail-${i}.eml`)).filter((s) => s === "kontrola").length;
    expect(n).toBeGreaterThan(70);
    expect(n).toBeLessThan(130);
  });
});

describe("orderRefs", () => {
  it("PO, ZAM i numer z ukośnikami z tematu i treści", () => {
    expect(orderRefs("Fwd: Zamówienie PO105406", "")).toEqual(["PO105406"]);
    expect(orderRefs("zamówienie KRA, 24/2026/10/30", "nr ZAM/12/2026")).toEqual(["ZAM/12/2026", "24/2026/10/30"]);
    expect(orderRefs("Zamówienie", "Worki strunowe 12x18 x 4")).toEqual([]);
  });
});

describe("forwardedDates", () => {
  it("daty z nagłówków przekazanych wiadomości po polsku i angielsku, posortowane", () => {
    const body = [
      "---------- Forwarded message ---------",
      "Od: Anna Wymyślona <k@firma.example>",
      "Date: pt., 6 lis 2026, 14:26",
      "Wysłano: czwartek, 27 października 2026 10:08",
      "Sent: Thu, Aug 27, 2026 at 10:08 AM",
      "Data: 2026-10-22 15:10",
      "Worki strunowe 12x18 x 4",
    ].join("\n");
    expect(forwardedDates(body)).toEqual(["2026-08-27", "2026-10-22", "2026-10-27", "2026-11-06"]);
    expect(forwardedDates("Zamówienie bez nagłówków")).toEqual([]);
  });
});

describe("orderDate / photoDateFromFilename", () => {
  it("najnowsza data z wątku, nie najstarszy cytat; zdjęcie: data z nazwy pliku; inaczej data wysłania", () => {
    expect(orderDate({ sentDate: "2026-11-19", forwarded: ["2026-08-27", "2026-10-02"], photoDates: [] })).toBe("2026-10-02");
    expect(orderDate({ sentDate: "2026-11-19", forwarded: [], photoDates: ["2026-10-26"] })).toBe("2026-10-26");
    expect(orderDate({ sentDate: "2026-11-19", forwarded: [], photoDates: [] })).toBe("2026-11-19");
    expect(photoDateFromFilename("IMG-20261026-WA0003.jpg")).toBe("2026-10-26");
    expect(photoDateFromFilename("20261101_101500.jpg")).toBe("2026-11-01");
    expect(photoDateFromFilename("kartka.jpg")).toBeNull();
  });
});

describe("pickTruthDocs", () => {
  const docs = [
    doc({ id: 1, date: "2026-11-09", number: "ZK 1" }),
    doc({ id: 2, date: "2026-11-11", number: "ZK 2" }),
    doc({ id: 3, date: "2026-11-12", number: "ZK 3", ref: "PO105406" }),
    doc({ id: 4, kind: "fs", date: "2026-11-10", number: "FS 4" }),
  ];
  it("numer zamówienia klienta wygrywa; ZK i FS z tym numerem → tylko ZK (ilości się nie dublują)", () => {
    const t = pickTruthDocs(docs, { refs: ["PO105406"], mailDate: "2026-11-10" });
    expect([t.by, t.primary.map((d) => d.id), t.docs.map((d) => d.id)]).toEqual(["nr zamówienia", [3], [3, 1, 2]]);
    const both = [...docs, doc({ id: 5, kind: "fs", date: "2026-11-14", number: "FS 5", ref: "PO105406" })];
    expect(pickTruthDocs(both, { refs: ["PO105406"], mailDate: "2026-11-10" }).primary.map((d) => d.id)).toEqual([3]);
  });
  it("bez numeru: najwcześniejsze ZK od dnia przed mailem (nie „najbardziej podobne”)", () => {
    // Główny = najwcześniejsze ZK; do oceny „Pewne” wszystkie ZK klienta z okna (zamówienie bywa dzielone na kilka ZK).
    const a = pickTruthDocs(docs, { refs: [], mailDate: "2026-11-10" });
    expect([a.by, a.primary.map((d) => d.id), a.docs.map((d) => d.id)]).toEqual(["ZK z okna", [1], [1, 2, 3]]);
    expect(pickTruthDocs(docs, { refs: [], mailDate: "2026-11-11" }).primary.map((d) => d.id)).toEqual([2]);
  });
  it("okno do 7 dni po ostatniej dacie z wątku (odpowiedź handlowca przyszła później)", () => {
    expect(pickTruthDocs([doc({ id: 9, date: "2026-11-15" })], { refs: [], mailDate: "2026-11-01", lastDate: "2026-11-10" })).toMatchObject({ primary: [{ id: 9 }] });
    expect(pickTruthDocs([doc({ id: 9, date: "2026-11-15" })], { refs: [], mailDate: "2026-11-01" })).toMatchObject({ by: "brak" });
  });

  it("bez ZK w oknie: FS; bez niczego: brak", () => {
    expect(pickTruthDocs([docs[3]!], { refs: [], mailDate: "2026-11-10" })).toMatchObject({ by: "FS z okna" });
    expect(pickTruthDocs(docs, { refs: [], mailDate: "2026-12-30" })).toMatchObject({ by: "brak", docs: [] });
  });
});

describe("scoreMail", () => {
  const truth = [
    doc({
      lines: [
        { towarId: 10, symbol: "A", nazwa: "Worki", qty: 4, service: false },
        { towarId: 20, symbol: "B", nazwa: "Oranwash", qty: 2, service: false },
        { towarId: 30, symbol: "C", nazwa: "Drut", qty: 1, service: false },
        { towarId: 99, symbol: "KOSZTY/1", nazwa: "Pakowanie", qty: 1, service: true },
      ],
    }),
  ];
  it("wyniki pozycji, ilość, kliknięcia i pokrycie; usługa (pakowanie) poza oceną", () => {
    const s = scoreMail(
      [
        line({ level: "pewne", chosen: opt(10), quantity: 4 }),
        line({ level: "pewne", chosen: opt(11), quantity: 2 }),
        line({ candidates: [opt(20), opt(21)], quantity: 3 }),
        line({ candidates: [opt(31), opt(30)], quantity: 1, source: "PDF: po.pdf" }),
        line({ candidates: [opt(50)] }),
        line({ level: "brak" }),
      ],
      truth
    );
    expect(s.positions.map((p) => [p.outcome, p.qtyOk, p.clicks])).toEqual([
      ["pewne_ok", true, 0],
      ["pewne_zle", null, 3],
      ["pierwszy_ok", false, 2],
      ["w_piatce", true, 1],
      ["poza_propozycjami", null, 3],
      ["brak", null, 3],
    ]);
    expect([s.truthCount, s.truthCovered, s.clicks]).toEqual([3, 3, 12]);
    expect(s.positions[3]!.source).toBe("PDF: po.pdf");
  });
});

describe("scoreMail — zamówienie w kilku ZK", () => {
  it("towar z drugiego ZK z okna to „Pewne” trafne; pokrycie liczone z dokumentu głównego; ilość z jednego dokumentu", () => {
    const primary = doc({ id: 1, lines: [{ towarId: 10, symbol: "A", nazwa: "Worki", qty: 4, service: false }] });
    const second = doc({ id: 2, lines: [{ towarId: 20, symbol: "B", nazwa: "Drut", qty: 2, service: false }, { towarId: 10, symbol: "A", nazwa: "Worki", qty: 1, service: false }] });
    const s = scoreMail([line({ level: "pewne", chosen: opt(20), quantity: 2 }), line({ level: "pewne", chosen: opt(10), quantity: 5 })], [primary, second], [primary]);
    expect(s.positions.map((p) => [p.outcome, p.qtyOk])).toEqual([
      ["pewne_ok", true],
      ["pewne_ok", false],
    ]);
    expect([s.truthCount, s.truthCovered]).toEqual([1, 1]);
  });
});

describe("backtestTotals / backtestMarkdown", () => {
  it("liczy per część i źródło; raport pokazuje „Pewne błędne” i listę do przejrzenia", () => {
    const score = scoreMail(
      [line({ level: "pewne", chosen: opt(10), quantity: 4 }), line({ candidates: [opt(50)], source: "Zdjęcie: k.jpg" })],
      [doc({ lines: [{ towarId: 10, symbol: "A", nazwa: "Worki", qty: 4, service: false }] })]
    );
    const results = [
      { file: "a.eml", split: "strojenie" as const, subject: "Zam", client: "K", truthBy: "ZK z okna", truthDocs: ["ZK 1"], skipped: null, score },
      { file: "b.eml", split: "kontrola" as const, subject: "Zapytanie", client: null, truthBy: "brak", truthDocs: [], skipped: "zapytanie ofertowe", score: null },
    ];
    const t = backtestTotals(results);
    expect([t.mails, t.scored, t.positions, t.byOutcome.pewne_ok, t.byOutcome.poza_propozycjami]).toEqual([2, 1, 2, 1, 1]);
    const md = backtestMarkdown(results, { date: "2026-11-20", images: false });
    expect(md).toContain("| źródło: zdjęcie | 1 | 0 | **0** |");
    expect(md).toContain("- b.eml: zapytanie ofertowe");
    expect(md).toContain("poza_propozycjami");
  });
});

describe("clientOutcome", () => {
  it("pewny trafny / błędny, pozycja w podpowiedziach, brak prawdy", () => {
    expect(clientOutcome({ chosenKh: 5, candidateKh: [] }, 5)).toBe("pewny_ok");
    expect(clientOutcome({ chosenKh: 6, candidateKh: [] }, 5)).toBe("pewny_zly");
    expect(clientOutcome({ chosenKh: null, candidateKh: [5, 7] }, 5)).toBe("pierwszy_ok");
    expect(clientOutcome({ chosenKh: null, candidateKh: [7, 5] }, 5)).toBe("w_podpowiedziach");
    expect(clientOutcome({ chosenKh: null, candidateKh: [] }, 5)).toBe("brak");
    expect(clientOutcome({ chosenKh: 5, candidateKh: [] }, null)).toBe("nieznany");
  });
});
