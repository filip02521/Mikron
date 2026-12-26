import { describe, expect, it } from "vitest";
import { decideRequest, REQUEST_WAIT_MAX_BUSINESS_DAYS, type RequestDecisionFacts } from "./firma-request-decision";

const base: RequestDecisionFacts = {
  pieces: 5, gaps: [], flag: null, stockOut: false, duplicateOf: null, freeStock: 0, freeIncoming: 0, coverDays: 60, leadDays: 7,
  today: "2026-03-02", nextOrderDate: "2026-03-20", businessDaysToNextOrder: 14, vacationUntil: null,
};
const decide = (x: Partial<RequestDecisionFacts>) => decideRequest({ ...base, ...x });

describe("decideRequest", () => {
  it("daleko do planu: zamawiamy od razu jako uzupełniające", () => {
    expect(decide({})).toMatchObject({ wynik: "zamów teraz", zamowienie: "uzupełniające" });
  });
  it("plan blisko: czekamy z datą, dzień dalej już nie", () => {
    expect(decide({ businessDaysToNextOrder: REQUEST_WAIT_MAX_BUSINESS_DAYS, nextOrderDate: "2026-03-05" })).toMatchObject({ wynik: "czekaj", do: "2026-03-05" });
    expect(decide({ businessDaysToNextOrder: REQUEST_WAIT_MAX_BUSINESS_DAYS + 1, nextOrderDate: "2026-03-06" }).wynik).toBe("zamów teraz");
  });
  it("plan dziś albo po terminie: główne", () => {
    expect(decide({ nextOrderDate: "2026-03-02", businessDaysToNextOrder: 0 })).toMatchObject({ wynik: "zamów teraz", zamowienie: "główne" });
    expect(decide({ nextOrderDate: "2026-02-20", businessDaysToNextOrder: 0 }).zamowienie).toBe("główne");
  });
  it("pilne, zgłoszony brak i zapas krótszy niż dostawa nie czekają na bliski plan", () => {
    const near = { businessDaysToNextOrder: 1, nextOrderDate: "2026-03-03" };
    expect(decide({ ...near, flag: "pilne" }).wynik).toBe("zamów teraz");
    expect(decide({ ...near, stockOut: true }).wynik).toBe("zamów teraz");
    expect(decide({ ...near, coverDays: 6 }).wynik).toBe("zamów teraz");
    expect(decide({ ...near, coverDays: 7 }).wynik).toBe("czekaj");
  });
  it("wolny stan albo towar w drodze pokrywa prośbę tylko w całości", () => {
    expect(decide({ freeStock: 5 }).wynik).toBe("nie zamawiaj");
    expect(decide({ freeStock: 2, freeIncoming: 3 }).wynik).toBe("nie zamawiaj");
    expect(decide({ freeStock: 2, freeIncoming: 2 }).wynik).toBe("zamów teraz");
    expect(decide({ freeStock: null, freeIncoming: null }).wynik).toBe("zamów teraz");
  });
  it("zgłoszony brak: stanowi z analizy nie wierzymy", () => {
    expect(decide({ stockOut: true, freeStock: 50 }).wynik).toBe("zamów teraz");
  });
  it("flagi, braki, wycofanie i powtórzenie mają pierwszeństwo przed zamówieniem", () => {
    expect(decide({ flag: "wstrzymane", stockOut: true })).toMatchObject({ wynik: "czekaj", do: null });
    expect(decide({ flag: "czeka na klienta" }).wynik).toBe("czekaj");
    expect(decide({ flag: "do wyjaśnienia" }).wynik).toBe("wyjaśnij");
    expect(decide({ flag: "do sprawdzenia" }).wynik).toBe("wyjaśnij");
    expect(decide({ gaps: ["ilość"], pieces: null, flag: "pilne" })).toMatchObject({ wynik: "wyjaśnij", powod: "brakuje: ilość" });
    expect(decide({ pieces: 0 }).wynik).toBe("nie zamawiaj");
    expect(decide({ duplicateOf: "a1" }).wynik).toBe("nie zamawiaj");
  });
  it("urlop dostawcy: czekamy, a przy pilnym szukamy innego", () => {
    expect(decide({ vacationUntil: "2026-03-13" })).toMatchObject({ wynik: "czekaj", do: "2026-03-13" });
    expect(decide({ vacationUntil: "2026-03-13", flag: "pilne" }).powod).toContain("innego dostawcę");
  });
  it("dostawca na zgłoszenie: nie ma na co czekać", () => {
    expect(decide({ nextOrderDate: null, businessDaysToNextOrder: null })).toMatchObject({ wynik: "zamów teraz", zamowienie: "uzupełniające" });
  });
});
