import { describe, expect, it, vi } from "vitest";
import type { IndividualOrder } from "@/types/database";

vi.mock("@/lib/data/queries", () => ({ fetchSuppliersOnVacationNow: vi.fn(), fetchSuppliersWithSchedules: vi.fn() }));
vi.mock("@/lib/stock-watch/data", () => ({ listStockWatchItems: vi.fn() }));
vi.mock("@/lib/stock-watch/worker", () => ({ supplierStockDays: vi.fn() }));
vi.mock("@/lib/orders/zd-order-horizon-load", () => ({ loadZdOrderHorizons: vi.fn() }));

import { withoutCredentials } from "./firma-params";
import { decideOpenRequests, mapRequest, requestAwaitsDecision, type ProductSupply } from "./firma-requests";

let n = 0;
const order = (extra: Partial<IndividualOrder> = {}): IndividualOrder => {
  n += 1;
  return {
    id: `p${n}`, supplier_id: "s1", sales_person_id: "h1", symbol: "ALFA", products: "Towar Alfa", quantity: "5", delivered_quantity: "0", order_type: "None",
    request_kind: "zamowienie", status: "Nowe", action_at: "", created_at: `2026-03-01T10:${String(n).padStart(2, "0")}:00Z`, ordered_at: null, delivery_at: null,
    subiekt_tw_id: 10, sales_client_name: `Gabinet ${n}`, ...extra,
  } as IndividualOrder;
};
const run = (open: IndividualOrder[], supply: Array<[number, ProductSupply]> = [], next: string | null = "2026-04-20") =>
  decideOpenRequests({ open, today: "2026-03-02", supply: new Map(supply), packOfPiece: new Map([[11, 10]]), suppliers: new Map([["s1", { nextOrderDate: next, leadDays: 7, vacationUntil: null }]]) });

describe("decideOpenRequests", () => {
  it("ten sam wolny towar nie pokrywa dwóch próśb: starsza bierze stan, młodsza idzie do zamówienia", () => {
    const [a, b] = [order(), order()];
    const out = run([b, a], [[10, { available: 7, incoming: 0, velocityDaily: 0 }]]);
    expect([out.get(a.id)?.wynik, out.get(b.id)?.wynik]).toEqual(["nie zamawiaj", "zamów teraz"]);
  });
  it("towar w drodze zabrany przez zamówione prośby nie jest wolny", () => {
    const supply: Array<[number, ProductSupply]> = [[10, { available: 0, incoming: 8, velocityDaily: 0 }]];
    const waiting = order();
    expect(run([waiting], supply).get(waiting.id)?.wynik).toBe("nie zamawiaj");
    expect(run([order({ status: "Zamowione", quantity: "6", delivered_quantity: "2" }), waiting], supply).get(waiting.id)?.wynik).toBe("zamów teraz");
  });
  it("rezerwacje ponad stan zmniejszają to, co jedzie", () => {
    const o = order();
    expect(run([o], [[10, { available: -4, incoming: 8, velocityDaily: 0 }]]).get(o.id)?.wynik).toBe("zamów teraz");
  });
  it("sztuka i opakowanie z pary mają jeden zapas", () => {
    const [piece, pack] = [order({ subiekt_tw_id: 11 }), order({ subiekt_tw_id: 10 })];
    const out = run([piece, pack], [[10, { available: 5, incoming: 0, velocityDaily: 0 }], [11, { available: 5, incoming: 0, velocityDaily: 0 }]]);
    expect([out.get(piece.id)?.wynik, out.get(pack.id)?.wynik]).toEqual(["nie zamawiaj", "zamów teraz"]);
  });
  it("powtórzona prośba tego samego handlowca dla tego samego klienta", () => {
    const same = { sales_client_name: "Gabinet Próbny" };
    const [a, b, other] = [order(same), order(same), order({ ...same, sales_person_id: "h2" })];
    const out = run([a, b, other]);
    expect([out.get(a.id)?.wynik, out.get(b.id)?.powod, out.get(other.id)?.wynik]).toEqual(["zamów teraz", `powtórzenie starszej prośby ${a.id}`, "zamów teraz"]);
  });
  it("wycofana w całości nie robi z następnej powtórzenia, a częściowo wycofana prosi o resztę", () => {
    const same = { sales_client_name: "Gabinet Próbny" };
    const [gone, again] = [order({ ...same, sales_cancelled_at: "2026-03-01T12:00:00Z", sales_cancelled_quantity: "5" }), order(same)];
    expect(run([gone, again]).get(again.id)?.wynik).toBe("zamów teraz");
    const part = order({ quantity: "10", sales_cancelled_at: "2026-03-01T12:00:00Z", sales_cancelled_quantity: "4" });
    expect(run([part]).get(part.id)?.sztuk).toBe(6);
  });
  it("termin dostawy teraz i z głównym zamówieniem", () => {
    const o = order();
    expect(run([o], [], "2026-03-04").get(o.id)).toMatchObject({ wynik: "czekaj", do: "2026-03-04", dostawaGdyTeraz: "2026-03-09", dostawaZGlownym: "2026-03-11" });
    expect(run([o], [], null).get(o.id)?.dostawaZGlownym).toBeNull();
  });
  it("decyzji zakupów nie potrzebują zęby, zamówione i zwykłe zapytania", () => {
    expect([order({ is_teeth: true }), order({ status: "Zamowione" }), order({ request_kind: "informacja" })].map(requestAwaitsDecision)).toEqual([false, false, false]);
    expect(requestAwaitsDecision(order({ request_kind: "informacja", informacja_stock_out_reorder: true }))).toBe(true);
  });
});

it("prośba: flaga z nazwą, zgłoszony brak i pozostała ilość", () => {
  const flags = [{ id: "AAAA", label: "Pilne", color: "rose" as const, sortOrder: 0, isActive: true }];
  expect(mapRequest(order({ procurement_flag: "aaaa", request_kind: "informacja", informacja_stock_out_reorder: true }), flags)).toMatchObject({ flagaZakupow: "Pilne", rodzaj: "zgłoszony brak na stanie", potrzeba: 5 });
  expect(mapRequest(order({ procurement_flag: "bbbb" }), flags).flagaZakupow).toBe("flaga bez nazwy");
  expect(mapRequest(order({ ordered_at: "x", order_type: "Poboczne", zd_fulfillment_backorder_of: "ZD 1/M/01/2026" }))).toMatchObject({ jakZamowiono: "uzupełniające", brakiZZd: "ZD 1/M/01/2026" });
});

describe("withoutCredentials", () => {
  it("chowa login, hasło i wiersz po nich, resztę zostawia", () => {
    const out = withoutCredentials("Minimum 500 zł\nlogin: demo\nHasło:\nQwe123\n\nRabat 5%");
    expect(out).toContain("Minimum 500 zł");
    expect(out).toContain("Rabat 5%");
    for (const secret of ["demo", "Qwe123"]) expect(out).not.toContain(secret);
  });
  it("zwykły tekst i brak tekstu bez zmian", () => {
    expect(withoutCredentials("zamówienia do 14:00\ntel. 000")).toBe("zamówienia do 14:00\ntel. 000");
    expect(withoutCredentials(null)).toBe("");
  });
});
