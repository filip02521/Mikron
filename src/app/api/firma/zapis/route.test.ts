import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const writer = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/services/firma-writes", () => ({
  FIRMA_WRITES: { termin_zd: run },
  firmaWriter: writer,
  FirmaWriteError: class extends Error { constructor(readonly status: number, m: string) { super(m); } },
}));
const akcja = vi.hoisted(() => vi.fn());
vi.mock("@/lib/services/firma-action-list", () => ({ FIRMA_CZYNNOSCI: { dostawca_dodaj: { dzial: "dostawcy" } } }));
vi.mock("@/lib/services/firma-actions", () => ({ wykonajCzynnosc: akcja, opisCzynnosci: () => ({ dostawca_dodaj: { opis: "x" } }) }));
import { FirmaWriteError } from "@/lib/services/firma-writes";
import { GET, POST } from "./route";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const TOKEN = "token-firmy-ai-1234567890123";
const post = (body: string, token = TOKEN) => POST(new Request("https://ontime.example/api/firma/zapis", { method: "POST", headers: { authorization: `Bearer ${token}` }, body }));

beforeEach(() => {
  vi.stubEnv("FIRMA_API_TOKEN_SHA256", sha(TOKEN));
  writer.mockResolvedValue({ id: "u1", role: "admin" });
  run.mockReset().mockResolvedValue({ jest: "2027-01-12" });
});
afterEach(() => vi.unstubAllEnvs());

it("obcy token nie zapisuje, a bez tokenu w środowisku trasa jest wyłączona", async () => {
  expect((await post('{"operacja":"termin_zd"}', "inny-token-1234567890123456")).status).toBe(401);
  vi.stubEnv("FIRMA_API_TOKEN_SHA256", "");
  expect((await post('{"operacja":"termin_zd"}')).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
});

it("dopóki nikt nie włączył zapisu w Ustawieniach, dobry token niczego nie zmienia", async () => {
  writer.mockResolvedValue(null);
  expect((await post('{"operacja":"termin_zd"}')).status).toBe(503);
  expect(run).not.toHaveBeenCalled();
  const req = new Request("https://ontime.example/api/firma/zapis", { headers: { authorization: `Bearer ${TOKEN}` } });
  expect((await GET(req)).status).toBe(503);
  writer.mockResolvedValue({ id: "u1" });
  expect(await (await GET(req)).json()).toEqual({ operacje: ["termin_zd", "dostawca_dodaj"], czynnosci: { dostawca_dodaj: { opis: "x" } } });
});

it.each(["", "[]", "null", "5", '{"operacja":"wyslij_zd"}', '{"operacja":"constructor"}', '{"operacja":["termin_zd"]}'])("nieznana operacja %s", async (body) => {
  expect((await post(body)).status).toBe(400);
  expect(run).not.toHaveBeenCalled();
});

it("odmowa z powodem, a awaria jako niepewny wynik", async () => {
  expect(await (await post('{"operacja":"termin_zd"}')).json()).toEqual({ ok: true, jest: "2027-01-12" });
  run.mockRejectedValue(new FirmaWriteError(409, "już nie czeka"));
  const no = await post('{"operacja":"termin_zd"}');
  expect([no.status, await no.json()]).toEqual([409, { error: "już nie czeka" }]);
  run.mockRejectedValue(new Error("timeout"));
  const bad = await post('{"operacja":"termin_zd"}');
  expect([bad.status, await bad.json()]).toEqual([500, { error: "timeout", niepewny: true }]);
});

it("czynność z listy idzie przez podgląd i odcisk, z kontem, które włączyło zapis", async () => {
  akcja.mockResolvedValue({ przed: {}, po: {} });
  expect((await post('{"operacja":"dostawca_dodaj","nazwa":"Alfa"}')).status).toBe(200);
  expect(akcja).toHaveBeenCalledWith("dostawca_dodaj", { dzial: "dostawcy" }, { operacja: "dostawca_dodaj", nazwa: "Alfa" }, { id: "u1", role: "admin" });
  expect(run).not.toHaveBeenCalled();
});
