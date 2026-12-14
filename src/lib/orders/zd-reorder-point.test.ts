import { describe, expect, it } from "vitest";
import { zdLineAtReorderPoint, zdLineCanWait, zdReorderPointDays } from "./zd-reorder-point";

const f = (positionPieces: number, ratePerDay: number, extra: Partial<Parameters<typeof zdLineAtReorderPoint>[0]> = {}) => ({
  positionPieces,
  ratePerDay,
  minStockPieces: 0,
  prosbaPieces: 0,
  ...extra,
});

describe("punkt zamówienia automatu ZD", () => {
  it("dni: cykl + dostawa + 25% dostawy", () => {
    expect(zdReorderPointDays(2, 4)).toBe(7);
    expect(zdReorderPointDays(7, 0)).toBe(7);
  });

  it("zapasu starczy do kolejnej dostawy — towar czeka", () => {
    // 2 szt / dzień, punkt 7 dni = 14 szt; pozycja 20 szt (10 dni)
    expect(zdLineAtReorderPoint(f(20, 2), 7)).toBe(false);
  });

  it("pozycja w punkcie albo poniżej — towar wchodzi", () => {
    expect(zdLineAtReorderPoint(f(14, 2), 7)).toBe(true);
    expect(zdLineAtReorderPoint(f(5, 2), 7)).toBe(true);
  });

  it("wolny towar zamawia się przy ostatniej sztuce, nie po jej sprzedaży", () => {
    // 1 szt / 5 dni, punkt 4,75 dnia: popyt 0,95 szt → punkt 1 szt
    expect(zdLineAtReorderPoint(f(1, 0.2), 4.75)).toBe(true);
    expect(zdLineAtReorderPoint(f(2, 0.2), 4.75)).toBe(false);
  });

  it("zawsze wchodzą: prośba, brak stanu, pozycja poniżej minimum stanów", () => {
    expect(zdLineAtReorderPoint(f(100, 1, { prosbaPieces: 1 }), 7)).toBe(true);
    expect(zdLineAtReorderPoint(f(0, 0), 7)).toBe(true);
    expect(zdLineAtReorderPoint(f(-3, 1), 7)).toBe(true);
    expect(zdLineAtReorderPoint(f(4, 0, { minStockPieces: 6 }), 7)).toBe(true);
  });

  it("bez sprzedaży i ze stanem — czeka", () => {
    expect(zdLineAtReorderPoint(f(3, 0), 7)).toBe(false);
  });
});

describe("zdLineCanWait (podpowiedź Kreatora)", () => {
  const facts = { positionPieces: 40, ratePerDay: 1, minStockPieces: 0, prosbaPieces: 0 };
  const reorderDays = zdReorderPointDays(14, 8); // 24 d
  it("stan starcza ponad punkt zamówienia, a lista coś dobija (np. do paczki): może poczekać", () => {
    expect(zdLineCanWait({ ...facts, orderPieces: 6, reorderDays })).toBe(true);
  });
  it("w punkcie zamówienia, z prośbą, poniżej minimum, bez tempa, bez ilości albo bez terminu: nie", () => {
    expect(zdLineCanWait({ ...facts, positionPieces: 20, orderPieces: 6, reorderDays })).toBe(false);
    expect(zdLineCanWait({ ...facts, prosbaPieces: 2, orderPieces: 6, reorderDays })).toBe(false);
    expect(zdLineCanWait({ ...facts, minStockPieces: 50, orderPieces: 6, reorderDays })).toBe(false);
    expect(zdLineCanWait({ ...facts, ratePerDay: 0, orderPieces: 6, reorderDays })).toBe(false);
    expect(zdLineCanWait({ ...facts, orderPieces: 0, reorderDays })).toBe(false);
    expect(zdLineCanWait({ ...facts, orderPieces: 6, reorderDays: null })).toBe(false);
  });
});
