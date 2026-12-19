import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { authorizeFirmaRequest } from "./firma-auth";

const TOKEN = "token-testowy-firmy-ai-123456";

describe("authorizeFirmaRequest", () => {
  afterEach(() => {
    delete process.env.FIRMA_API_TOKEN_SHA256;
  });

  it("bez skrótu w środowisku trasa jest wyłączona", () => {
    expect(authorizeFirmaRequest(`Bearer ${TOKEN}`)?.status).toBe(503);
  });

  it("przepuszcza tylko właściwy token", () => {
    process.env.FIRMA_API_TOKEN_SHA256 = createHash("sha256").update(TOKEN).digest("hex");
    expect(authorizeFirmaRequest(`Bearer ${TOKEN}`)).toBeNull();
    expect(authorizeFirmaRequest(`Bearer ${TOKEN}x`)?.status).toBe(401);
    expect(authorizeFirmaRequest(null)?.status).toBe(401);
    expect(authorizeFirmaRequest(TOKEN)?.status).toBe(401);
  });
});
