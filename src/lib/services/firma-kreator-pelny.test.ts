import { describe, expect, it, vi } from "vitest";

const { zk, docs } = vi.hoisted(() => ({ zk: vi.fn(), docs: vi.fn() }));
vi.mock("@/lib/subiekt/api", () => ({ fetchSubiektZdEstimateZkPage: zk, fetchSubiektProductSalesDocs: docs }));
vi.mock("@/lib/db/pool", () => ({ query: vi.fn() }));
vi.mock("@/lib/stock-watch/data", () => ({ listZdPurchaseLinesForTw: vi.fn() }));

import { computeZdPackOrderQty } from "@/lib/orders/zd-estimate-packaging";
import type { ManualZdEstimateLine } from "@/lib/orders/zd-estimate-manual";
import { parseFirmaParams } from "@/lib/services/firma-params";
import { kroki, numerObliczenia, partia, PARTIA_MAX, pozycjaSilnika, rezerwacjeTowarow, sprzedazDokumentow, udzialySprzedazy, type PelnaPozycja } from "@/lib/services/firma-kreator-pelny";

const poz = (n: number): PelnaPozycja[] => Array.from({ length: n }, (_, i) => ({ twId: i + 1, symbol: `TEST-${i + 1}`, nazwa: "Towar testowy", naLiscie: i % 3 === 0 }));
const arkusz = (n: number) => ({ obliczenie: "a".repeat(16), naglowek: { kompletnosc: {} }, pozycje: poz(n) });
const p = (x: string) => parseFirmaParams(new URLSearchParams(x));

describe("kreator_pelny: partie", () => {
  it.each([0, 1, 20, 21, 40, 41, 61, 200, 201])("%i pozycji: suma partii to każdy towar dokładnie raz", (n) => {
    const a = arkusz(n);
    const first = partia(a, p("limit=200")) as { stron: number; razem: number; wszystkieTwId: number[]; pozycje: PelnaPozycja[] };
    const all = [...first.pozycje];
    for (let s = 2; s <= first.stron; s++) all.push(...(partia(a, p(`limit=200&strona=${s}&obliczenie=${a.obliczenie}`)) as typeof first).pozycje);
    expect(first.pozycje.length).toBeLessThanOrEqual(PARTIA_MAX);
    expect(first.razem).toBe(n);
    expect(all.map((x) => x.twId)).toEqual(first.wszystkieTwId);
    expect(new Set(all.map((x) => x.twId)).size).toBe(n);
  });
  it("partia z innego obliczenia mówi o tym wprost i nie oddaje pozycji", () => {
    const w = partia(arkusz(50), p(`strona=2&obliczenie=${"b".repeat(16)}`));
    expect(w).toMatchObject({ stan: "nowe obliczenie", obliczenie: "a".repeat(16) });
    expect(w).not.toHaveProperty("pozycje");
  });
  it("filtr po numerach jest dokładny i nazywa numery, których nie ma", () => {
    expect(partia(arkusz(30), p("tw=1,12,999"))).toMatchObject({ razem: 2, nieznaneTwId: [999], pozycje: [{ twId: 1 }, { twId: 12 }] });
  });
  it("numer obliczenia zmienia się z każdą zmianą pozycji", () => {
    expect(numerObliczenia("d", "t", poz(3))).toBe(numerObliczenia("d", "t", poz(3)));
    expect(numerObliczenia("d", "t", poz(3))).not.toBe(numerObliczenia("d", "t", [{ ...poz(1)[0]!, naLiscie: false }, ...poz(3).slice(1)]));
  });
  it("dziwne parametry nie psują odczytu", () => {
    expect(p("strona=-3&obliczenie=x&tw=0,-1,abc,7,7,99999999999")).toMatchObject({ strona: 1, obliczenie: "", tw: [7] });
  });
});

describe("kreator_pelny: sprzedaż i rezerwacje", () => {
  it("udział największego dokumentu i największego odbiorcy to dwie liczby", () => {
    const d = (dokId: number, khId: number, qty: number) => ({ dokId, khId, qty });
    expect(udzialySprzedazy([d(1, 5, 10), d(2, 5, 30), d(3, 6, 60), d(4, 7, -8)])).toEqual({ sztuk: 100, dokumentow: 3, odbiorcow: 2, najwiekszyDokument: 0.6, najwiekszyOdbiorca: 0.6, zwroty: 8 });
    expect(udzialySprzedazy([d(1, 5, 50), d(2, 5, 40), d(3, 6, 10)])).toMatchObject({ najwiekszyDokument: 0.5, najwiekszyOdbiorca: 0.9 });
    expect(udzialySprzedazy([])).toBeNull();
  });
  it("nieudany odczyt jednego towaru zostaje błędem, a nie zerem", async () => {
    docs.mockResolvedValueOnce({ rows: [], truncated: true }).mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce({ rows: [], truncated: false });
    expect([...(await sprzedazDokumentow([1, 2, 3], { dataOd: "2027-01-01", dataDo: "2027-01-30" }))]).toEqual([[1, "blad"], [2, "blad"], [3, null]]);
  });
  it("pyta o zamówienia Z rezerwacją i oddaje tylko je", async () => {
    zk.mockResolvedValueOnce({ data: { pozycje: [{ dok_NrPelny: "ZK 1/M/01/2027", dok_Status: 7, ob_Ilosc: 6, dok_OdbiorcaId: 11, dok_DataWyst: "2027-01-02T00:00:00" }, { dok_NrPelny: "ZK 2/M/01/2027", dok_Status: 6, ob_Ilosc: 9 }] }, pagination: { totalPages: 1 } });
    expect((await rezerwacjeTowarow([4])).get(4)).toEqual([{ zk: "ZK 1/M/01/2027", data: "2027-01-02", sztuk: 6, odbiorcaId: 11 }]);
    expect(zk).toHaveBeenCalledWith(expect.objectContaining({ towarId: 4, tylkoBezRez: false }));
  });
});

describe("kreator_pelny: ilość i pola silnika", () => {
  const pack = (upp: number, mode: "packages" | "pieces_multiple", multiple: number | null = null) => ({ unitsPerPackage: upp, packageLabel: "karton", documentUnitMode: mode, orderMultiple: multiple }) as never;
  it("jeden krok to karton, paczka sztuk albo pełna paleta", () => {
    expect(kroki(computeZdPackOrderQty(13, 12, "karton", "packages", null), pack(12, "packages"))).toEqual({ krokZd: 1, krokSztuk: 12 });
    expect(kroki(computeZdPackOrderQty(13, 12, "karton", "pieces_multiple", null), pack(12, "pieces_multiple"))).toEqual({ krokZd: 12, krokSztuk: 12 });
    expect(kroki(computeZdPackOrderQty(36, 12, "karton", "packages", 4), pack(12, "packages", 4))).toEqual({ krokZd: 4, krokSztuk: 48 });
    expect(kroki(null, null)).toEqual({ krokZd: 1, krokSztuk: 1 });
  });
  it("brak pola w silniku to null, a zero zostaje zerem", () => {
    const line = { tw_Id: 1, sprzedazOkres: 0, sprzedazDziennie: 0, wzNiepowiazaneOkres: 0, celZapasu: 0, celZapasuTracked: 0, salesTrackDelta: 0, salesTrackReasons: [], salesTrackConfidence: 0, salesTrackQtyReview: false, salesTrackHeldExtraQty: 0, salesTrackAllowedExtraQty: 0 } as unknown as ManualZdEstimateLine;
    const w = pozycjaSilnika(line);
    expect(w.popyt).toMatchObject({ sprzedazWOknie: 0, surowaDziennie: 0, okna30dni: null, rodzaj: null, dniBrakuWOknie: null });
    expect(w.cel).toMatchObject({ poKorektach: 0, zmiana: 0 });
    expect(w.para).toBeNull();
  });
});
