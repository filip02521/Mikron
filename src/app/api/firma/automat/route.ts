import { NextResponse } from "next/server";
import { listOpenZdAutoProposalsSince } from "@/lib/data/zd-auto-proposals";
import { authorizeFirmaRequest } from "@/lib/services/firma-auth";

export const dynamic = "force-dynamic";

/**
 * Otwarte propozycje Automatu ZD (czekające i odłożone) z flagami — tylko odczyt dla organizacji AI działu dostaw.
 * `?od=RRRR-MM-DD` (domyślnie 7 dni wstecz). Niczego nie zmienia: nie przelicza, nie akceptuje, nie wysyła.
 */
export async function GET(request: Request) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  const od = new URL(request.url).searchParams.get("od");
  const since = od && /^\d{4}-\d{2}-\d{2}$/.test(od) ? od : new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const proposals = await listOpenZdAutoProposalsSince(since);
  return NextResponse.json({ since, proposals });
}
