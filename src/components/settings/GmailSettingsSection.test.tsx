/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/gmail", () => ({
  actionDisconnectGmail: vi.fn(),
  actionSaveEmailSignature: vi.fn(),
}));

import { GmailSettingsSection } from "@/components/settings/GmailSettingsSection";

afterEach(() => cleanup());

describe("GmailSettingsSection", () => {
  it("handlowiec (read): opis tylko odczytu, bez podpisu do wysyłki", () => {
    render(<GmailSettingsSection connectedEmail="jan@example.com" canReadReplies signature="" purpose="read" />);
    expect(screen.getByText(/Nic nie wysyła i niczego nie zmienia w skrzynce/)).toBeTruthy();
    expect(screen.queryByText("Podpis w mailach z OnTime")).toBeNull();
    expect(screen.queryByText(/Wysłanych/)).toBeNull();
  });

  it("handlowiec bez połączenia: przycisk łączenia i zdanie o mailach z zamówieniami", () => {
    render(<GmailSettingsSection connectedEmail={null} signature="" purpose="read" />);
    expect(screen.getByText(/wybierać maile z zamówieniami klientów/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Połącz z Gmailem/ }).getAttribute("href")).toContain("/api/google/connect");
  });

  it("handlowiec w pilotażu cienia: opis mówi, że OnTime sam czyta nowe maile i co zapisuje", () => {
    render(<GmailSettingsSection connectedEmail="jan@example.com" canReadReplies signature="" purpose="read" shadowLearning />);
    expect(screen.getByText(/co 2 godziny sam czyta nowe maile/)).toBeTruthy();
    expect(screen.getByText(/nadawcę, temat i odczytane pozycje, na 90 dni/)).toBeTruthy();
    expect(screen.queryByText(/czyta tylko ten, który otworzysz/)).toBeNull();
  });

  it("handlowiec poza pilotażem: „czyta tylko ten, który otworzysz”", () => {
    render(<GmailSettingsSection connectedEmail="jan@example.com" canReadReplies signature="" purpose="read" />);
    expect(screen.getByText(/czyta tylko ten, który otworzysz/)).toBeTruthy();
  });

  it("zakupy (send): jak dotąd — wysyłka i podpis", () => {
    render(<GmailSettingsSection connectedEmail="jan@example.com" canReadReplies signature="" />);
    expect(screen.getByText(/Wysyłanie zamówień i odpowiedzi do dostawców/)).toBeTruthy();
    expect(screen.getByText("Podpis w mailach z OnTime")).toBeTruthy();
  });
});
