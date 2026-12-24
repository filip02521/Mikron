/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ZdAutoProposal } from "@/lib/data/zd-auto-proposals";

const createNow = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/app/actions/zd-estimate", () => ({
  actionCreateZdAutoProposalNow: (...a: unknown[]) => createNow(...a),
  actionAcceptZdAutoProposal: vi.fn(),
  actionGetZdAutoProposalProsby: vi.fn(),
}));

import { ZdAutoProposalSheet } from "./ZdAutoProposalSheet";

afterEach(() => {
  cleanup();
  createNow.mockReset();
});

const morning = (createdAt: string): ZdAutoProposal => ({
  id: "11111111-1111-4111-8111-111111111111",
  supplierId: "22222222-2222-4222-8222-222222222222",
  createdAt,
  policy: { strategy: "max30_90", targetDays: 25, cycleDays: 7 },
  dataOd: "2026-11-14",
  dataDo: "2026-12-14",
  lines: [{ twId: 7, symbol: "S-100", nazwa: "Folia testowa", zdUnits: 4, pieces: 4, unitLabel: "szt", priceNet: 10, prosbaPieces: 0, floor: false }],
  lineCount: 1,
  valueNet: 40,
  status: "pending",
  decidedAt: null,
  decisionNote: null,
  dokId: null,
  finalLines: null,
  serviceOrderIds: [],
  deferredReason: null,
  flags: [],
  supplierTerms: null,
  origin: "night",
  refreshedAt: null,
  originalLines: null,
  createAttemptedAt: null,
  createOutcomeNote: null,
});

describe("panel propozycji automatu — przeliczenie przy otwarciu", () => {
  it("lista sprzed godziny przelicza się; błąd przeliczenia zostawia listę z ostrzeżeniem", async () => {
    createNow.mockResolvedValue({ ok: false, message: "Brak połączenia z Subiektem." });
    const old = new Date(Date.now() - 4 * 3600_000).toISOString();
    render(<ZdAutoProposalSheet supplierId="22222222-2222-4222-8222-222222222222" supplierName="Dostawca A" morning={morning(old)} onClose={() => {}} />);
    expect(createNow).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Nie udało się przeliczyć na aktualnych stanach \(Brak połączenia z Subiektem\)/)).toBeTruthy();
    expect(screen.getAllByText("Folia testowa").length).toBeGreaterThan(0);
  });

  it("brak czegokolwiek do zamówienia — mówi, że propozycja wygasła", async () => {
    createNow.mockResolvedValue({ ok: true, proposal: null });
    const old = new Date(Date.now() - 4 * 3600_000).toISOString();
    render(<ZdAutoProposalSheet supplierId="22222222-2222-4222-8222-222222222222" supplierName="Dostawca A" morning={morning(old)} onClose={() => {}} />);
    expect(await screen.findByText(/nie ma nic do zamówienia - propozycja wygasła/)).toBeTruthy();
  });

  it("lista z ostatniej godziny — bez przeliczania", () => {
    render(
      <ZdAutoProposalSheet
        supplierId="22222222-2222-4222-8222-222222222222"
        supplierName="Dostawca A"
        morning={morning(new Date(Date.now() - 10 * 60_000).toISOString())}
        onClose={() => {}}
      />
    );
    expect(createNow).not.toHaveBeenCalled();
    expect(screen.getAllByText("Folia testowa").length).toBeGreaterThan(0);
  });

  it("korekty z firmy AI są wstawione w pola, z powodem", () => {
    const p = morning(new Date(Date.now() - 10 * 60_000).toISOString());
    p.policy.firma = { zapisano: p.createdAt, powod: "Dostawca ma przerwę do 4 stycznia", ilosci: { "7": [4, 9] } };
    render(<ZdAutoProposalSheet supplierId="22222222-2222-4222-8222-222222222222" supplierName="Dostawca A" morning={p} onClose={() => {}} />);
    expect(screen.getByText(/Korekty z firmy AI: 1 pozycja wstawiona\. Powód: Dostawca ma przerwę/)).toBeTruthy();
    expect(screen.getAllByDisplayValue("9").length).toBeGreaterThan(0);
  });
});
