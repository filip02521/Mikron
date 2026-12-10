/**
 * Logowanie jako konto testowe na lokalnym dev bez pokazywania hasła (`npm run dev:login`).
 * Skrypt loguje się zwykłym POST /api/auth/login, a przeglądarce daje jednorazowy link
 * /api/auth/dev-login, który wymienia świeży token sesji na nowy i ustawia ciasteczko.
 */

/** Ile czasu link z `dev:login` jest ważny (liczone od utworzenia sesji). */
export const DEV_LOGIN_MAX_AGE_MS = 5 * 60 * 1000;

/** localhost, 127.0.0.1, ::1 i każda nazwa *.localhost — nic, co wychodzi poza tę maszynę. */
export function isLocalDevHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost")
  );
}

/** Nazwa hosta z nagłówka Host (`braki.localhost:3000` → `braki.localhost`); pusta, gdy go nie ma. */
export function hostnameFromHostHeader(host: string | null): string {
  if (!host) return "";
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

/** Trasa działa tylko poza produkcją i tylko pod lokalną nazwą hosta. */
export function devLoginEnabled(hostname: string, nodeEnv = process.env.NODE_ENV): boolean {
  return nodeEnv !== "production" && isLocalDevHost(hostname);
}

/** Sesja założona przez `dev:login` przed chwilą (wiek z expiresAt i TTL sesji). */
export function isFreshDevLoginSession(
  expiresAt: Date,
  sessionTtlMs: number,
  now = Date.now()
): boolean {
  const createdAt = expiresAt.getTime() - sessionTtlMs;
  return now - createdAt >= -60_000 && now - createdAt <= DEV_LOGIN_MAX_AGE_MS;
}

/** Tylko ścieżka w tej aplikacji — nigdy inny host (`//evil`, `/\evil`, `/\t/evil`, `https://…`). */
export function safeInternalPath(next: string | null | undefined): string {
  const value = next ?? "";
  // Przeglądarka usuwa tab i nowe linie przed parsowaniem (`/\t/evil` → `//evil`), `\` czyta jak `/`.
  if (!value.startsWith("/") || /[\u0000- \u007f\\]/.test(value)) return "/";
  const base = "http://dev-login.invalid";
  const url = new URL(value, base);
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Sprawdzamy wynik po normalizacji: `/..//evil` ma origin aplikacji, ale ścieżkę `//evil`.
  return url.origin === base && !path.startsWith("//") ? path : "/";
}

/**
 * E-mail i hasło z `.env.test-<rola>.local`. Prefiks kluczy nie zawsze pasuje do nazwy pliku
 * (`.env.test-account.local` ma `TEST_SALES_*`), więc klucze wybieramy po końcówce.
 */
export function parseTestAccountEnv(text: string): { email: string; password: string } | null {
  let email = "";
  let password = "";
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    const value = raw.replace(/^(["'])(.*)\1$/, "$2");
    if (key.endsWith("_EMAIL")) email = value;
    else if (key.endsWith("_PASSWORD")) password = value;
  }
  return email && password ? { email, password } : null;
}
