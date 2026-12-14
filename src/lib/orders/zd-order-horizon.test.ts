import { describe, expect, it } from "vitest";
import {
  businessToCalendarDays,
  formatZdHorizonBreakdown,
  resolveZdOrderHorizon,
  zdDeliveryRisk,
  zdKreatorReorderDays,
  zdSupplierTiming,
} from "@/lib/orders/zd-order-horizon";

// 2026-10-05 to poniedziałek.
const MONDAY = "2026-10-05";

describe("businessToCalendarDays", () => {
  it("5 dni roboczych od poniedziałku = 7 dni kalendarzowych", () => {
    expect(businessToCalendarDays(MONDAY, 5)).toBe(7);
  });
  it("uwzględnia święta (11.11 - wtorek)", () => {
    // pon 10.11 + 2 dni robocze: 11.11 święto → 12.11, 13.11 = 3 dni kalendarzowe.
    expect(businessToCalendarDays("2026-11-10", 2)).toBe(3);
  });
});

describe("resolveZdOrderHorizon", () => {
  const base = {
    todayKey: MONDAY,
    stockDays: 30,
    onDemand: false,
    nextOrderDate: "2026-10-26",
    interval: { unit: "weeks" as const, value: 3 },
    lead: { p50: 5, p90: 15, nOrders: 8 },
  };

  it("automat: czas do pierwszej dostawy zamiast pełnej realizacji (zaległe pozycje wiszą w otwartych ZD)", () => {
    // pełna realizacja p90 30 dni rob. (jedna pozycja z zaległości), pierwsza dostawa p90 5 dni rob.
    const h = resolveZdOrderHorizon({ ...base, lead: { p50: 5, p90: 30, nOrders: 8, p90FirstReceipt: 5 } });
    expect(h.leadDays).toBeGreaterThan(40);
    expect(h.automatLeadDays).toBe(7);
  });
  it("automat u dostawcy „OSOBNO”: ZD → FZ z Subiekta zamiast przyjęć z aplikacji", () => {
    // przyjęcia w aplikacji: p90 15 dni rob.; ZD → FZ z Subiekta: pełna 6, pierwsza dostawa 3 dni rob.
    const h = resolveZdOrderHorizon({ ...base, automatLead: { p50: 3, p90: 6, nOrders: 120, p90FirstReceipt: 3 } });
    expect(h.leadDays).toBe(resolveZdOrderHorizon(base).leadDays);
    expect(h.automatLeadDays).toBe(3); // poniedziałek + 3 dni rob. = czwartek
    const few = resolveZdOrderHorizon({ ...base, automatLead: { p50: 3, p90: 6, nOrders: 4, p90FirstReceipt: 3 } });
    expect(few.automatLeadDays).toBe(resolveZdOrderHorizon(base).automatLeadDays);
  });

  it("automat bez próbek pierwszej dostawy albo przy < 5 zamówieniach — jak leadDays; nigdy dłużej niż leadDays", () => {
    expect(resolveZdOrderHorizon(base).automatLeadDays).toBe(resolveZdOrderHorizon(base).leadDays);
    const few = resolveZdOrderHorizon({ ...base, lead: { p50: 5, p90: 15, nOrders: 3, p90FirstReceipt: 2 } });
    expect(few.automatLeadDays).toBe(few.leadDays);
    const odd = resolveZdOrderHorizon({ ...base, lead: { p50: 5, p90: 3, nOrders: 8, p90FirstReceipt: 9 } });
    expect(odd.automatLeadDays).toBe(odd.leadDays);
  });

  it("horyzont = do następnego zamówienia + p90 dostawy, gdy dłuższy niż zapas", () => {
    const h = resolveZdOrderHorizon(base);
    expect(h).toEqual(
      expect.objectContaining({
        leadSource: "p90",
        leadBusinessDays: 15,
        leadDays: 21,
        nextOrderDays: 21,
        nextOrderSource: "schedule",
        horizonDays: 42,
        extendedByDays: 12,
      })
    );
  });

  it("zapas z karty jest minimum - krótka dostawa nie skraca zamówienia", () => {
    const h = resolveZdOrderHorizon({
      ...base,
      stockDays: 60,
      lead: { p50: 2, p90: 3, nOrders: 6 },
    });
    expect(h.horizonDays).toBe(60);
    expect(h.extendedByDays).toBe(0);
  });

  it("mniej niż 5 dostaw → p50; bez próbek → 7 dni", () => {
    expect(resolveZdOrderHorizon({ ...base, lead: { p50: 4, p90: null, nOrders: 3 } }).leadSource).toBe("p50");
    const none = resolveZdOrderHorizon({ ...base, lead: null });
    expect(none).toEqual(expect.objectContaining({ leadSource: "default", leadDays: 7 }));
  });

  it("plan wypada dziś → kolejne zamówienie z interwału", () => {
    const h = resolveZdOrderHorizon({ ...base, nextOrderDate: MONDAY });
    expect(h).toEqual(
      expect.objectContaining({ nextOrderSource: "interval", nextOrderDate: "2026-10-26", nextOrderDays: 21 })
    );
  });

  it("na żądanie → bez kolejnego zamówienia (N = 0)", () => {
    const h = resolveZdOrderHorizon({ ...base, onDemand: true });
    expect(h).toEqual(expect.objectContaining({ nextOrderSource: "on_demand", nextOrderDays: 0 }));
    expect(h.horizonDays).toBe(30);
  });
});

describe("zdDeliveryRisk", () => {
  const horizon = { leadDays: 10, nextOrderDays: 14 };
  it("skończy się przed dostawą zamówienia złożonego dziś", () => {
    expect(zdDeliveryRisk({ daysOfCoverWithIncoming: 6, horizon })).toBe("before_delivery");
  });
  it("skończy się przed dostawą z kolejnego planowego zamówienia", () => {
    expect(zdDeliveryRisk({ daysOfCoverWithIncoming: 20, horizon })).toBe("before_next_delivery");
  });
  it("starczy do kolejnej dostawy / brak sprzedaży", () => {
    expect(zdDeliveryRisk({ daysOfCoverWithIncoming: 30, horizon })).toBeNull();
    expect(zdDeliveryRisk({ daysOfCoverWithIncoming: null, horizon })).toBeNull();
  });
});

describe("formatZdHorizonBreakdown — zapas wpisany ponad kartę", () => {
  // Pole 90 d (karta 30): horyzont 5 + 20 d mieści się w zapasie — to nie „zapas z karty”.
  const h = resolveZdOrderHorizon({
    todayKey: MONDAY,
    stockDays: 90,
    onDemand: false,
    nextOrderDate: "2026-10-26",
    interval: { unit: "weeks" as const, value: 3 },
    lead: { p50: 5, p90: 15, nOrders: 8 },
  })!;

  it("bez zmian ilości: domyślnie „Zapas z karty”, przy podniesionym polu „Wpisany zapas”", () => {
    expect(h.extendedByDays).toBe(0);
    expect(formatZdHorizonBreakdown(h)).toContain("Zapas z karty (90 d)");
    expect(formatZdHorizonBreakdown(h, { stockRaised: true })).toContain("Wpisany zapas (90 d)");
  });
});

describe("resolveZdOrderHorizon — urlop dostawcy", () => {
  const d = (key: string) => new Date(`${key}T00:00:00`);
  // Interwał 2 tyg. od pon 05.10 → 19.10, a urlop 14.10–01.11 (ostatnie zamówienie 12.10).
  const vacation = { start: d("2026-10-14"), end: d("2026-11-01"), lastOrder: d("2026-10-12") };
  const base = {
    todayKey: MONDAY,
    stockDays: 10,
    onDemand: false,
    nextOrderDate: null,
    interval: { unit: "weeks" as const, value: 2 },
    lead: { p50: 5, p90: 5, nOrders: 8 },
  };

  it("bez urlopu: kolejne zamówienie z interwału", () => {
    const h = resolveZdOrderHorizon(base);
    expect(h).toMatchObject({ nextOrderDate: "2026-10-19", nextOrderSource: "interval", nextOrderVacation: null });
  });

  it("Polska: kolejne zamówienie wypada w urlopie → po urlopie, horyzont obejmuje urlop", () => {
    const plain = resolveZdOrderHorizon(base);
    const h = resolveZdOrderHorizon({ ...base, vacations: [vacation], location: "POLSKA" });
    expect(h.nextOrderDate).toBe("2026-11-02");
    expect(h.nextOrderVacation).toEqual({ note: "PRZESUNIETE_PO", vacationEnd: "2026-11-01" });
    expect(h.nextOrderDays).toBe(28);
    expect(h.horizonDays).toBeGreaterThan(plain.horizonDays);
  });

  it("zagranica z ostatnim zamówieniem > tydzień od dziś → przed urlopem", () => {
    const h = resolveZdOrderHorizon({
      ...base,
      vacations: [{ ...vacation, lastOrder: d("2026-10-13") }],
      location: "ZAGRANICA",
    });
    expect(h.nextOrderDate).toBe("2026-10-13");
    expect(h.nextOrderVacation?.note).toBe("PRZYSPIESZONE_PRZED");
  });

  it("urlop poza kolejnym zamówieniem albo zakończony — bez zmian", () => {
    const later = { start: d("2026-11-10"), end: d("2026-11-20"), lastOrder: d("2026-11-06") };
    const past = { start: d("2026-09-01"), end: d("2026-09-20"), lastOrder: d("2026-08-28") };
    expect(resolveZdOrderHorizon({ ...base, vacations: [later, past] })).toMatchObject({
      nextOrderDate: "2026-10-19",
      nextOrderVacation: null,
    });
  });

  it("data z harmonogramu ma już urlop w sobie — nie przesuwa się drugi raz", () => {
    const h = resolveZdOrderHorizon({ ...base, nextOrderDate: "2026-10-19", vacations: [vacation] });
    expect(h).toMatchObject({ nextOrderDate: "2026-10-19", nextOrderSource: "schedule", nextOrderVacation: null });
  });
});

describe("zdKreatorReorderDays", () => {
  const timing = (src: "schedule" | "interval" | "on_demand" | "none", days: number) =>
    zdSupplierTiming(
      resolveZdOrderHorizon({
        todayKey: MONDAY,
        stockDays: 30,
        onDemand: src === "on_demand",
        nextOrderDate: src === "schedule" ? "2026-10-19" : null,
        interval: src === "interval" ? { unit: "weeks" as const, value: days / 7 } : null,
        lead: null,
      })
    );
  it("termin z harmonogramu albo interwału: kolejne zamówienie + dostawa + 25%", () => {
    expect(zdKreatorReorderDays(timing("schedule", 14), 8)).toBe(24);
    expect(zdKreatorReorderDays(timing("interval", 14), 8)).toBe(24);
  });
  it("na żądanie, bez planu, bez Policz albo bez czasu dostawy: brak (nie ma „następnego razu”)", () => {
    expect(zdKreatorReorderDays(timing("on_demand", 0), 8)).toBeNull();
    expect(zdKreatorReorderDays(timing("none", 0), 8)).toBeNull();
    expect(zdKreatorReorderDays(null, 8)).toBeNull();
    expect(zdKreatorReorderDays(timing("schedule", 14), null)).toBeNull();
  });
});
