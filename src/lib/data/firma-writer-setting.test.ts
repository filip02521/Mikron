import { expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({ setting: null as unknown, profile: null as unknown, error: null as { message: string } | null, saved: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: table === "app_settings" ? rows.setting : rows.profile, error: rows.error }),
        upsert: async (row: unknown) => {
          rows.saved = row;
          return { error: null };
        },
      };
      return chain;
    },
  }),
}));
import { fetchFirmaWriterForSettings, fetchFirmaWriterId, saveFirmaWriterId } from "./firma-writer-setting";

it.each([null, { value: null }, { value: {} }, { value: { userId: null } }, { value: { userId: 5 } }, { value: "a" }])("%j znaczy: zapis wyłączony", async (setting) => {
  rows.setting = setting;
  expect(await fetchFirmaWriterId()).toBeNull();
});

it("konto usunięte nie blokuje włączenia przez kogoś innego", async () => {
  rows.setting = { value: { userId: "a" } };
  expect(await fetchFirmaWriterForSettings()).toBeNull();
  rows.profile = { email: "a@firma.example" };
  expect(await fetchFirmaWriterForSettings()).toEqual({ id: "a", email: "a@firma.example" });
});

it("błąd bazy to awaria, a nie „wyłączone”; wyłączenie zapisuje pusty wpis", async () => {
  await saveFirmaWriterId(null);
  expect(rows.saved).toEqual({ key: "firma_ai_writer", value: { userId: null } });
  rows.error = { message: "baza nie odpowiada" };
  await expect(fetchFirmaWriterId()).rejects.toThrow("baza nie odpowiada");
});
