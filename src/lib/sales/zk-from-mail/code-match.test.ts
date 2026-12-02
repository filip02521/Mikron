import { describe, expect, it } from "vitest";
import { labelMatches, nameAgrees, variantConflict } from "./code-match";
import { matchZkLine, matchZkMail, type ZkMatchDeps } from "./match";
import { parseCustomerMail } from "./parse";
import type { SubiektProduct } from "@/lib/subiekt/types";

/** Fragment katalogu z przypadków z pomiaru (19.11.2026): nazwy, symbole i kody Mikran jak w Subiekcie. */
const P = (tw_Id: number, tw_Symbol: string, tw_Nazwa: string, tw_PLU: string, tw_IdGrupa?: number): SubiektProduct =>
  ({ tw_Id, tw_Symbol, tw_Nazwa, tw_PLU, tw_PodstKodKresk: tw_PLU, tw_IdGrupa }) as SubiektProduct;

const CATALOG: SubiektProduct[] = [
  P(101, "6897", "VOCO V-Print C&B temp 500g A1", "20001", 3),
  P(104, "6898", "VOCO V-Print C&B temp 500g A2", "20002", 3),
  P(103, "2613", "Chusteczki MediWipes Plus alkoholowe,wkład/10", "6897", 4),
  P(110, "MSDHLGY-105D", "EcoPrint żywica Craftsman DLP szara 1000g", "16012", 5),
  P(160, "ANY-B", "AnyCubic EcoPrint żywica Craftsman DLP biała 1000g", "16011", 5),
  P(111, "29245003", "Renfert-Worek do Vortex Compact 3L op/5szt", "16030", 6),
  P(122, "673169", "IPS Style Ceram Pow Opaquer 870 80g A3", "12050", 7), // przed Deep Dentin: kolejność API nie może decydować
  P(120, "673243", "Ips Style Ceram Deep Dentin 20g A1", "12047", 7),
  P(121, "673245", "Ips Style Ceram Deep Dentin 20g A3", "12049", 7),
  P(130, "F53", "Frez z zielonym paskiem nr 12", "720", 9),
  P(131, "F2", "Frez z czarnym paskiem nr 7", "999", 9),
  P(132, "F44", "Frez z zielonym paskiem nr 23", "2417", 9),
  P(133, "F55", "Frez z zielonym paskiem nr 11 (15)", "1001", 9),
  P(140, "WORKI 12X18", "Worki strunowe 12x18cm", "747", 10),
  P(150, "758438", "IPS e.max ZirCAD CER/in.Prime A2 C17/5", "8441", 8),
  P(151, "R0223-00", "Lutowie ortodontyczne 1x0,5mm.krążek 10g.", "30000", 2),
  P(170, "OSTRZE 06", "Ostrze do skalpela (100szt) nr 06", "1030", 11),
  P(171, "OSTRZE 11", "Ostrze do skalpela (100szt) nr 11", "15547", 11),
  P(180, "G61-LI", "Pudełko transportowe z gąbką małe fioletowe1szt", "111", 12),
  P(181, "G61-VE", "Pudełko transportowe z gąbką małe zielone1szt", "112", 12),
  P(190, "505", "EVE Gumka Eveflex silikonowa do metalu niebies 505", "4580", 13),
  P(191, "506", "EVE Gumka Eveflex silikonowa do metalu niebies 506", "4581", 13),
  P(200, "40/0,5", "Motyl tarcza zbrojona 40/0,5 żółta", "2134", 14),
  P(202, "40/0,4", "Motyl tarcza zbrojona 40/0,4 biała", "15506", 14),
  P(201, "2134", "EVE Technik Gumka silikonowa szara 06", "13876", 15),
  P(203, "2135", "EVE Technik Gumka silikonowa niebieska 12", "13877", 15),
  P(210, "143XG 040", "Frez 204 z zielonym paskiem do gipsu", "17187", 16),
  P(211, "143XG 050", "Frez 205 z zielonym paskiem do gipsu", "17188", 16),
  P(220, "KOMP.10X10", "Kompresy niejałowe 10x10", "3001", 17),
  P(221, "WORKI 10X10", "Worki strunowe 10x10cm", "3002", 10),
  P(240, "C100650", "ORANWASH VL CF 140ML", "2050", 19), // przed „L”: kolejność API nie może decydować
  P(241, "C100660", "Oranwash L 140 ml", "2053", 19),
  P(250, "237-0100", "HD InovaPrint sep izolator do modeli 3D 100ml", "3101", 20),
  P(251, "162-801-00", "Izolator 3D do modeli (100 ml)", "3102", 20),
  // Kolejność celowo „zła”: wariant bez plusa i biała 22/0,3 przed właściwymi — kolejność API nie może decydować.
  P(260, "22/0,3 BF", "Motyl-ściernica wzmoc.ultr.22/0,3 BF biała", "4101", 21),
  P(261, "20/0,2BF", "Motyl-ściernica wzmoc.ultr.20/0,2 BF z nd fioletow", "4102", 21),
  P(262, "20/0,2+BF", "Motyl-ściernica wzmoc.ultr.20/0,2+BF z nd fioletow", "4103", 21),
  P(263, "20/0,3 BF", "Motyl-ściernica wzmoc.ultr.20/0,3 BF z nd fioletow", "4104", 21),
  P(230, "C202085", "Końcówki mieszające szare Zhermack 1szt", "2317", 18),
  P(231, "C202085 48SZT", "Końcówki mieszające szare Zhermack 48szt/op.", "2318", 18),
];

const has = (hay: string, w: string) => hay.toLowerCase().includes(w.toLowerCase());
/** Jak API Subiekta: symbol = podciąg symbolu; search = każde słowo jako podciąg nazwy, symbolu albo kodu. */
const deps: ZkMatchDeps = {
  async searchProducts({ symbol, search, pageSize }) {
    const rows = symbol
      ? CATALOG.filter((p) => has(String(p.tw_Symbol), symbol))
      : CATALOG.filter((p) => search!.split(" ").every((w) => has(`${p.tw_Nazwa} ${p.tw_Symbol} ${p.tw_PLU}`, w)));
    return rows.slice(0, pageSize);
  },
  async searchClients() {
    return [];
  },
};

const lineOf = (text: string) => parseCustomerMail(text).lines[0]!;

describe("nameAgrees / variantConflict / labelMatches", () => {
  it("wspólne słowo nazwy; synonimy z pomiaru", () => {
    expect(nameAgrees("Żywica VOCO 500g A1", "VOCO V-Print C&B temp 500g A1")).toBe(true);
    expect(nameAgrees("Żywica VOCO 500g A1", "Chusteczki MediWipes Plus alkoholowe")).toBe(false);
    expect(nameAgrees("Durolan rozcieńczalnik do lakieru 25ml", "DFS Rozpuszczalnik Durolan do lakieru 25ml")).toBe(true);
    expect(nameAgrees("", "Cokolwiek")).toBe(true);
  });

  it("konflikt wariantu: odcień, numer, kolor", () => {
    expect(variantConflict("Deep Dentin 20g A3", "Ips Style Ceram Deep Dentin 20g A1").map((t) => t.value)).toEqual(["A3"]);
    expect(variantConflict("Ostrza skalpel nr 11", "Ostrze do skalpela nr 06").map((t) => t.value)).toEqual(["11"]);
    expect(variantConflict("Pudełko z gąbką zielone", "Pudełko z gąbką małe fioletowe").map((t) => t.value)).toEqual(["green"]);
    expect(variantConflict("Kalka Ecospray zielona", "Kalka Ecospray zielona 75ml")).toEqual([]);
  });

  it("etykieta wariantu: numer bez zer, numer w nawiasie, symbol, odcień", () => {
    expect(labelMatches("6", P(1, "x", "Nożyk do wosku Falcon nr 06", "1"))).toBe(true);
    expect(labelMatches("15", P(1, "F55", "Frez z zielonym paskiem nr 11 (15)", "1"))).toBe(true);
    expect(labelMatches("505", P(1, "505", "EVE Gumka Eveflex niebies", "1"))).toBe(true);
    expect(labelMatches("A3,5", P(1, "x", "Deep Dentin 20g A3,5", "1"))).toBe(true);
    expect(labelMatches("17", P(1, "x", "Frez nr 7", "1"))).toBe(false);
  });
});

describe("matchZkLine — kod z kontrolą nazwy (przypadki z pomiaru)", () => {
  it("symbol Subiektu, a kod Mikran o tym numerze to inny towar → wybiera zgodny z nazwą", async () => {
    const m = await matchZkLine(lineOf("Żywica VOCO 500g A1\t6897\t3"), deps);
    expect(m).toMatchObject({ level: "pewne", quantity: 3, chosen: { towarId: 101 } });
  });

  it("kod wskazuje inny towar (worki → żywica) → nigdy pewne, towar z kodu na końcu", async () => {
    const m = await matchZkLine(lineOf("Worki do odkurzacza Renfert\t16012\tOp 3L po 5szt"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.reason).toMatch(/inna nazwa/);
    expect(m.candidates.at(-1)?.towarId).toBe(110);
  });

  it("kod wskazuje zupełnie inny towar (lutowie → e.max) → kandydaci z nazwy na górze", async () => {
    const m = await matchZkLine(lineOf("Lutowie ortodontyczne Leone 1x0,5mm krążek 10g\t8441\t1"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(151);
  });

  it("kod rodziny + inny odcień w tekście → rodzeństwo na górze, do sprawdzenia", async () => {
    const m = await matchZkLine(lineOf("IPS Style Ceram Deep Dentin 20g A3\t12047\tszt\t1"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(121);
    expect(m.reason).toMatch(/A3/);
  });

  it("numer i kolor z tekstu wybierają rodzeństwo: ostrze nr 11, pudełko zielone", async () => {
    expect((await matchZkLine(lineOf("Ostrza chirurgiczne - skalpel 100sztuk  nr 11\t1030\tszt\t5"), deps)).candidates[0]?.towarId).toBe(171);
    expect((await matchZkLine(lineOf("Pudełko transportowe z gąbką 150 szt  zielone\t111\top\t150"), deps)).candidates[0]?.towarId).toBe(181);
  });

  it("kod sklepu z opcją („16011-3”) + kolor z nazwy → wariant szary na górze, nigdy pewne", async () => {
    const m = await matchZkLine(lineOf("Żywica modelowa AnyCubic EcoPrint żywica DLP Craftsman 1000g szara\t16011-3\t10"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(110);
  });

  it("numer bez „nr” w nazwie towaru („Frez 204 …” vs „frez nr 205”) → rodzeństwo z 205 na górze", async () => {
    const m = await matchZkLine(lineOf("Frez kod 17187 frez nr 205 x1"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(211);
    expect(m.reason).toMatch(/nr 205/);
  });

  it("kod rodziny bez koloru i numeru w mailu → nigdy pewne, warianty do wyboru", async () => {
    const m = await matchZkLine(lineOf("EVE Technik gumki silikonowe kod 13876 x 6"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.reason).toMatch(/rodzina/);
    expect(m.candidates.map((c) => c.towarId)).toEqual(expect.arrayContaining([201, 203]));
  });

  it("rodzeństwo najbliższe nazwie z kodu pierwsze: Deep Dentin A3, nie Opaquer A3", async () => {
    const m = await matchZkLine(lineOf("IPS Style Ceram Deep Dentin 20g A3\t12047\tszt\t1"), deps);
    expect(m.candidates.map((c) => c.towarId).slice(0, 2)).toEqual([121, 122]);
  });

  it("kod z inną nazwą + odmiana („Worki” / „Worek”) → towar z nazwy na górze mimo krótszego rdzenia", async () => {
    const m = await matchZkLine(lineOf("Worki do odkurzacza Renfert\t16012\tOp 3L po 5szt"), deps);
    expect(m.candidates[0]?.towarId).toBe(111);
  });

  it("miara wzięta za symbol („10x10”) nie wypycha towaru z nazwy", async () => {
    const m = await matchZkLine(lineOf("Worki strunowe 10x10 cm\t200\tszt (2 op)"), deps);
    expect(m).toMatchObject({ level: "do_sprawdzenia", quantity: 200 });
    expect(m.candidates[0]?.towarId).toBe(221);
    expect(m.reason).toMatch(/po nazwie/);
  });

  it("inne opakowanie w mailu (48 szt. vs 1 szt.) → rodzeństwo z 48 szt. na górze; szukane słowami z polskimi znakami", async () => {
    const m = await matchZkLine(lineOf("Końcówki mieszające szare Small Zhermack kod 2317 1x opakowanie 48szt"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(231);
    expect(m.reason).toMatch(/opakowanie 48 szt\./);
  });

  it("kod sklepu z opcją, kolor w nazwie zgodny z towarem z kodu → ten wariant na górze, nie rodzeństwo", async () => {
    const m = await matchZkLine(lineOf("ANYCUBIC ECOPRINT ŻYWICA DLP CRAFTSMAN 1000G BIAŁY\t16011-1\t11"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.candidates[0]?.towarId).toBe(160);
  });

  it("po nazwie: przy remisie słów wyżej towar bez dodatkowych słów („Oranwash L 140 ml”, nie „VL CF”)", async () => {
    const m = await matchZkLine(lineOf("Oranwash L 140ml x 2"), deps);
    expect(m.candidates[0]?.towarId).toBe(241);
    // Te same słowa w obu nazwach — wygrywa nazwa bez obcych słów („HD InovaPrint sep”).
    expect((await matchZkLine(lineOf("Izolator do modeli 3D 100ml 3 szt"), deps)).candidates[0]?.towarId).toBe(251);
  });

  it("wymiar z przecinkiem („20/0,3”) i wariant z plusem („BF+”) wybierają właściwą ściernicę", async () => {
    expect((await matchZkLine(lineOf("Ściernica 20/0,2 BF+ Fiolet\t\t2 opakowania (po 20szt)"), deps)).candidates[0]?.towarId).toBe(262);
    expect((await matchZkLine(lineOf("Ściernica 20/0,3 BF+ Biała\t\t2 opakowania (po 20szt)"), deps)).candidates[0]?.towarId).toBe(263);
  });

  it("kod zgodny z nazwą, bez sprzecznego wariantu → pewne", async () => {
    const m = await matchZkLine(lineOf("Worki strunowe 12x18cm kod 747  x 4 opakowowania"), deps);
    expect(m).toMatchObject({ level: "pewne", quantity: 4, chosen: { towarId: 140 } });
  });
});

describe("matchZkMail — warianty jako osobne pozycje", () => {
  it("„Frezy kod 720 / Kształt: 7 x1 / 23x1” — każdy kształt to pozycja z rodzeństwem na górze", async () => {
    const res = await matchZkMail(parseCustomerMail("Frezy z węglika spiekanego kod 720\nKształt: 7 x1\n23 x1"), deps);
    expect(res.lines.map((l) => [l.quantity, l.candidates[0]?.towarId ?? l.chosen?.towarId])).toEqual([
      [1, 131],
      [1, 132],
    ]);
    expect(res.lines.every((l) => l.level === "do_sprawdzenia")).toBe(true);
  });

  it("„4580:” + „505 - 2szt, 506 - 3szt” — wariant zgodny z towarem z kodu jest pewny, drugi do sprawdzenia", async () => {
    const res = await matchZkMail(parseCustomerMail("4580:\n505 - 2szt, 506 - 3szt"), deps);
    expect(res.lines.map((l) => [l.level, l.quantity, l.chosen?.towarId ?? l.candidates[0]?.towarId])).toEqual([
      ["pewne", 2, 190],
      ["do_sprawdzenia", 3, 191],
    ]);
  });

  it("„po 10 szt z każdego koloru” → wszystkie kolory rodziny po 10, do potwierdzenia", async () => {
    const res = await matchZkMail(parseCustomerMail("MOTYL tarcza zbrojona śr. 40mm po 10 szt z każdego koloru 2134"), deps);
    expect(res.lines.map((l) => [l.quantity, l.candidates[0]?.towarId])).toEqual([
      [10, 200],
      [10, 202],
    ]);
    expect(res.lines.every((l) => l.level === "do_sprawdzenia")).toBe(true);
  });
});
