/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const contact = vi.hoisted(() => ({ notes: "MAILOWO" }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/actions/zd-estimate", () => ({
  actionGetSupplierContact: vi.fn(async () => ({
    ok: true,
    notes: contact.notes,
    mails: "biuro@example.com",
    extra_info: "sklep.example.com",
    location: "POLSKA",
  })),
  actionGetZdEstimateScheduleMarkContext: vi.fn(async () => ({ ok: true, canMark: true, due: true, message: null })),
  actionUndoZdEstimateDailyPanelChange: vi.fn(),
  actionZdEstimateSupplierEta: vi.fn(async () => ({ ok: true, eta: null })),
  actionMarkZdAutoProposalSentManually: vi.fn(),
  actionMarkZdEstimateIndividualsGlowne: vi.fn(),
  actionMarkZdEstimateSupplierOrdered: vi.fn(),
}));
vi.mock("@/app/actions/gmail", () => ({
  actionGmailStatus: vi.fn(async () => ({ configured: true, email: "zakupy@example.com", signature: "" })),
  actionZdSupplierEmailSent: vi.fn(async () => null),
  actionSendZdToSupplier: vi.fn(),
}));
vi.mock("@/app/actions/zd-send", () => ({
  actionSetZdTerminAfterSend: vi.fn(),
  actionZdSendPlan: vi.fn(async () => ({
    ok: true,
    dokNr: "ZD 9/M/12/2026",
    termin: null,
    today: "2026-12-14",
    usesSupplierForm: false,
    inZd: [],
    notInZd: [],
  })),
}));
vi.mock("@/app/actions/supplier-preview", () => ({ actionGetSupplierPreview: vi.fn(async () => ({ ok: false, message: "-" })) }));

import { ZdEstimatePostCreatePanel } from "./ZdEstimatePostCreatePanel";
import { buildZdPostCreateSessionFromCreate, emptyZdPostCreateMarkFreeze } from "@/lib/orders/zd-estimate-post-create";

// Załącznik ZD w trybie mailowym — bez sieci w teście.
globalThis.fetch = vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;

afterEach(() => cleanup());

function renderPanel(notes: string) {
  contact.notes = notes;
  const session = buildZdPostCreateSessionFromCreate({
    supplierId: "s1",
    supplierName: "Omega Łyżki",
    fromDaily: true,
    dokId: 9,
    dokNrPelny: "ZD 9/M/12/2026",
    lineCount: 1,
    snapshotOk: true,
    previewLines: [{ twId: 1, symbol: "X1", nazwa: "Łyżka", ilosc: 2, packagingHint: null }],
    markFreeze: emptyZdPostCreateMarkFreeze(),
    createdAtMs: 1,
  });
  render(<ZdEstimatePostCreatePanel session={session} onDismiss={() => undefined} onOpenLink={() => undefined} />);
}

describe("okno po utworzeniu ZD: sposób zamawiania z karty dostawcy", () => {
  it("karta „Przez internet”: bez gotowego maila, „Wysłałem ręcznie” jako główna akcja i zdanie, gdzie zamówić", async () => {
    renderPanel("PRZEZ INTERNET");
    expect(await screen.findByText(/zamawiamy przez stronę/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Podgląd maila/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Czekam na dokument|Wyślij i ustaw termin/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Wysłałem ręcznie" })).toBeTruthy();
  });

  it("kontrola — karta „Mailowo”: mail z OnTime jak dotąd", async () => {
    renderPanel("MAILOWO");
    expect(await screen.findByRole("button", { name: /Podgląd maila/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Czekam na dokument|Wyślij i ustaw termin/ })).toBeTruthy();
    expect(screen.queryByText(/zamawiamy przez stronę/)).toBeNull();
  });
});
