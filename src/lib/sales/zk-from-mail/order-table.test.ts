import { describe, expect, it } from "vitest";
import { htmlTableRows, htmlToBlockText, stripTags, tableRowToLine, textTableCells } from "./order-table";
import { latinLookalikes, parseCustomerMail } from "./parse";

const row = (cells: string[]) => tableRowToLine(cells)!;

describe("tableRowToLine — wiersze tabel z pomiaru", () => {
  it("nazwa · kod · jednostka · ilość (system zakupowy klienta)", () => {
    const got = row(["Block Out Resin żywica blokująca 1,2ml 1sztuka", "1943", "SZ", "3"]);
    expect([got.quantity, got.codes[0], got.unit]).toEqual([3, "1943", "szt"]);
  });

  it("dostawca · nazwa · kod · ilość — kolumna „MIKRAN” pominięta", () => {
    const got = row(["MIKRAN", "Wiertło z węglika szczelinowiec stożkowy na prostnicę 1 sztuka -33/009", "16979", "8"]);
    expect([got.quantity, got.codes[0]]).toEqual([8, "16979"]);
  });

  it("ilość z opakowaniem: „1 opakowanie (5szt)”, „2 opakowania (po 20szt)”, „Op 3L po 5szt”", () => {
    expect(row(["Folie do Elegoo Saturn 4 Ultra 16K", "17894", "1 opakowanie (5szt)"]).quantity).toBe(1);
    expect(row(["Ściernica 20/0,2 BF+ Fiolet", "", "2 opakowania (po 20szt)"]).quantity).toBe(2);
    expect(row(["Worki do odkurzacza Renfert", "16012", "Op 3L po 5szt"]).quantity).toBe(1);
  });

  it("kod sklepu z opcją zostaje w całości: „16011-3”", () => {
    expect(row(["Żywica modelowa AnyCubic EcoPrint żywica DLP Craftsman 1000g szara", "16011-3", "10"]).codes[0]).toBe("16011-3");
  });

  it("kilka odcieni z ilością równą ich liczbie = po 1 szt. każdego", () => {
    const got = row(["IPS Style Ceram Paste Opaquer 5g a3,b1,d2", "14420", "szt", "3"]);
    expect(got.variants).toEqual([
      { label: "A3", quantity: 1 },
      { label: "B1", quantity: 1 },
      { label: "D2", quantity: 1 },
    ]);
    expect(got.quantity).toBeNull();
  });

  it("nagłówek i stopka nie są pozycjami", () => {
    expect(tableRowToLine(["Nazwa produktu", "Oznaczenie", "Ilość"])).toBeNull();
    expect(tableRowToLine(["NAZWA", "KOD:", "ILOŚĆ:"])).toBeNull();
    expect(tableRowToLine(["Pozdrawiam", ""])).toBeNull();
  });
});

describe("textTableCells", () => {
  it("tabulatory albo co najmniej 3 spacje", () => {
    expect(textTableCells("Worki strunowe 10x10 cm\t200\tszt (2 op)")).toEqual(["Worki strunowe 10x10 cm", "200", "szt (2 op)"]);
    expect(textTableCells("MIKRAN          Spawarka punktowa Mestra          12913          1")).toEqual(["MIKRAN", "Spawarka punktowa Mestra", "12913", "1"]);
    expect(textTableCells("Worki strunowe 7x10cm kod 1447 x 4")).toBeNull();
  });
});

const HTML_WITH_OLD_ORDER = `
<div>Poniżej zamówienie</div>
<table><tr><td>MIKRAN</td><td>Drut remanium 0,7mm okragły 165m</td><td>4556</td><td>3</td></tr>
<tr><td>MIKRAN</td><td>Poliresin 2kg</td><td>5569</td><td>1</td></tr></table>
<p><b>Od:</b> Pracownia Wymyślona &lt;lab@pracownia-wymyslona.example&gt;<br><b>Wysłano:</b> Czwartek, 27 Sierpień 2026</p>
<table><tr><td>MIKRAN</td><td>Drut remanium 0,7mm okragły 165m</td><td>4556</td><td>1</td></tr>
<tr><td>MIKRAN</td><td>Drut remanium 0,6mm okrągły 40m</td><td>476</td><td>1</td></tr></table>`;

/** Wątek z Outlooka: nowe zamówienie, potem cytat poprzedniego (nadawca jako link, nagłówki pogrubione). Dane zmyślone. */
const OUTLOOK_THREAD = `
<p>Zamówienie na październik:</p>
<table><tr><td>MIKRAN</td><td>Oranwash L 140 ml</td><td>2053</td><td>2</td></tr>
<tr><td>MIKRAN</td><td>Poliresin 2kg</td><td>5569</td><td>1</td></tr></table>
<div><p class=MsoNormal><b><span>Od:</span></b><span> Jan Testowy &lt;<a href="mailto:jan@pracownia-wymyslona.example">jan@pracownia-wymyslona.example</a>&gt;<br><b>Wysłano:</b> Czwartek, 27 Sierpień 2026 11:57<br><b>Do:</b> Biuro<br><b>Temat:</b> Zamówienie wrzesień</span></p></div>
<table><tr><td>MIKRAN</td><td>Drut remanium 0,6mm okrągły 40m</td><td>476</td><td>1</td></tr>
<tr><td>MIKRAN</td><td>Erkoskin 50ml</td><td>4068</td><td>1</td></tr></table>`;

describe("htmlTableRows", () => {
  it("cytat z Outlooka z nadawcą jako linkiem ucina starsze zamówienie", () => {
    const rows = htmlTableRows(OUTLOOK_THREAD).map((r) => tableRowToLine(r)).filter(Boolean);
    expect(rows.map((r) => r!.codes[0])).toEqual(["2053", "5569"]);
  });

  it("bierze tabelę z najnowszej wiadomości, nie zacytowane zamówienie sprzed miesiąca", () => {
    const rows = htmlTableRows(HTML_WITH_OLD_ORDER).map((r) => tableRowToLine(r)).filter(Boolean);
    expect(rows.map((r) => [r!.codes[0], r!.quantity])).toEqual([
      ["4556", 3],
      ["5569", 1],
    ]);
  });
});

describe("parseCustomerMail — cały mail", () => {
  it("tabela z HTML zamiast komórek rozsypanych po liniach tekstu", () => {
    const text = "Poniżej zamówienie\nMIKRAN\n\t\nDrut remanium 0,7mm okragły 165m\n\t\n4556\n\t\n3\n\nMIKRAN\n\t\nPoliresin 2kg\n\t\n5569\n\t\n1";
    const parsed = parseCustomerMail(text, { html: HTML_WITH_OLD_ORDER });
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, l.fromTable])).toEqual([
      ["4556", 3, true],
      ["5569", 1, true],
    ]);
  });

  it("zacytowane starsze zamówienie (Od: … Wysłano: …) nie wchodzi do pozycji", () => {
    const parsed = parseCustomerMail(
      "Oranwash L 140 ml kod 2053 x 2\n\nOd: Pracownia <lab@pracownia-wymyslona.example>\nWysłano: Czwartek\nOranwash L 140 ml kod 2053 x 5"
    );
    expect(parsed.lines.map((l) => l.quantity)).toEqual([2]);
  });

  it("warianty w kolejnych liniach i rodzina „4580:” z wariantami pod spodem", () => {
    const parsed = parseCustomerMail(
      "Frezy z węglika spiekanego kod 720\nKształt: 7 x1\n15 x2\n39 x1\n4580:\n505 - 2szt, 506 - 3szt, 507 - 1szt\nOranwash L 140 ml kod 2053 x 2"
    );
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, (l.variants ?? []).map((v) => `${v.label}:${v.quantity}`)])).toEqual([
      ["720", null, ["7:1", "15:2", "39:1"]],
      ["4580", null, ["505:2", "506:3", "507:1"]],
      ["2053", 2, []],
    ]);
  });

  it("NIP zapisany z cyrylicznym „Р”", () => {
    expect(latinLookalikes("NIР")).toBe("NIP");
    expect(parseCustomerMail("NIР PL5213984106\nWorki strunowe 10x10 cm\t200\tszt (2 op)").nip).toBe("5213984106");
  });
});

/** Zamówienie z listy linków do sklepu (jeden blok na pozycję), wersja tekstowa łamana co 76 znaków. Dane zmyślone, towary z katalogu. */
const SHOP_LINKS_HTML = `<div dir="ltr">
<h1><a title="Protetyka" href="https://mikran.pl/pl/id2573/Lutowie-uniwersalne">Lutowie uniwersalne w krążku 700 °C 10g Dentaurum</a> x3 2573</h1>
<h1><a href="https://mikran.pl/pl/id548/Sruba-zawiasowa">Śruba zawiasowa dolna według Müllera</a> 548 x5 </h1>
<h1><a href="https://mikran.pl/pl/id340/Vertex-Orthoplast">Vertex Orthoplast płyny koloryzujace 250ml</a> 904 340</h1>
<p><a href="https://mikran.pl/pl/id13592/IPS-e-max-CAD">IPS e.max CAD for CEREC/inLab MO C14/5sztuk</a> x 2</p>
<p><a href="https://mikran.pl/pl/id13592/IPS-e-max-CAD">IPS e.max CAD for CEREC/inLab MO C14/5sztuk</a> MO1 113592</p>
<p><a href="https://mikran.pl/pl/id340/Vertex-Orthoplast">Vertex Orthoplast płyny koloryzujace 250ml</a> x 1</p>
</div>`;
const SHOP_LINKS_TEXT = [
  "Lutowie uniwersalne w krążku 700 °C 10g Dentaurum",
  "<https://mikran.pl/pl/id2573/Lutowie-uniwersalne>",
  "x3 2573 Śruba zawiasowa dolna według Müllera",
  "<https://mikran.pl/pl/id548/Sruba-zawiasowa> 548",
  " x5  Vertex",
  "Orthoplast płyny koloryzujace 250ml",
].join("\n");

describe("stripTags", () => {
  it("zdejmuje znaczniki, także sklejone i niedomknięte; tekst między nimi zostaje", () => {
    expect(stripTags("Gips <b>2</b> worki", "")).toBe("Gips 2 worki");
    expect(stripTags("a<b>c", " ")).toBe("a c");
    expect(stripTags("Wosk <<script>x3", "")).toBe("Wosk x3");
    expect(stripTags("Wosk x3 <script", "")).toBe("Wosk x3 ");
  });
});

describe("htmlToBlockText — pozycje z bloków HTML zamiast łamanego tekstu", () => {
  it("script/style/head wycięte z treścią, także zagnieżdżone i niedomknięte; <header> zostaje", () => {
    expect(htmlToBlockText("<style>p{}</style><p>Gips 2 worki</p>")).toBe("Gips 2 worki");
    expect(htmlToBlockText("<p>Wosk x3</p><scr<script>x</script>ipt>alert(1)</script>")).not.toMatch(/<|script/i);
    expect(htmlToBlockText("<p>Wosk x3</p><script>alert(1)")).toBe("Wosk x3");
    expect(htmlToBlockText("<header>Zamówienie 14.11</header><p>Gips 2 worki</p>").split("\n").filter(Boolean)).toEqual(["Zamówienie 14.11", "Gips 2 worki"]);
  });

  it("niedomknięty znacznik nie zostawia w tekście nawiasu ostrego", () => {
    expect(htmlToBlockText("<p>Gips 2 worki</p>Wosk x3 <script")).not.toMatch(/[<>]/);
  });

  it("jedna linia na blok; kod z linku sklepu dopisany tylko, gdy go nie ma w linii", () => {
    expect(htmlToBlockText(SHOP_LINKS_HTML).split("\n").filter(Boolean)).toEqual([
      "Lutowie uniwersalne w krążku 700 °C 10g Dentaurum x3 2573",
      "Śruba zawiasowa dolna według Müllera 548 x5",
      "Vertex Orthoplast płyny koloryzujace 250ml 904 340",
      "IPS e.max CAD for CEREC/inLab MO C14/5sztuk kod 13592 x 2",
      // Link do rodziny (MO 0), w linii kod wariantu MO1 — kodu z linku nie dopisujemy.
      "IPS e.max CAD for CEREC/inLab MO C14/5sztuk MO1 113592",
      // „250ml” to pojemność, nie kod — kod z linku dopisany.
      "Vertex Orthoplast płyny koloryzujace 250ml kod 340 x 1",
    ]);
  });

  it("parseCustomerMail z HTML bez tabeli: każda pozycja z właściwym kodem, ilością i wariantem", () => {
    const parsed = parseCustomerMail(SHOP_LINKS_TEXT, { html: SHOP_LINKS_HTML });
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, (l.variants ?? []).map((v) => v.label)])).toEqual([
      ["2573", 3, []],
      ["548", 5, []],
      ["340", null, ["904"]],
      ["13592", 2, []],
      ["113592", null, []],
      ["340", 1, []],
    ]);
  });
});
