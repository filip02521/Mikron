import { beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => vi.fn());
const setting = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSessionUserForMutation: session }));
vi.mock("@/lib/data/firma-writer-setting", () => ({ fetchFirmaWriterForSettings: setting.get, saveFirmaWriterId: setting.save }));
import { actionSetFirmaWrites } from "./firma-settings";

const as = (id: string, role: string) => session.mockResolvedValue({ id, role, assignedWorkspaces: [] });
beforeEach(() => {
  setting.get.mockReset().mockResolvedValue(null);
  setting.save.mockReset();
});

it("osoba z zakupów włącza zapis na siebie i sama go wyłącza", async () => {
  as("a", "zakupy");
  expect(await actionSetFirmaWrites(true)).toEqual({ ok: true });
  setting.get.mockResolvedValue({ id: "a", email: "a@firma.example" });
  expect(await actionSetFirmaWrites(false)).toEqual({ ok: true });
  expect(setting.save.mock.calls).toEqual([["a"], [null]]);
});

it.each([true, false])("cudzego zapisu nie przejmie ani nie wyłączy nikt poza administratorem (%s)", async (enabled) => {
  setting.get.mockResolvedValue({ id: "a", email: "a@firma.example" });
  as("b", "zakupy");
  expect(await actionSetFirmaWrites(enabled)).toMatchObject({ ok: false, message: expect.stringContaining("a@firma.example") });
  expect(setting.save).not.toHaveBeenCalled();
  as("c", "admin");
  expect(await actionSetFirmaWrites(enabled)).toEqual({ ok: true });
  expect(setting.save).toHaveBeenCalledWith(enabled ? "c" : null);
});

it("handlowiec i zła wartość niczego nie zapisują", async () => {
  as("h", "sales");
  expect(await actionSetFirmaWrites(true)).toMatchObject({ ok: false });
  as("a", "zakupy");
  expect(await actionSetFirmaWrites("tak" as unknown as boolean)).toMatchObject({ ok: false });
  expect(setting.save).not.toHaveBeenCalled();
});
