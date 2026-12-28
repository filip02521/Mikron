import { beforeEach, describe, expect, it, vi } from "vitest";

const writerId = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({ profile: null as unknown, thread: null as unknown, posts: [] as unknown[] }));
const saveBoardReply = vi.hoisted(() => vi.fn());
const subiekt = vi.hoisted(() => ({ search: vi.fn(), get: vi.fn(), set: vi.fn() }));
const proposals = vi.hoisted(() => ({ byId: vi.fn(), save: vi.fn() }));

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/pool", () => ({ query }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({ data: db.posts, error: null }),
        maybeSingle: async () => ({ data: table === "profiles" ? db.profile : db.thread, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/data/firma-writer-setting", () => ({ fetchFirmaWriterId: writerId }));
vi.mock("@/lib/department-board/board-reply", () => ({ saveBoardReply }));
vi.mock("@/lib/data/department-board", () => ({ DEPARTMENT_BOARD_THREAD_SELECT: "*" }));
vi.mock("@/lib/subiekt/api", () => ({ searchSubiektOrdersZd: subiekt.search, getSubiektOrdersZd: subiekt.get, setSubiektOrdersZdTermin: subiekt.set }));
vi.mock("@/lib/data/zd-auto-proposals", () => ({ fetchZdAutoProposalById: proposals.byId, saveZdFirmaCorrections: proposals.save }));
vi.mock("@/lib/services/firma-kreator", () => ({ zdSprawdz: vi.fn(), zdUtworz: vi.fn(), zdOznacz: vi.fn() }));
vi.mock("@/lib/time/warsaw", () => ({ todayDateKeyInWarsaw: () => "2026-12-24" }));

import { FIRMA_WRITES, firmaWriter } from "./firma-writes";

const WRITER = { id: "aaaaaaaa-0000-4000-8000-000000000001", role: "admin" as const, email: "zakupy@example.com" };
const THREAD = "bbbbbbbb-0000-4000-8000-000000000002";
const PROPOSAL = "cccccccc-0000-4000-8000-000000000003";
const reply = (extra: object = {}) =>
  FIRMA_WRITES.tablica_odpowiedz!({ watek: THREAD, tresc: "Będzie 12.01.", przygotowano: "2026-12-24T10:00:00Z", ...extra }, WRITER);

beforeEach(() => {
  vi.clearAllMocks();
  db.thread = { id: THREAD, kind: "question", archived_at: null };
  db.posts = [];
  query.mockResolvedValue({ rows: [] });
  saveBoardReply.mockResolvedValue({ post: { id: "p1" } });
});

it("lista zapisów jest zamknięta: nic nie wysyła maila z ZD, nie usuwa i nie zmienia ustawień", () => {
  expect(Object.keys(FIRMA_WRITES)).toEqual(["tablica_odpowiedz", "termin_zd", "kreator_ilosci", "zd_sprawdz", "zd_utworz", "zd_oznacz"]);
});

describe("konto zapisu", () => {
  it("nikt nie włączył albo konto straciło zakupy: zapis jest wyłączony", async () => {
    writerId.mockResolvedValue(null);
    db.profile = { id: "x", role: "admin", email: "a@example.com", assigned_workspaces: [] };
    expect(await firmaWriter()).toBeNull();
    writerId.mockResolvedValue("x");
    expect(await firmaWriter()).toEqual({ id: "x", role: "admin", email: "a@example.com" });
    db.profile = { id: "x", role: "sales", assigned_workspaces: [] };
    expect(await firmaWriter()).toBeNull();
  });
});

describe("odpowiedź na tablicy", () => {
  it("zapisuje jako zakupy, z konta właściciela", async () => {
    expect(await reply()).toEqual({ wpis: "p1", juzBylo: false });
    expect(saveBoardReply.mock.calls[0]![0]).toMatchObject({ userId: WRITER.id, isProcurement: true, isSales: false, body: "Będzie 12.01." });
  });

  it("ponowienie po zerwanym połączeniu nie dodaje drugiego wpisu", async () => {
    db.posts = [{ id: "p9", created_by: WRITER.id, body: "Będzie 12.01.", created_at: "2026-12-24T10:05:00Z" }];
    expect(await reply()).toEqual({ wpis: "p9", juzBylo: true });
    expect(saveBoardReply).not.toHaveBeenCalled();
  });

  it("mail od dostawcy, którego przygotowana odpowiedź nie uwzględnia, zatrzymuje zapis", async () => {
    query.mockResolvedValue({ rows: [{}] });
    await expect(reply()).rejects.toMatchObject({ status: 409, message: expect.stringContaining("mail od dostawcy") });
    expect(query.mock.calls[0]![1]).toEqual([THREAD, "2026-12-24T10:00:00.000Z"]);
    expect(saveBoardReply).not.toHaveBeenCalled();
  });

  it("nowy wpis po przygotowaniu, zakończone pytanie i ogłoszenie zatrzymują zapis", async () => {
    db.posts = [{ id: "p9", created_by: "inny", body: "Już nieaktualne", created_at: "2026-12-24T10:05:00Z" }];
    await expect(reply()).rejects.toMatchObject({ status: 409 });
    db.posts = [{ id: "p8", created_by: "inny", body: "Dzień dobry", created_at: "2026-12-24T09:00:00Z" }];
    expect(await reply()).toMatchObject({ juzBylo: false });
    db.thread = { id: THREAD, kind: "question", archived_at: "2026-12-24T09:30:00Z" };
    await expect(reply()).rejects.toMatchObject({ status: 409 });
    db.thread = { id: THREAD, kind: "announcement", archived_at: null };
    await expect(reply()).rejects.toMatchObject({ status: 404 });
  });

  it("plik musi być tym, na co wygląda", async () => {
    const pdf = Buffer.from("%PDF-1.7 test").toString("base64");
    await reply({ pliki: [{ nazwa: "oferta.pdf", tresc: pdf }] });
    expect(saveBoardReply.mock.calls[0]![0].supplierFileData).toMatchObject([{ filename: "oferta.pdf", ext: "pdf" }]);
    for (const plik of [{ nazwa: "oferta.exe", tresc: pdf }, { nazwa: "oferta.pdf", tresc: "bzdura" }, { nazwa: "oferta.pdf" }, null]) {
      await expect(reply({ pliki: [plik] })).rejects.toMatchObject({ status: 400 });
    }
  });

  it.each([{ tresc: " " }, { tresc: 5 }, { watek: "1" }, { przygotowano: "wczoraj" }, { tresc: "x".repeat(8001) }, { pliki: "a" }])("odrzuca złe dane %j", async (extra) => {
    await expect(reply(extra)).rejects.toMatchObject({ status: 400 });
    expect(saveBoardReply).not.toHaveBeenCalled();
  });
});

describe("termin ZD", () => {
  const run = (extra: object = {}) => FIRMA_WRITES.termin_zd!({ zd: "zd 12/11/2026", termin: "2027-01-12", ...extra }, WRITER);
  beforeEach(() => {
    subiekt.search.mockResolvedValue({ data: [{ dok_Id: 5, dok_NrPelny: "ZD 12/11/2026" }, { dok_Id: 6, dok_NrPelny: "ZD 112/11/2026" }] });
    subiekt.get.mockResolvedValue({ dok_NrPelny: "ZD 12/11/2026", dok_Status: 6, dok_TerminRealizacji: "2026-12-30T00:00:00" });
    subiekt.set.mockImplementation(async (_id: number, d: string) => d);
  });

  it("ustawia termin na dokładnie tym ZD i oddaje poprzedni", async () => {
    expect(await run()).toEqual({ zd: "ZD 12/11/2026", bylo: "2026-12-30", jest: "2027-01-12", juzBylo: false });
    expect(subiekt.set).toHaveBeenCalledWith(5, "2027-01-12");
  });

  it("nie rusza zrealizowanego, nieznanego ani takiego, które ma już ten termin", async () => {
    expect(await run({ termin: "2026-12-30" })).toMatchObject({ juzBylo: true });
    await expect(run({ zd: "ZD 99/11/2026" })).rejects.toMatchObject({ status: 404 });
    subiekt.get.mockResolvedValue({ dok_Status: 8 });
    await expect(run()).rejects.toMatchObject({ status: 409 });
    expect(subiekt.set).not.toHaveBeenCalled();
  });

  it("gdy Subiekt zapisał co innego, to nie jest sukces", async () => {
    subiekt.set.mockResolvedValue("2026-12-30");
    await expect(run()).rejects.toThrow("zamiast 2027-01-12");
  });

  it.each([{ termin: "2026-12-01" }, { termin: "12.01.2027" }, { termin: "2029-01-01" }, { zd: "12" }, { zd: "ZD 1; DROP" }])("odrzuca złe dane %j", async (extra) => {
    await expect(run(extra)).rejects.toMatchObject({ status: 400 });
    expect(subiekt.set).not.toHaveBeenCalled();
  });
});

describe("korekty ilości", () => {
  const run = (pozycje: unknown, extra: object = {}) => FIRMA_WRITES.kreator_ilosci!({ propozycja: PROPOSAL, powod: "przerwa dostawcy", pozycje, ...extra }, WRITER);
  beforeEach(() => {
    proposals.byId.mockResolvedValue({ status: "pending", createAttemptedAt: null, lines: [{ twId: 7, symbol: "S-100", zdUnits: 4 }, { twId: 8, symbol: "S-200", zdUnits: 2 }] });
    proposals.save.mockResolvedValue(true);
  });

  it("zapisuje tylko zmieniane pozycje obok propozycji automatu", async () => {
    expect(await run([{ symbol: "s-100", ilosc: 9 }, { symbol: "S-200", ilosc: 2 }])).toEqual({ propozycja: PROPOSAL, zmienione: 1 });
    expect(proposals.save.mock.calls[0]![1]).toMatchObject({ powod: "przerwa dostawcy", ilosci: { "7": [4, 9], "8": [2, 2] } });
  });

  it("propozycja, która już nie czeka, zatrzymuje zapis", async () => {
    proposals.save.mockResolvedValue(false);
    await expect(run([{ symbol: "S-100", ilosc: 9 }])).rejects.toMatchObject({ status: 409 });
    for (const stan of [{ status: "accepted", lines: [] }, { status: "pending", createAttemptedAt: "2026-12-24", lines: [] }]) {
      proposals.byId.mockResolvedValue(stan);
      await expect(run([{ symbol: "S-100", ilosc: 9 }])).rejects.toMatchObject({ status: 409 });
    }
  });

  it.each([[[]], ["a"], [[{ symbol: "OBCY", ilosc: 1 }]], [[{ symbol: "S-100", ilosc: -1 }]], [[{ symbol: "S-100", ilosc: 1.5 }]], [[{ symbol: "S-100", ilosc: "9" }]], [[{ symbol: "S-100", ilosc: 1e9 }]], [[null]]])(
    "odrzuca złe pozycje %j",
    async (pozycje) => {
      await expect(run(pozycje)).rejects.toMatchObject({ status: 400 });
      expect(proposals.save).not.toHaveBeenCalled();
    }
  );
});
