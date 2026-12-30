import { describe, expect, it, vi } from "vitest";

const { zk, docs, zakupy } = vi.hoisted(() => ({ zk: vi.fn(), docs: vi.fn(), zakupy: vi.fn() }));
vi.mock("@/lib/subiekt/api", () => ({ fetchSubiektZdEstimateZkPage: zk, fetchSubiektProductSalesDocs: docs }));
vi.mock("@/lib/db/pool", () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));
vi.mock("@/lib/stock-watch/data", () => ({ listZdPurchaseLinesForTw: zakupy }));

import { query } from "@/lib/db/pool";
import { computeZdPackOrderQty } from "@/lib/orders/zd-estimate-packaging";
import type { ManualZdEstimateLine } from "@/lib/orders/zd-estimate-manual";
import { parseFirmaParams } from "@/lib/services/firma-params";
import { czasLinii, daneTowarow, kroki, numerObliczenia, numerOdczytu, partia, PARTIA_MAX, pozycjaSilnika, prosbaDoPlanu, rezerwacjeTowarow, sprzedazDokumentow, teSameProsby, udzialySprzedazy, ZAKUPY_MAX, type PelnaPozycja } from "@/lib/services/firma-kreator-pelny";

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
    expect(p("strona=-3&obliczenie=X&tw=7, 7,8")).toMatchObject({ strona: 1, obliczenie: "x", tw: [7, 8] });
    expect(p("tw=")).toMatchObject({ tw: [] });
  });
  it("zły filtr nie oddaje całego zakresu ani uciętej listy", () => {
    for (const zly of ["tw=abc", "tw=1,x", "tw=0", "tw=-1", "tw=1,,2", "tw=99999999999", `tw=${Array.from({ length: 501 }, (_, i) => i + 1).join(",")}`]) {
      const w = partia(arkusz(30), p(zly));
      expect(w).toMatchObject({ stan: "zły filtr" });
      expect(w).not.toHaveProperty("pozycje");
    }
    expect(partia(arkusz(300), p(`tw=${Array.from({ length: 201 }, (_, i) => i + 1).join(",")}`))).toMatchObject({ razem: 201, nieznaneTwId: [] });
  });
  it("dalsza partia bez numeru albo ze złym numerem nie przechodzi", () => {
    for (const q of ["strona=2", "strona=2&obliczenie=abc", "obliczenie=abc"]) expect(partia(arkusz(50), p(q))).toMatchObject({ stan: "nowe obliczenie" });
  });
  it("numer odczytu zmienia się, gdy pojawi się propozycja Automatu albo dzisiejsze ZD", () => {
    const bez = { zdDzisIle: 0, propozycjaAutomatu: null };
    const n = numerOdczytu("a".repeat(16), bez);
    expect(numerOdczytu("a".repeat(16), { ...bez })).toBe(n);
    expect(numerOdczytu("a".repeat(16), { ...bez, zdDzisIle: 1 })).not.toBe(n);
    expect(numerOdczytu("a".repeat(16), { ...bez, zdDzisIle: 2 })).not.toBe(numerOdczytu("a".repeat(16), { ...bez, zdDzisIle: 1 }));
    expect(numerOdczytu("a".repeat(16), { ...bez, propozycjaAutomatu: { propozycja: "x" } })).not.toBe(n);
  });
  it("prośby: nowa, wycofana albo zmieniona unieważnia arkusz, a kolejność nie", () => {
    const o = (id: string, ilosc = 1) => ({ id, status: "Nowe", ilosc, potrzeba: ilosc, twId: 5, klient: "Klient Testowy", handlowiec: "Handlowiec Testowy", uwagi: "pilne" });
    expect(teSameProsby([o("a"), o("b")], [o("b"), o("a")])).toBe(true);
    expect(teSameProsby([o("a")], [o("a"), o("b")])).toBe(false);
    expect(teSameProsby([o("a")], [])).toBe(false);
    expect(teSameProsby([o("a")], [o("a", 2)])).toBe(false);
    const z = (wynik: string) => [{ ...o("a"), podpowiedz: { wynik } }];
    expect([teSameProsby(z("czekaj"), z("czekaj")), teSameProsby(z("zamów teraz"), z("czekaj"))]).toEqual([true, false]);
    // powtórzona prośba i prośba pokryta z półki mają ten sam wynik, a tylko druga zostaje w ilości
    const n = (powod: string) => [{ ...o("a"), podpowiedz: { wynik: "nie zamawiaj", powod } }];
    expect([teSameProsby(n("powtórzenie starszej prośby x"), n("10 szt. jest wolne w magazynie")), teSameProsby(n("10 szt. jest wolne w magazynie"), n("12 szt. jest wolne w magazynie"))]).toEqual([false, true]);
    expect(prosbaDoPlanu(o("a"))).toMatchObject({ id: "a", ilosc: 1, uwagi: "pilne" });
    expect(JSON.stringify(prosbaDoPlanu(o("a")))).not.toMatch(/Testowy/);
  });
});

describe("kreator_pelny: sprzedaż i rezerwacje", () => {
  it("udział największego dokumentu i największego odbiorcy to dwie liczby", () => {
    const d = (dokId: number, khId: number, qty: number) => ({ dokId, khId, qty });
    expect(udzialySprzedazy([d(1, 5, 10), d(2, 5, 30), d(3, 6, 60), d(4, 7, -8)])).toEqual({ sztuk: 100, dokumentow: 3, odbiorcow: 2, najwiekszyDokument: 0.6, najwiekszyOdbiorca: 0.6, zwroty: 8 });
    expect(udzialySprzedazy([d(1, 5, 50), d(2, 5, 40), d(3, 6, 10)])).toMatchObject({ najwiekszyDokument: 0.5, najwiekszyOdbiorca: 0.9 });
    expect(udzialySprzedazy([])).toBeNull();
    // dokument bez odbiorcy: koncentracji nie znamy, zamiast udawać wielu różnych odbiorców
    expect(udzialySprzedazy([{ dokId: 1, khId: null, qty: 50 }, d(2, 5, 50)])).toMatchObject({ sztuk: 100, dokumentow: 2, odbiorcow: null, najwiekszyDokument: 0.5, najwiekszyOdbiorca: null });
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
  it("pełna strona rezerwacji bez informacji o liczbie stron to brak danych", async () => {
    const strona = (n: number) => ({ pozycje: Array.from({ length: n }, () => ({ dok_NrPelny: "ZK 1/M/01/2027", dok_Status: 7, ob_Ilosc: 1 })) });
    zk.mockResolvedValueOnce({ data: strona(200) }).mockResolvedValueOnce({ data: strona(200), pagination: {} }).mockResolvedValueOnce({ data: strona(200), pagination: { totalPages: 1 } }).mockResolvedValueOnce({ data: strona(3), pagination: { totalPages: 2 } });
    const w = await rezerwacjeTowarow([1, 2, 3, 4]);
    expect([w.get(1), w.get(2), (w.get(3) as unknown[]).length, w.get(4)]).toEqual(["blad", "blad", 200, "blad"]);
  });
  it("po czasie przestaje pytać Subiekta, a nieodczytanych nie ma w wyniku", async () => {
    docs.mockClear();
    zk.mockClear();
    expect((await sprzedazDokumentow([1, 2], { dataOd: "2027-01-01", dataDo: "2027-01-30" }, Date.now() - 1)).size).toBe(0);
    expect((await rezerwacjeTowarow([1, 2], Date.now() - 1)).size).toBe(0);
    expect([docs.mock.calls.length, zk.mock.calls.length]).toEqual([0, 0]);
  });
  it("czas dostawy ważony liniami: brak próbek i brak kontrahenta to null", async () => {
    vi.mocked(query).mockResolvedValueOnce({ rows: [{ mediana: 11, p90: 14, probek: 100 }] } as never).mockResolvedValueOnce({ rows: [{ mediana: null, p90: null, probek: 0 }] } as never);
    expect(await czasLinii(5, "2027-01-10")).toEqual({ mediana: 11, p90: 14, probek: 100 });
    expect(await czasLinii(5, "2027-01-10")).toBeNull();
    expect(await czasLinii(null, "2027-01-10")).toBeNull();
  });
  it("ucięta historia zakupów jest nazwana", async () => {
    zakupy.mockResolvedValueOnce([]).mockResolvedValueOnce(Array.from({ length: ZAKUPY_MAX }, (_, i) => ({ subiektTwId: 1, dokId: i }))).mockResolvedValueOnce(Array.from({ length: ZAKUPY_MAX + 1 }, (_, i) => ({ subiektTwId: 1, dokId: i })));
    expect((await daneTowarow([1], "2027-01-10")).zakupyUciete).toBe(false);
    expect((await daneTowarow([1], "2027-01-10")).zakupyUciete).toBe(false);
    expect((await daneTowarow([1], "2027-01-10")).zakupyUciete).toBe(true);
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
