import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_NAME, sessionCookieOptions, sessionTtlMs } from "@/lib/auth-local/cookies";
import { createSession, destroySession, validateSession } from "@/lib/auth-local/session";
import { authRateLimitHttpResponse, consumeAuthRateLimit } from "@/lib/auth/auth-rate-limit";
import {
  devLoginEnabled,
  hostnameFromHostHeader,
  isFreshDevLoginSession,
  safeInternalPath,
} from "@/lib/auth/dev-login";

export const dynamic = "force-dynamic";

/**
 * Jednorazowy link z `npm run dev:login` (tylko lokalny dev). Strażnikiem jest sam token:
 * trasa przyjmuje wyłącznie ważny token sesji założonej przed chwilą przez POST /api/auth/login,
 * zakłada nową sesję temu samemu użytkownikowi i kasuje starą — link działa raz.
 * Nigdy nie tworzy sesji z roli ani id użytkownika.
 * shortcut: nieotwarty link to nadal ważny token sesji (7 dni) w historii terminala; wystarcza na lokalny dev.
 */
export async function GET(request: NextRequest) {
  // Nagłówek Host, nie nextUrl.hostname: pod `next dev -H 0.0.0.0` nextUrl ma host, na którym serwer słucha.
  if (!devLoginEnabled(hostnameFromHostHeader(request.headers.get("host")))) {
    return new NextResponse(null, { status: 404 });
  }

  // Jeden kubełek na cały serwer: lokalnie IP jest zawsze to samo, a nagłówkom proxy nie ufamy.
  const rate = await consumeAuthRateLimit({ bucketKey: "dev-login", maxEvents: 30, windowMs: 15 * 60 * 1000 });
  if (!rate.ok) {
    const limited = authRateLimitHttpResponse(rate);
    return NextResponse.json({ error: limited.error }, { status: limited.status });
  }

  const token = request.nextUrl.searchParams.get("token") ?? "";
  const session = token ? await validateSession(token) : null;
  if (!session || !isFreshDevLoginSession(session.expiresAt, sessionTtlMs())) {
    return new NextResponse(null, {
      status: 303,
      headers: { Location: "/login?reason=session", "Cache-Control": "no-store" },
    });
  }

  const fresh = await createSession(session.userId, {
    userAgent: request.headers.get("user-agent"),
  });
  await destroySession(token);

  // Względny Location: `next dev -H 0.0.0.0` potrafi podać request.url z hostem 0.0.0.0.
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: safeInternalPath(request.nextUrl.searchParams.get("next")),
      "Cache-Control": "no-store",
    },
  });
  response.cookies.set(COOKIE_NAME, fresh.rawToken, {
    ...sessionCookieOptions(),
    expires: fresh.expiresAt,
    maxAge: Math.max(0, Math.floor((fresh.expiresAt.getTime() - Date.now()) / 1000)),
  });
  return response;
}
