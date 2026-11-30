/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ZkInboxItem } from "@/app/actions/zk-from-mail";

const inbox = vi.fn();
const openMail = vi.fn();
vi.mock("@/app/actions/zk-from-mail", () => ({
  actionZkMailInbox: (...a: unknown[]) => inbox(...a),
  actionZkMailOpen: (...a: unknown[]) => openMail(...a),
}));

import { ZkMailPicker } from "@/components/sales/ZkMailPicker";

afterEach(() => {
  cleanup();
  inbox.mockReset();
  openMail.mockReset();
});

const item = (over: Partial<ZkInboxItem>): ZkInboxItem => ({
  id: "m1",
  fromName: "Pracownia Alfa",
  fromEmail: "lab@alfa-lab.pl",
  senderKind: "external",
  subject: "Zamówienie 16.11",
  receivedAt: "2026-11-16T10:00:00Z",
  snippet: "",
  hasAttachment: false,
  orderLike: true,
  clientName: "Alfa Lab Sp. z o.o.",
  ...over,
});

async function renderConnected(items: ZkInboxItem[], onPicked = vi.fn()) {
  inbox.mockResolvedValue({ ok: true, state: "connected", email: "jan@example.com", items });
  await act(async () => {
    render(<ZkMailPicker connected selectedId={null} onPicked={onPicked} />);
  });
  return onPicked;
}

describe("ZkMailPicker", () => {
  it("bez połączenia: przycisk „Połącz Gmail” i zdanie o tym, co OnTime robi z pocztą", () => {
    render(<ZkMailPicker connected={false} selectedId={null} onPicked={vi.fn()} />);
    expect(screen.getByText(/Nic nie wysyła i niczego nie zmienia w skrzynce/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Połącz Gmail" }).getAttribute("href")).toBe("/api/google/connect?returnTo=/zk/z-maila");
    expect(inbox).not.toHaveBeenCalled();
  });

  it("lista: grupa zamówień z liczbą, jeden status na wiersz, pozostałe zwinięte", async () => {
    await renderConnected([
      item({}),
      item({ id: "m2", clientName: null, fromName: "", fromEmail: "nowy@beta.pl", subject: "Zamówienie Warszawa" }),
      item({ id: "m3", senderKind: "own", clientName: null, fromName: "Kolega", fromEmail: "kolega@mikran.com", subject: "Fwd: zamówienie" }),
      item({ id: "m4", orderLike: false, clientName: null, fromName: "Newsletter", subject: "Szkolenie" }),
    ]);
    expect(screen.getByText("Wyglądają na zamówienie (3)")).toBeTruthy();
    expect(screen.getByText("Klient w Subiekcie")).toBeTruthy();
    // Nowy adres: mail od nieznanego nadawcy i newsletter w „Pozostałych”.
    expect(screen.getAllByText("Nowy adres")).toHaveLength(2);
    expect(screen.getByText("Przekazany")).toBeTruthy();
    expect(screen.getByText("Pozostałe maile (1)")).toBeTruthy();
    expect(screen.getByText("Maile z ostatnich 14 dni · jan@example.com")).toBeTruthy();
  });

  it("klik w mail otwiera go i oddaje treść do analizy", async () => {
    const onPicked = await renderConnected([item({})]);
    openMail.mockResolvedValue({ ok: true, text: "Od: x", subject: "Zamówienie 16.11", from: "x", receivedAt: "2026-11-16T10:00:00Z", attachments: [] });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Alfa Lab Sp\. z o\.o\./ }));
    });
    expect(openMail).toHaveBeenCalledWith("m1");
    expect(onPicked).toHaveBeenCalledWith(expect.objectContaining({ id: "m1", text: "Od: x" }));
  });

  it("pusta skrzynka i błąd pobierania mówią, co zrobić dalej", async () => {
    await renderConnected([]);
    expect(screen.getByText(/Brak maili z ostatnich 14 dni/)).toBeTruthy();
    cleanup();
    inbox.mockResolvedValue({ ok: false, message: "Gmail nie odpowiada." });
    await act(async () => {
      render(<ZkMailPicker connected selectedId={null} onPicked={vi.fn()} />);
    });
    expect(screen.getByText("Nie udało się pobrać maili")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spróbuj ponownie" })).toBeTruthy();
  });

  it("wygasła zgoda: karta „Połącz Gmail ponownie”", async () => {
    inbox.mockResolvedValue({ ok: true, state: "reconnect" });
    await act(async () => {
      render(<ZkMailPicker connected selectedId={null} onPicked={vi.fn()} />);
    });
    expect(screen.getByRole("link", { name: "Połącz Gmail ponownie" })).toBeTruthy();
  });
});
