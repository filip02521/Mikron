import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { authorizeFirmaRequest } from "@/lib/services/firma-auth";
import { FIRMA_WRITES, FirmaWriteError, firmaWriter } from "@/lib/services/firma-writes";

export const dynamic = "force-dynamic";

const NO_ACCOUNT = "Zapis jest wyłączony. Włącza go osoba z zakupów w OnTime: Ustawienia, „Firma AI”";

/** Czy zapis jest gotowy: firma AI pyta o to, zanim pokaże właścicielowi, że zapisze sama. */
export async function GET(request: Request) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  if (!(await firmaWriter())) return NextResponse.json({ error: NO_ACCOUNT }, { status: 503 });
  return NextResponse.json({ operacje: Object.keys(FIRMA_WRITES) });
}

/** Jeden zatwierdzony zapis: `{ operacja, ...pola }`. Lista operacji i ich granice: `firma-writes.ts`. */
export async function POST(request: Request) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  const input = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const operacja = input && typeof input === "object" && typeof input.operacja === "string" ? input.operacja : "";
  if (!input || !Object.hasOwn(FIRMA_WRITES, operacja)) {
    return NextResponse.json({ error: "Nie ma takiej operacji", operacje: Object.keys(FIRMA_WRITES) }, { status: 400 });
  }
  const writer = await firmaWriter();
  if (!writer) return NextResponse.json({ error: NO_ACCOUNT }, { status: 503 });
  try {
    const wynik = await FIRMA_WRITES[operacja]!(input, writer);
    if (operacja !== "zd_sprawdz") revalidatePath("/", "layout"); // sama kontrola niczego nie zmienia
    return NextResponse.json({ ok: true, ...wynik });
  } catch (e) {
    if (e instanceof FirmaWriteError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(`[api/firma/zapis/${operacja}]`, e);
    // Zapis mógł dojść (np. zerwane połączenie z Subiektem): firma AI pokaże „nie wiadomo” i nie ponowi sama.
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Zapis nie udał się", niepewny: true }, { status: 500 });
  }
}
