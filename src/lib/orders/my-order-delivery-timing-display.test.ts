import { addDays } from "date-fns";
import { describe, expect, it } from "vitest";
import type { MyOrderRow } from "./my-order-presenter";
import { formatDateString } from "@/lib/orders/dates";
import { todayInWarsaw } from "@/lib/time/warsaw";
import { MY_ORDER_HISTORY_ESTIMATE_MIXED_ZD_GROUP_DETAIL, MY_ORDER_HISTORY_ESTIMATE_TITLE, MY_ORDER_HISTORY_ESTIMATE_ZD_PENDING_REPLACE_DETAIL } from "@/lib/orders/my-order-history-estimate-copy";
import {
  ZD_ETA_TIMING_TITLE_NO_MATCH,
  ZD_ETA_TIMING_TITLE_PENDING,
} from "@/lib/orders/my-order-zd-eta-copy";
import {
  buildMyOrderDeliveryTimingDisplay,
  parseMyOrderTimingLabel,
  shouldShowMyOrderCollapsedDeliveryTiming,
  shouldShowMyOrderExpandedDeliveryTiming,
} from "./my-order-delivery-timing-display";

function row(extra: Partial<MyOrderRow> = {}): MyOrderRow {
  return {
    id: "1",
    kind: "zamowienie",
    lineCount: 1,
    lines: [],
    submittedLabel: "01.05",
    supplierName: "Dostawca",
    product: "P",
    symbol: null,
    quantityLabel: "2 szt.",
    progressLabel: null,
    statusTitle: "Zamówione",
    statusDetail: null,
    timingLabel: "ok. 10.05.2026 (~5 dni rob.)",
    badgeVariant: "info",
    rowColor: "#fff",
    orderIds: ["1"],
    acknowledgeMode: "none",
    pickupPendingCount: 0,
    pickupPendingIds: [],
    pickupTeethPendingIds: [],
    pickupShelfPendingIds: [],
    pickupReadyTotal: 0,
    pickupAcknowledgedCount: 0,
    canCancelBySales: false,
    salesCancelPhase: null,
    salesCancelOrderIds: [],
    cancelNoticeOrderIds: [],
    cancelledAckOrderIds: [],
    clientLabel: null,
    supplierId: "s",
    salesPersonId: "sp",
    requestKind: "zamowienie",
    canEditBySales: false,
    headline: "Zamówione - czekamy na dostawę",
    headlineTone: "info",
    subline: null,
    requestNote: null,
    procurementCancelNote: null,
    ...extra,
  };
}

describe("my-order-delivery-timing-display", () => {
  it("parsuje timingLabel", () => {
    expect(parseMyOrderTimingLabel("ok. 10.05.2026 (~5 dni rob.) · mało historii · po terminie")).toEqual({
      estimate: "ok. 10.05.2026 (~5 dni rob.)",
      overdue: true,
      lowConfidence: true,
    });
  });

  it("zęby: tytuł Planowana dostawa (nie Termin z historii dostaw)", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        isTeeth: true,
        timingLabel: "Planowana dostawa: 18.03.2026 · ~4 dni rob.",
      })
    );
    expect(display?.title).toBe("Planowana dostawa");
    expect(display?.estimate).toContain("18.03.2026");
    expect(display?.title).not.toBe(MY_ORDER_HISTORY_ESTIMATE_TITLE);
  });

  it("zęby: detail ze źródła stałego ETA", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        isTeeth: true,
        teethEtaSource: "fixed",
        timingLabel: "Planowana dostawa: 18.03.2026 · ~4 dni rob.",
      })
    );
    expect(display?.detail).toBe("Termin ustalony dla dostawcy");
  });

  it("zęby: detail ze źródła historii", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        isTeeth: true,
        teethEtaSource: "history",
        timingLabel: "Planowana dostawa: 18.03.2026 · ~5 dni rob.",
      })
    );
    expect(display?.detail).toBe("Na podstawie historii dostaw zębów");
  });

  it("buduje blok dla opóźnienia", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({ timingLabel: "ok. 10.05.2026 (~5 dni rob.) · po terminie" })
    );
    expect(display?.title).toBe("Brak aktualnego terminu");
    expect(display?.estimate).toBe("");
    expect(display?.tone).toBe("overdue");
    expect(display?.urgencyLabel).toBeNull();
  });

  it("buduje blok gdy sync nie znalazł terminu ZD", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: "ok. 10.05.2026 (~5 dni rob.) · po terminie",
        zdEtaNoMatch: true,
      })
    );
    expect(display?.title).toBe(ZD_ETA_TIMING_TITLE_NO_MATCH);
    // Tytuł mówi „brak terminu” — bez powtórki w drugiej linii.
    expect(display?.estimate).toBe("");
    expect(display?.detail).toBe("W dokumencie ZD u dostawcy nie ma terminu, a termin z historii już minął.");
    expect(display?.urgency).toBe("overdue");
    expect(display?.urgencyLabel).toBeNull();
  });

  it("bez terminu w ZD, ale z datą z historii: tytuł mówi, skąd jest data", () => {
    const future = formatDateString(addDays(todayInWarsaw(), 5));
    const display = buildMyOrderDeliveryTimingDisplay(
      row({ timingLabel: `ok. ${future} (~5 dni rob.)`, zdEtaNoMatch: true })
    );
    expect(display?.title).toBe(MY_ORDER_HISTORY_ESTIMATE_TITLE);
    expect(display?.estimate).not.toBe("");
    expect(display?.detail).toBe(
      "Dostawca nie podał terminu w zamówieniu (ZD), więc datę szacujemy z poprzednich dostaw."
    );
  });

  it("buduje blok oczekiwania na sync ZD", () => {
    // Data liczona od „dziś”: wpisana na sztywno minęła 22.12.2026 i test zaczął padać.
    const future = formatDateString(addDays(todayInWarsaw(), 10), "dd.MM.yyyy");
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: `ok. ${future} (~5 dni rob.)`,
        zdEtaPending: true,
      })
    );
    // Obok tytułu stoi data z historii, więc tytuł ją nazywa; o sprawdzaniu mówi druga linia.
    expect(display?.title).toBe(MY_ORDER_HISTORY_ESTIMATE_TITLE);
    expect(display?.estimate).toContain(future);
    expect(display?.detail).toBe(MY_ORDER_HISTORY_ESTIMATE_ZD_PENDING_REPLACE_DETAIL);
  });

  it("pending z przeterminowanym szacunkiem - brak informacji o dostawie", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: "ok. 10.05.2026 (~5 dni rob.) · po terminie",
        zdEtaPending: true,
      })
    );
    // Tytuł i druga linia mówią wszystko; w miejscu daty nie stoi już zdanie „brak informacji”.
    expect(display?.title).toBe(ZD_ETA_TIMING_TITLE_PENDING);
    expect(display?.estimate).toBe("");
    expect(display?.detail).toContain("Termin z historii minął");
  });

  it("pokazuje pending bez statystycznego ETA", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: null,
        zdEtaPending: true,
      })
    );
    expect(display?.title).toBe(ZD_ETA_TIMING_TITLE_PENDING);
    expect(display?.estimate).toBe("");
    expect(shouldShowMyOrderExpandedDeliveryTiming(row({ timingLabel: null, zdEtaPending: true }), true)).toBe(
      true
    );
  });

  it("nie pokazuje badge pilności dla jutra - tylko neutralne meta ZD", () => {
    const tomorrowKey = formatDateString(addDays(todayInWarsaw(), 1));
    const tomorrowPl = formatDateString(addDays(todayInWarsaw(), 1), "dd.MM.yyyy");
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: `${tomorrowPl} · ZD/1`,
        zdFulfillment: {
          deadline: tomorrowKey,
          dokNr: "ZD/1",
          syncedAt: null,
          source: "zd",
        },
      })
    );
    expect(display?.urgencyLabel).toBeNull();
    expect(display?.tone).toBe("zd-sourced");
    expect(display?.estimate).toContain("ZD/1");
    expect(display?.detail ?? "").not.toContain("ZD/1");
  });

  it("buduje blok dla terminu z ZD", () => {
    const futureKey = formatDateString(addDays(todayInWarsaw(), 14));
    const futurePl = formatDateString(addDays(todayInWarsaw(), 14), "dd.MM.yyyy");
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: `${futurePl} · ZD/81/2026`,
        zdFulfillment: {
          deadline: futureKey,
          dokNr: "ZD/81/2026",
          syncedAt: "2026-06-18T08:00:00Z",
          source: "zd",
        },
      })
    );
    expect(display?.title).toBe("Planowana dostawa");
    expect(display?.tone).toBe("zd-sourced");
    expect(display?.estimate).toContain("ZD/81/2026");
    expect(display?.detail ?? "").not.toContain("zaktualizowano");
  });

  it("dokNr w estimate - bez powtórzenia w detail", () => {
    const deadlineKey = formatDateString(addDays(todayInWarsaw(), 5));
    const deadlinePl = formatDateString(addDays(todayInWarsaw(), 5), "dd.MM.yyyy");
    const syncedKey = formatDateString(addDays(todayInWarsaw(), -1));
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: `${deadlinePl} · ZD 173/M/06/2026`,
        zdFulfillment: {
          deadline: deadlineKey,
          dokNr: "ZD 173/M/06/2026",
          syncedAt: `${syncedKey}T08:00:00Z`,
          source: "zd",
        },
        zdEtaNoMatch: true,
      })
    );
    expect(display?.estimate).toContain("ZD 173/M/06/2026");
    expect(display?.detail ?? "").not.toContain("ZD 173/M/06/2026 ·");
    expect(display?.detail ?? "").not.toContain("zaktualizowano");
  });

  it("grupa mieszana - callout ZD z podpowiedzią o szacunku przy produktach", () => {
    const deadlineKey = formatDateString(addDays(todayInWarsaw(), 5));
    const deadlinePl = formatDateString(addDays(todayInWarsaw(), 5), "dd.MM.yyyy");
    const syncedKey = formatDateString(addDays(todayInWarsaw(), -2));
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: `${deadlinePl} · ZD 173/M/06/2026`,
        zdFulfillment: {
          deadline: deadlineKey,
          dokNr: "ZD 173/M/06/2026",
          syncedAt: `${syncedKey}T08:00:00Z`,
          source: "zd",
        },
        zdEtaNoMatch: true,
      })
    );
    expect(display?.title).toBe("Planowana dostawa");
    expect(display?.estimate).toContain(deadlinePl);
    expect(display?.detail).toContain(MY_ORDER_HISTORY_ESTIMATE_MIXED_ZD_GROUP_DETAIL);
  });

  it("w rozwinięciu wymienia wszystkie terminy ZD", () => {
    const display = buildMyOrderDeliveryTimingDisplay(
      row({
        timingLabel: "15.07.2026 · ZD/1",
        zdFulfillment: {
          deadline: "2026-07-15",
          dokNr: "ZD/1",
          syncedAt: "2026-06-18T08:00:00Z",
          source: "zd",
          slots: [
            { deadline: "2026-07-15", dokNr: "ZD/1", count: 1 },
            { deadline: "2026-07-22", dokNr: "ZD/2", count: 1 },
          ],
        },
      })
    );
    expect(display?.detail).toBe("2 terminy: 15.07.2026 · 22.07.2026");
  });

  it("pokazuje blok w rozwinięciu dla planowanej daty zamówienia u dostawcy", () => {
    expect(
      shouldShowMyOrderExpandedDeliveryTiming(
        row({
          timingLabel: null,
          zdFulfillment: null,
          plannedOrderDate: {
            caption: "Planowe zamówienie",
            label: "08.09.2026",
            badgeVariant: "default",
            title: "Planowe zamówienie 08.09.2026",
          },
        }),
        true
      )
    ).toBe(true);
  });

  it("pokazuje blok w rozwinięciu dla zamówienia z ETA", () => {
    expect(shouldShowMyOrderExpandedDeliveryTiming(row(), true)).toBe(true);
    expect(shouldShowMyOrderExpandedDeliveryTiming(row(), false)).toBe(false);
    expect(shouldShowMyOrderExpandedDeliveryTiming(row({ kind: "informacja" }), true)).toBe(
      false
    );
    expect(
      shouldShowMyOrderExpandedDeliveryTiming(
        row({ acknowledgeMode: "pickup", pickupPendingCount: 1 }),
        true
      )
    ).toBe(false);
  });

  it("pokazuje blok ZD dla informacja bez showProgress", () => {
    const zdFulfillment = {
      deadline: "2026-07-15",
      dokNr: "ZD/1/2026",
      syncedAt: null,
      source: "zd" as const,
    };
    expect(
      shouldShowMyOrderExpandedDeliveryTiming(
        row({ kind: "informacja", zdFulfillment, timingLabel: "15.07.2026 · ZD/1/2026", statusTitle: "Oczekiwanie na magazyn" }),
        false
      )
    ).toBe(true);
    expect(
      shouldShowMyOrderExpandedDeliveryTiming(
        row({ kind: "informacja", zdFulfillment, statusTitle: "Dostępne" }),
        false
      )
    ).toBe(false);
  });

  it("ukrywa planowaną dostawę w sekcji potwierdzenia odbioru", () => {
    expect(
      shouldShowMyOrderCollapsedDeliveryTiming({
        acknowledgeMode: "pickup",
        pickupPendingCount: 2,
        cancelledAckOrderIds: [],
        cancelNoticeOrderIds: [],
        zdFulfillment: null,
      })
    ).toBe(false);
    expect(
      shouldShowMyOrderCollapsedDeliveryTiming({
        acknowledgeMode: "availability",
        pickupPendingCount: 1,
        cancelledAckOrderIds: [],
        cancelNoticeOrderIds: [],
        zdFulfillment: null,
      })
    ).toBe(false);
    expect(
      shouldShowMyOrderCollapsedDeliveryTiming({
        acknowledgeMode: "none",
        pickupPendingCount: 0,
        cancelledAckOrderIds: [],
        cancelNoticeOrderIds: [],
        zdFulfillment: null,
      })
    ).toBe(true);
  });

  it("pokazuje termin ZD przy zamówieniu oczekującym na dostawę", () => {
    expect(
      shouldShowMyOrderCollapsedDeliveryTiming({
        acknowledgeMode: "none",
        pickupPendingCount: 0,
        cancelledAckOrderIds: [],
        cancelNoticeOrderIds: [],
        zdFulfillment: {
          deadline: "2026-06-26",
          dokNr: "ZD 1/M/06/2026",
          syncedAt: null,
          source: "zd",
        },
      })
    ).toBe(true);
  });
});
