import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { proxy } from "./proxy";

const mockRefreshSupabaseSession = vi.hoisted(() => vi.fn());
const mockFetchProfileByUserId = vi.hoisted(() => vi.fn());
const mockHasMailCenterModuleForUserId = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/middleware", () => ({
  refreshSupabaseSession: mockRefreshSupabaseSession,
  redirectWithSession: (
    request: NextRequest,
    _response: NextResponse,
    path: string,
    params?: Record<string, string>
  ) => {
    const url = new URL(path, request.url);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
      }
    }
    return NextResponse.redirect(url);
  },
}));

vi.mock("@/lib/auth/profile", () => ({
  fetchProfileByUserId: mockFetchProfileByUserId,
}));

vi.mock("@/lib/admin-modules", () => ({
  hasMailCenterModuleForUserId: mockHasMailCenterModuleForUserId,
}));

function stubSessionResponse() {
  const response = NextResponse.next();
  response.cookies.set("sb", "1");
  return response;
}

describe("proxy mail center module access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRefreshSupabaseSession.mockResolvedValue({
      response: stubSessionResponse(),
      user: { id: "u1" },
    });
  });

  it("nie zapętla /login ↔ /setup (bootstrap tylko na stronach RSC)", async () => {
    mockRefreshSupabaseSession.mockResolvedValue({
      response: stubSessionResponse(),
      user: null,
    });

    const login = await proxy(new NextRequest("http://ontime.mikran.pl/login"));
    expect(login.status).toBe(200);
    expect(login.headers.get("location")).toBeNull();

    const setup = await proxy(new NextRequest("http://ontime.mikran.pl/setup"));
    expect(setup.status).toBe(200);
    expect(setup.headers.get("location")).toBeNull();
  });

  it("wpuszcza non-admin z modułem na /admin/mail", async () => {
    mockFetchProfileByUserId.mockResolvedValue({
      id: "u1",
      role: "sales",
      assigned_workspaces: [],
      must_change_password: false,
    });
    mockHasMailCenterModuleForUserId.mockResolvedValue(true);

    const response = await proxy(new NextRequest("https://example.com/admin/mail"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(mockHasMailCenterModuleForUserId).toHaveBeenCalledWith("u1");
  });

  it("przekazuje x-pathname na request do refreshSupabaseSession", async () => {
    mockFetchProfileByUserId.mockResolvedValue({
      id: "u1",
      role: "admin",
      assigned_workspaces: [],
      must_change_password: false,
    });

    await proxy(new NextRequest("https://example.com/admin/mail/ivoclar_weekly"));

    expect(mockRefreshSupabaseSession).toHaveBeenCalled();
    const reqArg = mockRefreshSupabaseSession.mock.calls[0]?.[0] as NextRequest;
    expect(reqArg.headers.get("x-pathname")).toBe("/admin/mail/ivoclar_weekly");
  });

  it("redirectuje non-admin bez modułu z /admin/mail", async () => {
    mockFetchProfileByUserId.mockResolvedValue({
      id: "u1",
      role: "sales",
      assigned_workspaces: [],
      must_change_password: false,
    });
    mockHasMailCenterModuleForUserId.mockResolvedValue(false);

    const response = await proxy(new NextRequest("https://example.com/admin/mail"));

    // Na start własnej roli — /podsumowanie handlowca odbiłoby z powrotem (pętla przekierowań).
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.com/moje");
  });

  it("legacy /zakupy/raporty-ivoclar z modułem → /admin/mail", async () => {
    mockFetchProfileByUserId.mockResolvedValue({
      id: "u1",
      role: "sales",
      assigned_workspaces: [],
      must_change_password: false,
    });
    mockHasMailCenterModuleForUserId.mockResolvedValue(true);

    const response = await proxy(
      new NextRequest("https://example.com/zakupy/raporty-ivoclar")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.com/admin/mail");
  });

  it("legacy /zakupy/raporty-ivoclar bez modułu wpuszcza (komunikat na stronie)", async () => {
    mockFetchProfileByUserId.mockResolvedValue({
      id: "u1",
      role: "sales",
      assigned_workspaces: [],
      must_change_password: false,
    });
    mockHasMailCenterModuleForUserId.mockResolvedValue(false);

    const response = await proxy(
      new NextRequest("https://example.com/zakupy/raporty-ivoclar")
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});


describe("proxy panel serwisu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRefreshSupabaseSession.mockResolvedValue({ response: stubSessionResponse(), user: { id: "u1" } });
    mockHasMailCenterModuleForUserId.mockResolvedValue(false);
  });

  const profile = (role: string, assigned_workspaces: string[] = []) =>
    mockFetchProfileByUserId.mockResolvedValue({ id: "u1", role, assigned_workspaces, must_change_password: false });

  it("wpuszcza serwisanta, resztę przekierowuje na jej start", async () => {
    profile("serwis");
    expect((await proxy(new NextRequest("https://example.com/serwis/zlecenia"))).headers.get("location")).toBeNull();
    for (const [role, ws, home] of [
      ["zakupy", [], "/podsumowanie"],
      ["magazyn", [], "/kolejka"],
      ["zakupy", ["dostawy", "magazyn"], "/podsumowanie"],
      ["admin", [], "/admin"],
    ] as const) {
      profile(role, [...ws]);
      const res = await proxy(new NextRequest("https://example.com/serwis/modele"));
      expect(new URL(res.headers.get("location") ?? "x:").pathname, `${role} ${ws.join(",")}`).not.toMatch(/^\/serwis/);
      if (role !== "admin") expect(new URL(res.headers.get("location")!).pathname).toBe(home);
    }
  });

  it("admin w podglądzie „Serwis” wchodzi do panelu, a inne moduły wracają do zleceń", async () => {
    profile("admin");
    const inside = new NextRequest("https://example.com/serwis/zamienniki", { headers: { cookie: "ontime_admin_panel=serwis" } });
    expect((await proxy(inside)).headers.get("location")).toBeNull();
    const outside = new NextRequest("https://example.com/kolejka", { headers: { cookie: "ontime_admin_panel=serwis" } });
    expect(new URL((await proxy(outside)).headers.get("location")!).pathname).toBe("/serwis/zlecenia");
  });
});

describe("proxy ankieta przez link", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("wpuszcza /ankieta/<token> bez sesji (osoba bez konta)", async () => {
    mockRefreshSupabaseSession.mockResolvedValue({ response: stubSessionResponse(), user: null });
    const response = await proxy(new NextRequest("https://ontime.mikran.pl/ankieta/AbCdEfGhIjKlMnOpQrStUvWxYz012345"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(mockFetchProfileByUserId).not.toHaveBeenCalled();
  });
});
