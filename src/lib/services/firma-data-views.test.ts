import { describe, expect, it } from "vitest";
import { FIRMA_DATA_VIEWS, FIRMA_TABLES, imageType, like } from "./firma-data-views";
import { parseFirmaParams } from "./firma-params";
import { FIRMA_VIEWS } from "./firma-views";

const run = (view: string, search: string) => FIRMA_DATA_VIEWS[view](parseFirmaParams(new URLSearchParams(search)));

describe("widoki danych /api/firma", () => {
  it("wszystkie są pod adresem /api/firma/<widok>", () => {
    for (const name of Object.keys(FIRMA_DATA_VIEWS)) expect(FIRMA_VIEWS[name]).toBe(FIRMA_DATA_VIEWS[name]);
  });

  it("widok dane nie zna kont, tokenów, skrzynek ani notatek osobistych", () => {
    const banned = /^(app_|auth_|google_|gmail_|mikran_api|password_|profiles|user_|transactional_|supplier_mail_|mail_board|mail_job_recipients|sales_|operations_notes|service_|zk_mail|rol_sends|rol_mail|rol_programs|rol_fs)/;
    expect(Object.keys(FIRMA_TABLES).filter((t) => banned.test(t))).toEqual([]);
    for (const [t, column] of Object.entries(FIRMA_TABLES)) expect(`${t}.${column}`).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });

  it("tabela spoza listy i zły id pliku nie dochodzą do bazy", async () => {
    // Bez DATABASE_URL każde zapytanie rzuciłoby błąd, więc sama odpowiedź dowodzi, że go nie było.
    for (const t of ["app_users", "constructor", "suppliers; drop table suppliers", "suppliers x"]) {
      expect(await run("dane", `tabela=${encodeURIComponent(t)}`)).toEqual({ uwaga: expect.stringContaining("nie ma na liście") });
    }
    for (const id of ["", "../../.env", "1' or '1'='1"]) expect(await run("plik", `id=${encodeURIComponent(id)}`)).toEqual({ uwaga: expect.stringContaining("Podaj id pliku") });
    expect(await run("towar", "")).toMatchObject({ razem: 0, uwaga: expect.any(String) });
  });

  it("znaki % i _ w szukanym tekście są zwykłymi znakami", () => {
    expect(like("100%_x\\")).toBe("%100\\%\\_x\\\\%");
    expect(like("")).toBe("%%");
  });

  it("rodzaj obrazu bierze z treści, nie z nazwy", () => {
    expect(imageType(Buffer.from("ffd8ffe0", "hex"))).toBe("image/jpeg");
    expect(imageType(Buffer.from("89504e470d0a1a0a", "hex"))).toBe("image/png");
    expect(imageType(Buffer.from("<svg onload=1>"))).toBeNull();
  });
});
