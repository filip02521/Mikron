/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SalesZkWatch } from "@/types/database";
import type { ZkWatchOrderHints } from "@/lib/sales/zk-watch-order-link";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/zk" }));
vi.mock("@/app/actions/sales-notepad", () => ({
  actionRefreshZkWatchFromSubiekt: vi.fn(),
  actionRestoreZkWatch: vi.fn(),
  actionDeleteArchivedZkWatch: vi.fn(),
  actionUpdateZkWatchFollowUp: vi.fn(),
}));

const { ZkWatchCard } = await import("./ZkWatchCard");

afterEach(() => cleanup());

const watch = (extra: Partial<SalesZkWatch> = {}): SalesZkWatch =>
  ({
    id: "w1",
    sales_person_id: "sp1",
    subiekt_dok_id: 1,
    zk_number: "ZK 565/M/08/2026",
    client_label: "Gabinet Przykładowy · Łódź",
    client_kh_id: 42,
    amount_net: null,
    amount_gross: 140,
    zk_issued_at: "2026-08-05T10:00:00Z",
    note: null,
    line_summary: "Gips klasa IV 25 kg",
    line_checks: [],
    subiekt_snapshot: null,
    follow_up_at: null,
    closed_at: null,
    archived_at: null,
    created_at: "",
    updated_at: "",
    ...extra,
  }) as SalesZkWatch;

const hints = (extra: Partial<ZkWatchOrderHints> = {}): ZkWatchOrderHints => ({
  matchingOpenRequestCount: 0,
  matchingOpenRequestIds: [],
  matchedDeliveredLineKeys: [],
  allLinesMatchedByOrders: false,
  lineCoverageByKey: {},
  uncoveredLineKeys: [],
  openProsbaCoveredLineKeys: [],
  prosbaScopeConfigured: true,
  inStockLineKeys: [],
  regalWaitingLineKeys: [],
  informacjaReadyLineKeys: [],
  informacjaAcknowledgedLineKeys: [],
  scopeExcludedLineKeys: [],
  ...extra,
});

describe("ZkWatchCard (widok handlowca)", () => {
  it("klient jest tytułem wiersza, numer ZK i towar pod nim; bez etykiet pól", () => {
    render(<ZkWatchCard watch={watch()} orderHints={hints()} />);
    // Tytuł wiersza: pierwszy akapit tożsamości, waga pozycji listy (font-semibold).
    expect(screen.getByText("Gabinet Przykładowy · Łódź").closest("p")?.className).toMatch(/font-semibold/);
    expect(screen.getByText("565/M/08/2026")).toBeTruthy();
    for (const label of ["Klient", "Towar", "Pozycje", "Notatka"]) expect(screen.queryByText(label)).toBeNull();
  });

  it("zrealizowane w Subiekcie: stan „Do zamknięcia” i przycisk „Zamknij ZK”, bez przycisku prośby", () => {
    const onClose = vi.fn();
    const w = watch({ subiekt_snapshot: { dok_Status: 8 } as never });
    render(<ZkWatchCard watch={w} orderHints={hints({ uncoveredLineKeys: ["1"] })} onRequestCloseWatch={onClose} />);
    expect(screen.getByText("Do zamknięcia")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zamknij ZK" }));
    expect(onClose).toHaveBeenCalledWith(w);
    expect(screen.queryByText(/Zgłoś prośbę|Uzupełnij/)).toBeNull();
  });

  it("podgląd tylko do odczytu: stan „Do zamknięcia” bez przycisku zamknięcia i bez prośby", () => {
    render(
      <ZkWatchCard watch={watch({ subiekt_snapshot: { dok_Status: 8 } as never })} orderHints={hints()} readOnly onRequestCloseWatch={vi.fn()} />
    );
    expect(screen.getByText("Do zamknięcia")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Zamknij ZK" })).toBeNull();
    expect(screen.queryByText(/Zgłoś prośbę/)).toBeNull();
  });

  it("towar na regale: stan „Czeka na odbiór” i akcja „Odbierz w Moje”", () => {
    render(<ZkWatchCard watch={watch()} orderHints={hints({ regalWaitingLineKeys: ["1"] })} />);
    expect(screen.getByText("Czeka na odbiór")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Odbierz w Moje/ })).toBeTruthy();
  });

  it("archiwum: kolumna stanu mówi, kiedy zamknięto", () => {
    render(<ZkWatchCard watch={watch({ closed_at: "2026-06-02T10:00:00Z" })} orderHints={hints()} archived />);
    expect(screen.getByText(/Zamknięte 02\.06\.2026/)).toBeTruthy();
  });
});
