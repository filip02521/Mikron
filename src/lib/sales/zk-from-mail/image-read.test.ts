import { describe, expect, it } from "vitest";
import { imageLinesToMailLines, parseOrderImageExtraction } from "./image-read";
import { matchZkMail, type ZkMatchDeps } from "./match";
import type { SubiektProduct } from "@/lib/subiekt/types";

const CATALOG = [
  { tw_Id: 1, tw_Symbol: "WORKI 12X18", tw_Nazwa: "Worki strunowe 12x18cm", tw_PLU: "747", tw_PodstKodKresk: "747" },
  { tw_Id: 2, tw_Symbol: "C100660", tw_Nazwa: "Oranwash L 140 ml", tw_PLU: "2053", tw_PodstKodKresk: "2053" },
] as SubiektProduct[];
const deps: ZkMatchDeps = {
  async searchProducts({ symbol, search, pageSize }) {
    const has = (h: string, w: string) => h.toLowerCase().includes(w.toLowerCase());
    return (symbol
      ? CATALOG.filter((p) => has(String(p.tw_Symbol), symbol))
      : CATALOG.filter((p) => search!.split(" ").every((w) => has(`${p.tw_Nazwa} ${p.tw_Symbol} ${p.tw_PLU}`, w)))
    ).slice(0, pageSize);
  },
  async searchClients() {
    return [];
  },
};

describe("parseOrderImageExtraction", () => {
  it("bierze tekst, kod, ilość i jednostkę; zła ilość = brak, puste linie odpada", () => {
    expect(
      parseOrderImageExtraction({
        lines: [
          { text: "Worki strunowe 12x18 kod 747 - 4 op", name: "Worki strunowe 12x18", code: "747", quantity: 4, unit: "OP" },
          { text: "Oranwash ??", name: "Oranwash", code: "", quantity: 0 },
          { text: "", name: "" },
          "śmieci",
        ],
      })
    ).toEqual([
      { text: "Worki strunowe 12x18 kod 747 - 4 op", name: "Worki strunowe 12x18", code: "747", quantity: 4, unit: "op" },
      { text: "Oranwash ??", name: "Oranwash", code: "", quantity: null, unit: "" },
    ]);
    expect(parseOrderImageExtraction(null)).toEqual([]);
  });
});

describe("zdjęcie → pozycje", () => {
  it("pozycja ze zdjęcia nigdy nie jest „pewne”, nawet gdy kod zgadza się z nazwą; zostaje źródło", async () => {
    const lines = imageLinesToMailLines(
      [
        { text: "Worki strunowe 12x18 REF 747 x4", name: "Worki strunowe 12x18", code: "REF 747", quantity: 4, unit: "op" },
        { text: "Oranwash L 140 ml", name: "Oranwash L 140 ml", code: "", quantity: null, unit: "" },
      ],
      "Zdjęcie: kartka.jpg"
    );
    expect(lines[0]).toMatchObject({ codes: ["747"], quantity: 4, fromImage: true, source: "Zdjęcie: kartka.jpg" });
    const res = await matchZkMail({ senderEmail: null, onlyOwnSender: false, nip: null, lines }, deps);
    expect(res.lines.map((l) => [l.level, l.candidates[0]?.towarId, l.quantity, l.source])).toEqual([
      ["do_sprawdzenia", 1, 4, "Zdjęcie: kartka.jpg"],
      ["do_sprawdzenia", 2, null, "Zdjęcie: kartka.jpg"],
    ]);
    expect(res.lines[0]!.reason).toMatch(/ze zdjęcia/);
  });
});
