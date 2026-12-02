import { describe, expect, it } from "vitest";
import { buildDeliveryDateMetaDisplay } from "@/lib/orders/delivery-date-meta-label";
import type { ZkWatchRowAttention } from "./zk-watch-row-attention";
import { deriveZkWatchRowDeliveryStatus, deriveZkWatchRowStatus, zkRowStatusRank, type ZkWatchRowDelivery } from "./zk-watch-row-status";

const TODAY = "2026-11-30";
const att = (kind: ZkWatchRowAttention["kind"], label: string = kind): ZkWatchRowAttention => ({ kind, label, title: `${label} - opis` });
const on = (iso: string, tone: ZkWatchRowDelivery["tone"] = "zd"): ZkWatchRowDelivery => ({
  display: buildDeliveryDateMetaDisplay(new Date(`${iso}T12:00:00`), { todayDateKey: TODAY }),
  tone,
});
const base = { attention: null, followUpDue: null, uncoveredCount: 0, deliveries: [] as ZkWatchRowDelivery[] };

describe("deriveZkWatchRowStatus", () => {
  it("do zamknięcia wygrywa z prośbą i dostawą, akcja handlowca", () => {
    const s = deriveZkWatchRowStatus({ ...base, attention: att("ready_to_close", "Do zamknięcia"), uncoveredCount: 2, deliveries: [on("2026-12-05")] });
    expect(s).toMatchObject({ kind: "close", tone: "success", label: "Do zamknięcia", needsAction: true });
  });

  it("regał bierze słowa z uwagi (to samo co okno i przewodnik)", () => {
    expect(deriveZkWatchRowStatus({ ...base, attention: att("regal_waiting", "Czeka na odbiór (2)"), uncoveredCount: 1 })).toMatchObject({
      kind: "regal",
      label: "Czeka na odbiór (2)",
    });
  });

  it("pozycje bez prośby przed przypomnieniem i dostawą, liczba w nawiasie od dwóch", () => {
    expect(deriveZkWatchRowStatus({ ...base, uncoveredCount: 1, followUpDue: att("follow_up_due") })?.label).toBe("Do prośby");
    expect(deriveZkWatchRowStatus({ ...base, uncoveredCount: 3, deliveries: [on("2026-12-05")] })).toMatchObject({ kind: "prosba", tone: "warning", label: "Do prośby (3)" });
  });

  it("przypomnienie z osobnego sygnału, gdy uwaga to coś słabszego", () => {
    expect(deriveZkWatchRowStatus({ ...base, attention: att("newly_added"), followUpDue: att("follow_up_due", "Przypomnienie · 28.11") })).toMatchObject({
      kind: "follow_up",
      label: "Przypomnienie",
      needsAction: true,
    });
  });

  it("czekanie na dostawę nie jest akcją handlowca; nowe ZK bez prośby i bez dostawy to tylko informacja", () => {
    expect(deriveZkWatchRowStatus({ ...base, deliveries: [on("2026-12-05")] })?.needsAction).toBe(false);
    expect(deriveZkWatchRowStatus({ ...base, attention: att("newly_added", "Nowe ZK") })).toMatchObject({ kind: "new_zk", needsAction: false });
    expect(deriveZkWatchRowStatus(base)).toBeNull();
  });

  it("archiwum bez stanu", () => {
    expect(deriveZkWatchRowStatus({ ...base, archived: true, attention: att("ready_to_close") })).toBeNull();
  });
});

describe("deriveZkWatchRowDeliveryStatus (termin)", () => {
  it("termin z ZD bez znaku, szacunek z „≈”", () => {
    expect(deriveZkWatchRowDeliveryStatus([on("2026-12-04")])?.label).toBe("Pt 04.12");
    expect(deriveZkWatchRowDeliveryStatus([on("2026-12-04", "default")])?.label).toBe("≈ Pt 04.12");
  });

  it("szacunek z historii bez roku w dacie („Wt 22.12”) to termin, nie „Bez terminu”", () => {
    const history: ZkWatchRowDelivery = { display: { primaryLabel: "Wt 22.12", detailLabel: "za 22 dni", overdue: false, title: "Szacunek z historii · Wt 22.12" }, tone: "default" };
    expect(deriveZkWatchRowDeliveryStatus([history], TODAY)).toMatchObject({ kind: "delivery", label: "≈ Wt 22.12" });
    // Szacunek 22.12 jest później niż termin ZD 09.12, więc to on mówi, kiedy klient dostanie całość.
    expect(deriveZkWatchRowDeliveryStatus([history, on("2026-12-09")], TODAY)?.label).toBe("≈ Wt 22.12");
  });

  it("kilka próśb: najpóźniejszy termin (kiedy klient dostanie całość)", () => {
    const s = deriveZkWatchRowDeliveryStatus([on("2026-12-09"), on("2026-12-02"), on("2026-12-05")]);
    expect(s?.label).toBe("Śr 09.12");
    expect(s?.title).toMatch(/najpóźniejsza z 3 próśb/);
  });

  it("którakolwiek prośba bez terminu = całość bez terminu", () => {
    const s = deriveZkWatchRowDeliveryStatus([on("2026-12-05"), { display: null, tone: "pending" }]);
    expect(s).toMatchObject({ kind: "delivery_unknown", label: "Bez terminu" });
    expect(s?.title).toMatch(/1 z 2 próśb/);
  });

  it("minięty szacunek z historii to „Bez terminu”, nie „Po terminie” (jak okno pozycji)", () => {
    const historyOverdue: ZkWatchRowDelivery = {
      display: { primaryLabel: "Brak terminu", detailLabel: "20.11.2026", overdue: true, title: "Szacunek minął 20.11.2026" },
      tone: "overdue",
    };
    expect(deriveZkWatchRowDeliveryStatus([historyOverdue])).toMatchObject({ kind: "delivery_unknown", label: "Bez terminu" });
    expect(deriveZkWatchRowDeliveryStatus([historyOverdue, on("2026-12-04")])?.label).toBe("Bez terminu");
  });

  it("którakolwiek po terminie = po terminie (czerwone)", () => {
    expect(deriveZkWatchRowDeliveryStatus([on("2026-12-05"), on("2026-11-20")])).toMatchObject({ kind: "delivery_overdue", tone: "danger", label: "Po terminie" });
  });

  it("samo pytanie o dostępność to nie „bez terminu”; przy zamówieniu obok liczy się termin zamówienia", () => {
    const info = { display: null, tone: "pending" as const, informacja: true };
    expect(deriveZkWatchRowDeliveryStatus([info])).toMatchObject({ kind: "informacja_pending", label: "Czeka na odpowiedź" });
    expect(deriveZkWatchRowDeliveryStatus([info, on("2026-12-04")])?.label).toBe("Pt 04.12");
  });

  it("brak próśb = brak stanu dostawy", () => {
    expect(deriveZkWatchRowDeliveryStatus([])).toBeNull();
  });
});

describe("zkRowStatusRank", () => {
  it("zamknięcie przed prośbą, prośba przed dostawą, brak stanu na końcu", () => {
    const r = (kind: Parameters<typeof deriveZkWatchRowStatus>[0]) => zkRowStatusRank(deriveZkWatchRowStatus(kind));
    expect(r({ ...base, attention: att("ready_to_close") })).toBeLessThan(r({ ...base, uncoveredCount: 1 }));
    expect(r({ ...base, uncoveredCount: 1 })).toBeLessThan(r({ ...base, deliveries: [on("2026-12-05")] }));
    expect(r(base)).toBeGreaterThan(r({ ...base, attention: att("newly_added") }));
  });
});
