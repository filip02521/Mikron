import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { parseCustomerMail } from "./parse";
import { pdfItemsToLines, pdfOrderText } from "./pdf-text";

/** PO jak z systemu zakupowego sieci klinik (pomiar II): Lp., nazwa, numer katalogowy, ilość, j.m., cena, wartość. Firma zmyślona. */
async function purchaseOrderPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const text = (s: string, x: number, y: number, size = 9) => page.drawText(s, { x, y, size, font });
  text("ZAMOWIENIE NR PO/2026/11/0042", 40, 800, 14);
  text("Zamawiajacy: Klinika Wymyslona Sp. z o.o., NIP 5213984106", 40, 780);
  const cols = [40, 70, 300, 400, 450, 490, 540];
  ["Lp.", "Nazwa", "Numer katalogowy", "Ilosc", "j.m.", "Cena netto", "Wartosc"].forEach((h, i) => text(h, cols[i]!, 740));
  const rows = [
    ["1", "Worki strunowe 12x18cm", "747", "4", "op", "12,50", "50,00"],
    ["2", "Oranwash L 140 ml", "2053", "2", "szt", "38,90", "77,80"],
    ["3", "Drut Remanium 0,7mm okragly 30m", "706", "1", "szt", "64,00", "64,00"],
  ];
  rows.forEach((r, j) => r.forEach((c, i) => text(c, cols[i]!, 720 - j * 16)));
  text("Razem netto: 191,80 PLN", 400, 650);
  return doc.save();
}

describe("pdfItemsToLines", () => {
  it("fragmenty w jednej linii: bliskie łączy spacją, szeroka przerwa = kolumna", () => {
    const it = (str: string, x: number, y: number) => ({ str, x, y, width: str.length * 5, fontSize: 10 });
    expect(pdfItemsToLines([it("Worki", 40, 700), it("strunowe", 70, 700), it("747", 300, 700.5), it("4", 400, 700), it("Nagłówek", 40, 750)])).toEqual([
      "Nagłówek",
      "Worki strunowe\t747\t4",
    ]);
  });
});

/**
 * Układ PO z systemu zakupowego sieci klinik (pomiar II, 20.11.2026, 3 dokumenty): nagłówek na trzech piętrach,
 * pusta kolumna „Kod kreskowy”, nazwa zawinięta na kolejne linie obok e-maila osoby zamawiającej, data dostawy ISO,
 * cena i VAT po ilości. Nazwy towarów z katalogu, reszta zmyślona.
 */
function clinicPoItems() {
  const it = (str: string, x: number, y: number, size = 7) => ({ str, x, y, width: str.length * size * 0.5, fontSize: size });
  const X = { lp: 20, poz: 55, name: 100, kat: 190, ean: 235, date: 285, qty: 330, jm: 365, cena: 390, netto: 430, stawka: 470, kwota: 505, brutto: 540 };
  return [
    it("Zamówienie zakupu nr", 20, 800, 10), it("PO100001", 150, 800, 10),
    it("Numer NIP", 20, 780), it("5213984106", 90, 780),
    it("Numer", X.lp, 700), it("Numer", X.poz, 700), it("Numer", X.kat, 700), it("Wartość", X.netto, 700), it("Stawka", X.stawka, 700), it("Kwota", X.kwota, 700), it("Wartość", X.brutto, 700),
    it("Nazwa produktu", X.name, 692), it("Kod kreskowy", X.ean, 692), it("data", X.date, 692), it("Ilość", X.qty, 692), it("J.m.", X.jm, 692), it("Cena jed.", X.cena, 692),
    it("wiersza", X.lp, 684), it("pozycji", X.poz, 684), it("katalogowy", X.kat, 684), it("netto", X.netto, 684), it("VAT", X.stawka, 684), it("VAT", X.kwota, 684), it("brutto", X.brutto, 684),
    it("1", X.lp, 660), it("D000001", X.poz, 660), it("KALKA OKLUZYJNA", X.name, 660), it("238", X.kat, 660), it("2026-10-30", X.date, 660), it("5,00", X.qty, 660), it("Szt", X.jm, 660), it("28,46", X.cena, 660), it("142,30", X.netto, 660), it("23% ZW", X.stawka, 660), it("32,73", X.kwota, 660), it("175,03", X.brutto, 660),
    it("ECOSPRAY", X.name, 652), it("Email zamowienia@klinika-wymyslona.example", 300, 652),
    it("ZIELONA 75ML 238", X.name, 644),
    it("2", X.lp, 620), it("D000002", X.poz, 620), it("ANYCUBIC", X.name, 620), it("16011-1", X.kat, 620), it("2026-10-30", X.date, 620), it("11,00", X.qty, 620), it("Szt", X.jm, 620), it("80,49", X.cena, 620), it("885,39", X.netto, 620), it("23% ZW", X.stawka, 620), it("203,64", X.kwota, 620), it("1 089,03", X.brutto, 620),
    it("ECOPRINT ŻYWICA", X.name, 612),
    it("1000G BIAŁY", X.name, 604),
    it("Waluta", 20, 560), it("Suma netto", 90, 560), it("Podatek", 160, 560), it("Suma brutto", 230, 560),
    it("PLN", 20, 552), it("1 027,69", 90, 552), it("236,37", 160, 552), it("1 264,06", 230, 552),
  ];
}

describe("PO z systemu zakupowego (układ z pomiaru II)", () => {
  it("nagłówek z trzech pięter składa się w jeden wiersz kolumn", () => {
    const lines = pdfItemsToLines(clinicPoItems());
    expect(lines).toContain(
      "Numer wiersza\tNumer pozycji\tNazwa produktu\tNumer katalogowy\tKod kreskowy\tdata\tIlość\tJ.m.\tCena jed.\tWartość netto\tStawka VAT\tKwota VAT\tWartość brutto"
    );
  });

  it("pozycje: numer katalogowy = kod, ilość z kolumny Ilość, pełna nazwa z zawiniętych linii; nic spoza tabeli", () => {
    const parsed = parseCustomerMail(pdfItemsToLines(clinicPoItems()).join("\n"), { document: true });
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, l.unit, l.name])).toEqual([
      ["238", 5, "szt", "KALKA OKLUZYJNA ECOSPRAY ZIELONA 75ML"],
      ["16011-1", 11, "szt", "ANYCUBIC ECOPRINT ŻYWICA 1000G BIAŁY"],
    ]);
    expect(parsed.nip).toBe("5213984106");
  });
});

describe("pdfOrderText → parseCustomerMail (PO z PDF)", () => {
  it("wiersz = pozycja z kodem i ilością; Lp., cena i wartość nie wchodzą jako kod ani ilość; NIP z dokumentu", async () => {
    const text = await pdfOrderText(await purchaseOrderPdf());
    expect(text).toContain("Worki strunowe 12x18cm\t747\t4\top");
    const parsed = parseCustomerMail(text!, { document: true });
    // Bez flagi dokumentu numer zamówienia i linia z NIP-em wyglądają na pozycje — stąd flaga dla PDF.
    expect(parseCustomerMail(text!).lines.length).toBeGreaterThan(3);
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, l.unit])).toEqual([
      ["747", 4, "op"],
      ["2053", 2, "szt"],
      ["706", 1, "szt"],
    ]);
    expect(parsed.nip).toBe("5213984106");
  });

  it("uszkodzony plik → null, bez wyjątku", async () => {
    expect(await pdfOrderText(new TextEncoder().encode("to nie jest PDF"))).toBeNull();
  });
});
