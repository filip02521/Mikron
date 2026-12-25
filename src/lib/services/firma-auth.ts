import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Dostęp organizacji AI działu dostaw (repo mikran-firma-ai) do tras `/api/firma/*`. Odczyt i zapis mają osobne tokeny.
 * W środowisku jest wyłącznie skrót SHA-256 tokenu (`FIRMA_API_TOKEN_SHA256` do odczytu, `FIRMA_WRITE_TOKEN_SHA256` do zapisu, hex); token leży na serwerze firmy AI.
 * Brak skrótu = trasa wyłączona (503), zły token = 401.
 */
export function authorizeFirmaRequest(
  authorizationHeader: string | null,
  variable: "FIRMA_API_TOKEN_SHA256" | "FIRMA_WRITE_TOKEN_SHA256" = "FIRMA_API_TOKEN_SHA256"
): NextResponse | null {
  const want = (process.env[variable] ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) {
    return NextResponse.json({ error: `${variable} nie jest skonfigurowany` }, { status: 503 });
  }
  const given = (authorizationHeader ?? "").startsWith("Bearer ") ? authorizationHeader!.slice(7).trim() : "";
  const got = createHash("sha256").update(given).digest();
  if (given.length < 24 || !timingSafeEqual(got, Buffer.from(want, "hex"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
