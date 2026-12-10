import { describe, expect, it } from "vitest";
import {
  DEV_LOGIN_MAX_AGE_MS,
  devLoginEnabled,
  hostnameFromHostHeader,
  isFreshDevLoginSession,
  isLocalDevHost,
  parseTestAccountEnv,
  safeInternalPath,
} from "./dev-login";

describe("isLocalDevHost / devLoginEnabled", () => {
  it("przepuszcza tylko nazwy lokalne", () => {
    for (const host of ["localhost", "127.0.0.1", "::1", "[::1]", "braki.localhost", "A.LOCALHOST"]) {
      expect(isLocalDevHost(host)).toBe(true);
    }
    for (const host of ["ontime.example.com", "localhost.example.com", "192.168.1.10", "0.0.0.0", "evillocalhost"]) {
      expect(isLocalDevHost(host)).toBe(false);
    }
  });

  it("czyta nazwę hosta z nagłówka Host", () => {
    expect(hostnameFromHostHeader("braki.localhost:3000")).toBe("braki.localhost");
    expect(hostnameFromHostHeader("[::1]:3000")).toBe("[::1]");
    expect(isLocalDevHost(hostnameFromHostHeader("[::1]:3000"))).toBe(true);
    expect(hostnameFromHostHeader(null)).toBe("");
    expect(isLocalDevHost(hostnameFromHostHeader("bad host"))).toBe(false);
  });

  it("jest wyłączony w produkcji nawet na localhost", () => {
    expect(devLoginEnabled("localhost", "development")).toBe(true);
    expect(devLoginEnabled("localhost", "production")).toBe(false);
    expect(devLoginEnabled("ontime.example.com", "development")).toBe(false);
  });
});

describe("isFreshDevLoginSession", () => {
  const ttl = 7 * 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 11, 10, 12);

  it("przyjmuje sesję sprzed chwili, odrzuca starszą niż limit", () => {
    expect(isFreshDevLoginSession(new Date(now + ttl - 1000), ttl, now)).toBe(true);
    expect(isFreshDevLoginSession(new Date(now + ttl - DEV_LOGIN_MAX_AGE_MS - 1000), ttl, now)).toBe(false);
    // sesja „z przyszłości” (TTL zmienione albo token spoza dev:login)
    expect(isFreshDevLoginSession(new Date(now + ttl + 5 * 60_000), ttl, now)).toBe(false);
  });
});

describe("safeInternalPath", () => {
  it("zostawia ścieżki aplikacji, inne hosty zamienia na /", () => {
    expect(safeInternalPath("/zakupy/braki?x=1")).toBe("/zakupy/braki?x=1");
    for (const bad of [
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/ /evil.example",
      "/..//evil.example",
      "/a/..//evil.example",
      "/.%2e//evil.example",
      "https://evil.example",
      "",
      null,
    ]) {
      expect(safeInternalPath(bad)).toBe("/");
    }
  });
});

describe("parseTestAccountEnv", () => {
  it("bierze klucze po końcówce _EMAIL / _PASSWORD, nie po nazwie pliku", () => {
    const text = "# komentarz\nTEST_SALES_EMAIL=handlowiec@example.invalid\nTEST_SALES_PASSWORD=\"tajne=1\"\nTEST_SALES_USER_ID=u1\n";
    expect(parseTestAccountEnv(text)).toEqual({
      email: "handlowiec@example.invalid",
      password: "tajne=1",
    });
  });

  it("zwraca null, gdy brakuje hasła", () => {
    expect(parseTestAccountEnv("TEST_ADMIN_EMAIL=a@example.invalid\n")).toBeNull();
  });
});
