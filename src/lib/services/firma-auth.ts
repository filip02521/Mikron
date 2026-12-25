import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/** Skrót tokenu firmy AI; null = firma AI nie jest podłączona do tego OnTime. */
export function firmaTokenHash(): string | null {
  const hash = (process.env.FIRMA_API_TOKEN_SHA256 ?? "").trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/**
 * Dostęp organizacji AI działu dostaw (repo mikran-firma-ai) do tras `/api/firma/*`.
 * W środowisku jest wyłącznie skrót SHA-256 tokenu (`FIRMA_API_TOKEN_SHA256`, hex); token leży na serwerze firmy AI.
 * Sam token daje tylko odczyt. Zapis działa dopiero, gdy osoba z zakupów włączy go w Ustawieniach (`firmaWriter` w `firma-writes.ts`).
 * Brak skrótu = trasa wyłączona (503), zły token = 401.
 */
export function authorizeFirmaRequest(authorizationHeader: string | null): NextResponse | null {
  const want = firmaTokenHash();
  if (!want) {
    return NextResponse.json({ error: "FIRMA_API_TOKEN_SHA256 nie jest skonfigurowany" }, { status: 503 });
  }
  const given = (authorizationHeader ?? "").startsWith("Bearer ") ? authorizationHeader!.slice(7).trim() : "";
  const got = createHash("sha256").update(given).digest();
  if (given.length < 24 || !timingSafeEqual(got, Buffer.from(want, "hex"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
