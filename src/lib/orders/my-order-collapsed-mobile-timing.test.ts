import { describe, expect, it, vi } from "vitest";
import type { MyOrderRow } from "./my-order-presenter";
import {
  formatCollapsedDeliveryTimingLabel,
  myOrderCollapsedMobileTiming,
} from "./my-order-collapsed-mobile-timing";
import { createTestMyOrderRow } from "./test-fixtures";

function row(extra: Partial<MyOrderRow> = {}): MyOrderRow {
  return createTestMyOrderRow({ timingLabel: "ok. 10.05.2026 (~5 dni rob.)", ...extra });
}

describe("formatCollapsedDeliveryTimingLabel", () => {
  it("formatuje szacunek jako czytelną etykietę", () => {
    expect(formatCollapsedDeliveryTimingLabel(row())).toBe("Brak terminu");
  });

  it("formatuje informację z e-maila", () => {
    expect(
      formatCollapsedDeliveryTimingLabel(
        row({
          kind: "informacja",
          requestKind: "informacja",
          timingLabel: "E-mail 18.06.2026",
        })
      )
    ).toBe("Dostępne od · 18.06.2026");
  });

  it.each([
    ["2026-12-30", "2026-12-31", "Czw 31.12 · jutro"],
    ["2026-12-31", "2027-01-01", "Pt 01.01.2027 · jutro"],
  ])("preferuje termin ZD nad szacunkiem, dziś %s", (today, deadline, label) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(today + "T12:00:00Z"));
      expect(
        formatCollapsedDeliveryTimingLabel(
          row({
            timingLabel: "ok. 10.05.2026 (~5 dni rob.)",
            zdFulfillment: {
              deadline,
              dokNr: "ZD/1/2026",
              syncedAt: null,
              source: "zd",
            },
          })
        )
      ).toBe(label);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("myOrderCollapsedMobileTiming", () => {
  it("pokazuje sformatowany termin na mobile gdy istotny i brak subline", () => {
    expect(
      myOrderCollapsedMobileTiming(row(), {
        expanded: false,
        showProgress: true,
        collapsedSubline: null,
      })
    ).toBe("Brak terminu");
  });

  it("nie duplikuje subline", () => {
    expect(
      myOrderCollapsedMobileTiming(row(), {
        expanded: false,
        showProgress: true,
        collapsedSubline: "Brak informacji o planowanej dostawie",
      })
    ).toBeNull();
  });

  it("ukrywa po rozwinięciu", () => {
    expect(
      myOrderCollapsedMobileTiming(row(), {
        expanded: true,
        showProgress: true,
        collapsedSubline: null,
      })
    ).toBeNull();
  });

  it("nie pokazuje terminu na mobile w sekcji potwierdzenia odbioru", () => {
    expect(
      myOrderCollapsedMobileTiming(
        row({
          acknowledgeMode: "pickup",
          pickupPendingCount: 1,
          timingLabel: "ok. 10.05.2026 (~5 dni rob.)",
        }),
        { expanded: false, showProgress: true, collapsedSubline: null }
      )
    ).toBeNull();
  });
});
