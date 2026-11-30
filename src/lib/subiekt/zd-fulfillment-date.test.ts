import { describe, expect, it } from "vitest";
import {
  isActiveZdFulfillmentDeadline,
  isActiveZdFulfillmentDocument,
  isFulfilledZdDocumentStatus,
  partitionZdListItemsForEtaLoad,
  parseZdFulfillmentDeadline,
  zdBackorderSourceNr,
} from "./zd-fulfillment-date";

describe("parseZdFulfillmentDeadline", () => {
  it("preferuje dok_TerminRealizacji nad dok_DataRealizacji", () => {
    expect(
      parseZdFulfillmentDeadline({
        dok_TerminRealizacji: "2026-07-15",
        dok_DataRealizacji: "2026-07-01",
      })
    ).toBe("2026-07-15");
  });

  it("zwraca null gdy brak dat", () => {
    expect(
      parseZdFulfillmentDeadline({
        dok_TerminRealizacji: null,
        dok_DataRealizacji: null,
      })
    ).toBeNull();
  });

  it("odrzuca niepoprawne daty", () => {
    expect(
      parseZdFulfillmentDeadline({
        dok_TerminRealizacji: "not-a-date",
        dok_DataRealizacji: null,
      })
    ).toBeNull();
  });
});

describe("isActiveZdFulfillmentDeadline", () => {
  const at = new Date("2026-06-18T12:00:00+02:00");

  it("termin dziś lub w przyszłości - aktywny", () => {
    expect(isActiveZdFulfillmentDeadline("2026-06-18", at)).toBe(true);
    expect(isActiveZdFulfillmentDeadline("2026-07-15", at)).toBe(true);
  });

  it("termin w przeszłości - nieaktywny", () => {
    expect(isActiveZdFulfillmentDeadline("2026-02-27", at)).toBe(false);
    expect(isActiveZdFulfillmentDeadline(null, at)).toBe(false);
  });

  it("isActiveZdFulfillmentDocument bez statusu - wg terminu", () => {
    expect(
      isActiveZdFulfillmentDocument({ dok_TerminRealizacji: "2026-07-15" }, at)
    ).toBe(true);
    expect(
      isActiveZdFulfillmentDocument({ dok_TerminRealizacji: "2026-02-27" }, at)
    ).toBe(false);
  });

  it("pomija ZD ze statusem Zrealizowane (8), nawet z przyszłym terminem", () => {
    expect(isFulfilledZdDocumentStatus({ dok_Status: 8 })).toBe(true);
    expect(
      isActiveZdFulfillmentDocument(
        { dok_Status: 8, dok_TerminRealizacji: "2099-01-01" },
        at
      )
    ).toBe(false);
  });

  it("uwzględnia ZD niezrealizowane (5/6/7)", () => {
    for (const status of [5, 6, 7]) {
      expect(
        isActiveZdFulfillmentDocument(
          { dok_Status: status, dok_TerminRealizacji: "2026-07-15" },
          at
        )
      ).toBe(true);
    }
  });
});

describe("partitionZdListItemsForEtaLoad", () => {
  it("najpierw niezrealizowane (5/6/7), potem reszta bez pomijanych", () => {
    const { open, later } = partitionZdListItemsForEtaLoad([
      { dok_Id: 1, dok_Status: 8 },
      { dok_Id: 2, dok_Status: 6 },
      { dok_Id: 3, dok_Status: null },
      { dok_Id: 4, dok_Status: 7 },
      { dok_Id: 5, dok_Status: 99 },
    ]);
    expect(open.map((r) => r.dok_Id)).toEqual([2, 4]);
    expect(later.map((r) => r.dok_Id)).toEqual([3]);
  });
});

describe("isActiveZdFulfillmentDeadline — dziś według Warszawy", () => {
  it("00:30 czasu warszawskiego (22:30 UTC dnia poprzedniego): wczorajszy termin nieaktywny", () => {
    const at = new Date("2026-10-20T22:30:00Z"); // 21.10 00:30 w Warszawie (CEST)
    expect(isActiveZdFulfillmentDeadline("2026-10-20", at)).toBe(false);
    expect(isActiveZdFulfillmentDeadline("2026-10-21", at)).toBe(true);
  });
});

describe("zdBackorderSourceNr", () => {
  // Kształt nagłówków z Subiekta (GET /documents/zd/:id), numery wymyślone.
  it("ZD braki wskazuje poprzednie ZD — zwraca jego numer (oba warianty nazwy)", () => {
    expect(
      zdBackorderSourceNr({ dok_NrPelnyOryg: "braki z dost. ", dok_DoDokId: 101, dok_DoDokNrPelny: "ZD 34/M/08/2026" })
    ).toBe("ZD 34/M/08/2026");
    expect(
      zdBackorderSourceNr({ dok_NrPelnyOryg: "braki z zam.", dok_DoDokId: 102, dok_DoDokNrPelny: "ZD 239/M/09/2026" })
    ).toBe("ZD 239/M/09/2026");
  });

  it("wskazanie na ZD bez nazwy „braki” też jest resztą zamówienia", () => {
    expect(zdBackorderSourceNr({ dok_NrPelnyOryg: null, dok_DoDokId: 103, dok_DoDokNrPelny: "ZD 1/M/10/2026" })).toBe(
      "ZD 1/M/10/2026"
    );
  });

  it("nazwa „braki” bez numeru poprzedniego dokumentu — ZD braki z ogólnym podpisem", () => {
    expect(zdBackorderSourceNr({ dok_NrPelnyOryg: "Braki z zam." })).toBe("ZD");
  });

  it("zwykłe ZD i ZD wystawione do ZK klienta nie są brakami", () => {
    expect(zdBackorderSourceNr({ dok_NrPelnyOryg: "zamówienie tygodniowe" })).toBeNull();
    expect(zdBackorderSourceNr({ dok_NrPelnyOryg: null, dok_DoDokId: 104, dok_DoDokNrPelny: "ZK 55/M/10/2026" })).toBeNull();
    expect(zdBackorderSourceNr({ dok_NrPelnyOryg: "braki z zam.", dok_DoDokId: 105, dok_DoDokNrPelny: "ZK 56/M/10/2026" })).toBeNull();
  });
});
