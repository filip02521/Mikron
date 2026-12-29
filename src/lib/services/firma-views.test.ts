import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DepartmentBoardQuestion } from "@/lib/data/department-board-shared";
import { GET } from "@/app/api/firma/[widok]/route";
import { FIRMA_VIEWS, mapBoardQuestion, parseFirmaParams, withWarsawTimes } from "./firma-views";

const TOKEN = "t".repeat(32);
const call = (widok: string, token = TOKEN, search = "") =>
  GET(new Request(`http://x/api/firma/${widok}${search}`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ widok }) });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const question = (extra: Partial<DepartmentBoardQuestion>) =>
  ({ id: "1", title: "Frez", body: "?", status: "answered", archived_at: null, posts: [], attachments: [], supplierInquiries: [], extraProducts: [], ...extra }) as unknown as DepartmentBoardQuestion;
const inquiry = { id: "i", supplierId: null, supplierName: "Euro Dental", sentAt: "2026-12-01T08:00:00Z", resolvedAt: null };

describe("widoki /api/firma", () => {
  it("bez dobrego tokenu nie woła odczytu", async () => {
    vi.stubEnv("FIRMA_API_TOKEN_SHA256", createHash("sha256").update(TOKEN).digest("hex"));
    const view = vi.spyOn(FIRMA_VIEWS, "tablica").mockResolvedValue({});
    expect((await call("tablica", "x".repeat(32))).status).toBe(401);
    expect(view).not.toHaveBeenCalled();
  });

  it("zwraca widok z czasem odczytu, a nieznany widok i nazwy z prototypu odrzuca", async () => {
    vi.stubEnv("FIRMA_API_TOKEN_SHA256", createHash("sha256").update(TOKEN).digest("hex"));
    const view = vi.spyOn(FIRMA_VIEWS, "prosby").mockResolvedValue({ razem: 0 });
    const res = await call("prosby", TOKEN, "?dostawca=%20Import%20Med%20&limit=9999");
    expect(await res.json()).toMatchObject({ widok: "prosby", razem: 0, odczytano: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d$/) });
    expect(view).toHaveBeenCalledWith({ dostawca: "import med", q: "", limit: 200, tabela: "", id: "", strona: 1, obliczenie: "", tw: [] });
    for (const zly of ["usun", "constructor", "__proto__"]) expect((await call(zly)).status).toBe(404);
  });

  it("błąd odczytu nie zdradza szczegółów bazy", async () => {
    vi.stubEnv("FIRMA_API_TOKEN_SHA256", createHash("sha256").update(TOKEN).digest("hex"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(FIRMA_VIEWS, "braki").mockRejectedValue(new Error("relation secret"));
    const res = await call("braki");
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret");
  });

  it("zły limit wraca do domyślnego", () => {
    for (const l of ["", "0", "-1", "1.5", "abc", "1e999"]) expect(parseFirmaParams(new URLSearchParams({ limit: l })).limit).toBe(40);
  });

  it("czas zawsze warszawski, także latem i z różnych zapisów; daty i zwykły tekst bez zmian", () => {
    expect(withWarsawTimes({ a: "2026-12-24T07:41:18.650Z", b: "2026-07-01T10:00:00+00:00", c: "2026-12-24", d: "ZD 11/M/12/2026", e: new Date("2026-12-31T23:30:00Z") })).toEqual({
      a: "2026-12-24 08:41", b: "2026-07-01 12:00", c: "2026-12-24", d: "ZD 11/M/12/2026", e: "2027-01-01 00:30",
    });
  });

  it("stan pytania mówi, na kogo czeka handlowiec", () => {
    const stan = (extra: Partial<DepartmentBoardQuestion>) => mapBoardQuestion(question(extra)).stan;
    expect(stan({ status: "open" })).toBe("czeka na odpowiedź zakupów");
    expect(stan({ supplierInquiries: [inquiry] })).toBe("czeka na dostawcę");
    expect(stan({ supplierInquiries: [{ ...inquiry, replyAt: "2026-12-02T08:00:00Z" }] })).toBe("dostawca odpisał, handlowiec czeka na odpowiedź");
    expect(stan({ supplierInquiries: [{ ...inquiry, resolvedAt: "2026-12-03T08:00:00Z" }] })).toBe("odpowiedziane");
    expect(stan({ status: "open", archived_at: "2026-12-03T08:00:00Z" } as Partial<DepartmentBoardQuestion>)).toBe("zamknięte");
  });
});
