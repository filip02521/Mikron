import { NextResponse } from "next/server";
import { authorizeFirmaRequest } from "@/lib/services/firma-auth";
import { FIRMA_VIEWS, parseFirmaParams, withWarsawTimes } from "@/lib/services/firma-views";

export const dynamic = "force-dynamic";

/**
 * Odczyty OnTime dla organizacji AI działu dostaw: `/api/firma/<widok>?dostawca=&q=&limit=` (lista widoków w `firma-views.ts`).
 * Tylko GET i tylko odczyt; odpowiedź ma czas odczytu, żeby pracownik wiedział, z kiedy są dane.
 */
export async function GET(request: Request, { params }: { params: Promise<{ widok: string }> }) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  const { widok } = await params;
  if (!Object.hasOwn(FIRMA_VIEWS, widok)) {
    return NextResponse.json({ error: "Nie ma takiego widoku", widoki: Object.keys(FIRMA_VIEWS) }, { status: 404 });
  }
  try {
    const dane = await FIRMA_VIEWS[widok](parseFirmaParams(new URL(request.url).searchParams));
    return NextResponse.json(withWarsawTimes({ widok, odczytano: new Date().toISOString(), ...dane }));
  } catch (e) {
    console.error(`[api/firma/${widok}]`, e);
    return NextResponse.json({ error: "Odczyt nie udał się" }, { status: 500 });
  }
}
