import { describe, expect, it } from "vitest";
import { buildShadowReport, causeKey, shadowReadiness, weekStart, type ShadowReportPosition, type ShadowReportRow } from "./shadow-report";

const TODAY = "2026-11-20";
const pos = (outcome: ShadowReportPosition["outcome"], clicks = 0, extra: Partial<ShadowReportPosition> = {}): ShadowReportPosition => ({ outcome, qtyOk: true, clicks, ...extra });
const row = (over: Partial<ShadowReportRow>): ShadowReportRow => ({
  userId: "u1",
  userName: "Jan Nowak",
  orderDate: "2026-11-18",
  status: "sparowany",
  subject: "Zamówienie",
  zkNumber: "ZK 1/11/2026",
  result: { client: "pewny_ok", positions: [pos("pewne_ok")] },
  ...over,
});

describe("weekStart", () => {
  it("poniedziałek tygodnia", () => {
    expect(weekStart("2026-11-20")).toBe("2026-11-16");
    expect(weekStart("2026-11-16")).toBe("2026-11-16");
    expect(weekStart("2026-11-22")).toBe("2026-11-16");
  });
});

describe("shadowReadiness", () => {
  const ready = { orders: 40, waiting: 0, noZk: 0, positions: 100, sureOk: 60, sureWrong: 0, first: 90, clicks: 50, clientKnown: 40, clientSureOk: 32, clientSureWrong: 0 };
  it("gotowy dopiero przy wszystkich progach i 40 zamówieniach", () => {
    expect(shadowReadiness(ready)).toEqual({ state: "gotowy" });
    expect(shadowReadiness({ ...ready, orders: 39 })).toEqual({ state: "za_malo", orders: 39 });
  });
  it("jedno „Pewne” błędne (pozycja albo klient) przekreśla gotowość, nawet przy małej liczbie zamówień", () => {
    expect(shadowReadiness({ ...ready, sureWrong: 1 })).toEqual({ state: "nie", failed: ["„Pewne” błędne"] });
    expect(shadowReadiness({ ...ready, orders: 3, clientSureWrong: 1 }).state).toBe("nie");
  });
  it("wymienia niespełnione progi", () => {
    expect(shadowReadiness({ ...ready, sureOk: 59, clicks: 51, clientSureOk: 31 })).toEqual({ state: "nie", failed: ["„Pewne” trafne", "kliknięcia", "klient"] });
    expect(shadowReadiness({ ...ready, first: 89 })).toEqual({ state: "nie", failed: ["właściwy pierwszy"] });
  });
});

describe("causeKey", () => {
  it("grupuje uzasadnienia bez liczb i wtrąceń", () => {
    expect(causeKey("3 kandydatów po nazwie — wybierz")).toBe(causeKey("5 kandydatów po nazwie — inny"));
    expect(causeKey("")).toBe("bez uzasadnienia");
  });
});

describe("buildShadowReport", () => {
  const rows: ShadowReportRow[] = [
    row({ result: { client: "pewny_ok", positions: [pos("pewne_ok"), pos("pierwszy_ok", 1), pos("poza_propozycjami", 3, { reason: "brak towaru po nazwie", text: "wosk" })] } }),
    row({ orderDate: "2026-11-10", result: { client: "pierwszy_ok", positions: [pos("pewne_zle", 3, { text: "DUP-100 2 szt", got: "S6 Gips A" })] }, subject: "Zam 2", zkNumber: "ZK 2/11/2026" }),
    row({ userId: "u2", userName: "Anna Lis", status: "czeka", result: null }),
    row({ userId: "u2", userName: "Anna Lis", status: "bez_zk", result: null, orderDate: "2026-11-01" }),
    row({ orderDate: "2026-09-01", result: { client: "pewny_zly", positions: [pos("pewne_ok")] }, subject: "Stare" }),
  ];
  const r = buildShadowReport(rows, TODAY);

  it("ostatnie 4 tygodnie per handlowiec: zamówienia, pozycje, pewne, pierwszy, kliknięcia, klient", () => {
    const jan = r.users.find((u) => u.userId === "u1")!.metrics;
    expect(jan).toMatchObject({ orders: 2, positions: 4, sureOk: 1, sureWrong: 1, first: 2, clicks: 7, clientKnown: 2, clientSureOk: 1 });
    expect(r.users.find((u) => u.userId === "u2")!.metrics).toMatchObject({ orders: 0, waiting: 1, noZk: 1 });
    expect(r.users.map((u) => u.userName)).toEqual(["Anna Lis", "Jan Nowak"]);
    expect(r.users.find((u) => u.userId === "u1")!.readiness.state).toBe("nie");
  });

  it("tygodnie od najnowszego, wiersz spoza 8 tygodni pominięty", () => {
    expect(r.weeks).toHaveLength(8);
    expect(r.weeks[0]!.week).toBe("2026-11-16");
    expect(r.weeks[0]!.metrics.orders).toBe(1);
    expect(r.weeks[1]!.metrics.orders).toBe(1);
    expect(r.weeks.reduce((s, w) => s + w.metrics.orders, 0)).toBe(2);
  });

  it("lista „Pewne” błędnych z całego okresu, najnowsze najpierw, z pozycją i wyborem OnTime", () => {
    expect(r.sureWrong.map((s) => s.subject)).toEqual(["Zam 2", "Stare"]);
    expect(r.sureWrong[0]).toMatchObject({ client: false, positions: [{ text: "DUP-100 2 szt", got: "S6 Gips A" }] });
    expect(r.sureWrong[1]).toMatchObject({ client: true, positions: [] });
  });

  it("przyczyny tylko z pozycji, które wymagały ruchu handlowca", () => {
    expect(r.causes.map((c) => [c.reason, c.count])).toEqual([
      ["brak towaru po nazwie", 1],
      ["bez uzasadnienia", 1],
    ]);
  });
});
