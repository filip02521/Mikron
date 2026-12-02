import { describe, expect, it } from "vitest";
import {
  nextDataOdAfterDataDoChange,
  parseSalesWindowParam,
  resolveLaunchDniZapasu,
  salesWindowForScopePick,
  shouldApplyStockSalesWindow,
} from "./zd-estimate-sales-window";

describe("shouldApplyStockSalesWindow", () => {
  it("stock - tak, manual - nie", () => {
    expect(shouldApplyStockSalesWindow("stock")).toBe(true);
    expect(shouldApplyStockSalesWindow("manual")).toBe(false);
  });
});

describe("salesWindowForScopePick", () => {
  const current = { dataOd: "2026-09-30", dataDo: "2026-11-28" };
  const card = { dataOd: "2026-10-29", dataDo: "2026-11-28" };

  it("pierwszy wybór zakresu - okno z karty dostawcy", () => {
    expect(
      salesWindowForScopePick({ source: "stock", hadScope: false, current, card })
    ).toEqual(card);
  });

  it("zmiana zakresu - okno zostaje, także gdy było z karty", () => {
    expect(
      salesWindowForScopePick({ source: "stock", hadScope: true, current, card })
    ).toEqual(current);
  });

  it("ręczne okno zostaje zawsze, także przy pierwszym wyborze", () => {
    expect(
      salesWindowForScopePick({ source: "manual", hadScope: false, current, card })
    ).toEqual(current);
    expect(
      salesWindowForScopePick({ source: "manual", hadScope: true, current, card })
    ).toEqual(current);
  });
});

describe("parseSalesWindowParam", () => {
  it("przyjmuje poprawne okno", () => {
    expect(parseSalesWindowParam("2026-09-30", "2026-11-28")).toEqual({
      dataOd: "2026-09-30",
      dataDo: "2026-11-28",
    });
  });

  it("odrzuca brak, zły format i odwrócone daty", () => {
    expect(parseSalesWindowParam(null, "2026-11-28")).toBeNull();
    expect(parseSalesWindowParam("30.09.2026", "2026-11-28")).toBeNull();
    expect(parseSalesWindowParam("2026-11-28", "2026-09-30")).toBeNull();
    expect(parseSalesWindowParam("2026-13-45", "2026-11-28")).toBeNull();
  });
});

describe("nextDataOdAfterDataDoChange", () => {
  it("manual - nie rusza Data od przy zmianie Data do", () => {
    expect(
      nextDataOdAfterDataDoChange({
        source: "manual",
        dataDo: "2026-08-01",
        dataOd: "2026-01-01",
        dniZapasu: 30,
      })
    ).toBe("2026-01-01");
  });

  it("stock - przesuwa Data od wg dniZapasu", () => {
    expect(
      nextDataOdAfterDataDoChange({
        source: "stock",
        dataDo: "2026-08-06",
        dataOd: "2020-01-01",
        dniZapasu: 30,
      })
    ).toBe("2026-07-08");
  });
});

describe("resolveLaunchDniZapasu", () => {
  it("preferuje dostawcę, potem grupę, potem quick group", () => {
    expect(
      resolveLaunchDniZapasu({
        supplierDniZapasu: 60,
        groupDniZapasu: 90,
        quickGroupDniZapasu: 45,
        defaultDni: 30,
      })
    ).toBe(60);
    expect(
      resolveLaunchDniZapasu({
        supplierDniZapasu: null,
        groupDniZapasu: 90,
        quickGroupDniZapasu: 45,
        defaultDni: 30,
      })
    ).toBe(90);
    expect(
      resolveLaunchDniZapasu({
        supplierDniZapasu: null,
        groupDniZapasu: null,
        quickGroupDniZapasu: null,
        defaultDni: 30,
      })
    ).toBe(30);
  });

  it("prefs tylko gdy brak interwału stock", () => {
    expect(
      resolveLaunchDniZapasu({
        supplierDniZapasu: 60,
        prefsDniZapasu: 21,
        defaultDni: 30,
      })
    ).toBe(60);
    expect(
      resolveLaunchDniZapasu({
        supplierDniZapasu: null,
        groupDniZapasu: null,
        quickGroupDniZapasu: null,
        prefsDniZapasu: 21,
        defaultDni: 30,
      })
    ).toBe(21);
  });
});
