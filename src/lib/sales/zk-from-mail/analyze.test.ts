import { describe, expect, it } from "vitest";
import { parseMailWithDocuments } from "./analyze";

const PO_TEXT = [
  "Zamówienie zakupu nr\tPO100001",
  "Numer NIP\t5213984106",
  "Lp.\tNazwa produktu\tNumer katalogowy\tIlość\tJ.m.\tCena jed.\tWartość netto",
  "1\tKALKA OKLUZYJNA ECOSPRAY\t238\t5,00\tSzt\t28,46\t142,30",
].join("\n");

describe("parseMailWithDocuments — wspólne dla ekranu i testu wstecznego", () => {
  it("pozycje z treści i z PDF razem; pozycja z PDF podpisana plikiem, z treści bez źródła", () => {
    const parsed = parseMailWithDocuments("Od: zakupy@klinika-wymyslona.example\n\nWorki strunowe 12x18cm kod 747 x 4", null, [
      { label: "PDF: PO100001.pdf", text: PO_TEXT },
    ]);
    expect(parsed.lines.map((l) => [l.codes?.[0], l.quantity, l.source ?? null])).toEqual([
      ["747", 4, null],
      ["238", 5, "PDF: PO100001.pdf"],
    ]);
  });

  it("NIP z PO, gdy w treści go nie ma; NIP z treści ma pierwszeństwo", () => {
    expect(parseMailWithDocuments("W załączniku zamówienie", null, [{ label: "PDF: a.pdf", text: PO_TEXT }]).nip).toBe("5213984106");
    expect(parseMailWithDocuments("NIP 6990001112\nWorki strunowe 12x18cm kod 747 x 4", null, [{ label: "PDF: a.pdf", text: PO_TEXT }]).nip).toBe("6990001112");
  });

  it("bez dokumentów = sama treść (jak wklejony mail)", () => {
    expect(parseMailWithDocuments("Oranwash L 140 ml kod 2053 x 2", undefined).lines.map((l) => l.quantity)).toEqual([2]);
  });
});
