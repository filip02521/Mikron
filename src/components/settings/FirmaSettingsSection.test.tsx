/**
 * @vitest-environment happy-dom
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const set = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/firma-settings", () => ({ actionSetFirmaWrites: set }));
import { FirmaSettingsSection } from "@/components/settings/FirmaSettingsSection";

afterEach(() => cleanup());
const toggle = () => screen.getByRole("switch") as HTMLInputElement;

it("włączenie woła zapis, a odmowa jest widoczna", async () => {
  set.mockResolvedValue({ ok: false, message: "Zapis jest włączony na koncie: a@firma.example." });
  render(<FirmaSettingsSection mine={false} otherEmail={null} canTakeOver={false} />);
  fireEvent.click(toggle());
  expect(set).toHaveBeenCalledWith(true);
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("a@firma.example"));
});

it("cudzy zapis: osoba z zakupów widzi czyj, przejąć może tylko administrator", () => {
  render(<FirmaSettingsSection mine={false} otherEmail="a@firma.example" canTakeOver={false} />);
  expect(screen.getByText("a@firma.example")).toBeTruthy();
  expect(toggle().disabled).toBe(true);
  cleanup();
  render(<FirmaSettingsSection mine={false} otherEmail="a@firma.example" canTakeOver />);
  expect(toggle().disabled).toBe(false);
  expect(screen.getByText(/przeniesie zapisy na Twoje konto/)).toBeTruthy();
});
