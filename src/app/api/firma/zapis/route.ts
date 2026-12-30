import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { authorizeFirmaRequest } from "@/lib/services/firma-auth";
import { FIRMA_CZYNNOSCI } from "@/lib/services/firma-action-list";
import { opisCzynnosci, wykonajCzynnosc } from "@/lib/services/firma-actions";
import { FIRMA_WRITES, FirmaWriteError, firmaWriter } from "@/lib/services/firma-writes";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_ACCOUNT = "Zapis jest wyłączony. Włącza go osoba z zakupów w OnTime: Ustawienia, „Firma AI”";

const wszystkie = () => [...Object.keys(FIRMA_WRITES), ...Object.keys(FIRMA_CZYNNOSCI)];

/** Czy zapis jest gotowy i co potrafi: firma AI pyta o to, zanim pokaże właścicielowi, że zapisze sama. */
export async function GET(request: Request) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  if (!(await firmaWriter())) return NextResponse.json({ error: NO_ACCOUNT }, { status: 503 });
  return NextResponse.json({ operacje: wszystkie(), czynnosci: opisCzynnosci(FIRMA_CZYNNOSCI) });
}

/**
 * Jeden zatwierdzony zapis: `{ operacja, ...pola }`. Listy i ich granice: `firma-writes.ts` (zapisy z własną logiką) i `firma-action-list.ts`
 * (akcje ekranów; najpierw `sprawdz: true`, potem zapis z odciskiem).
 */
export async function POST(request: Request) {
  const denied = authorizeFirmaRequest(request.headers.get("authorization"));
  if (denied) return denied;
  const input = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const operacja = input && typeof input === "object" && typeof input.operacja === "string" ? input.operacja : "";
  const czynnosc = Object.hasOwn(FIRMA_CZYNNOSCI, operacja) ? FIRMA_CZYNNOSCI[operacja] : undefined;
  if (!input || (!czynnosc && !Object.hasOwn(FIRMA_WRITES, operacja))) {
    return NextResponse.json({ error: "Nie ma takiej operacji", operacje: wszystkie() }, { status: 400 });
  }
  // Te zapisy nie mają podglądu: pominięte `sprawdz` utworzyłoby prawdziwy dokument.
  if (!czynnosc && input.sprawdz !== undefined) {
    return NextResponse.json({ error: `${operacja} nie ma podglądu${operacja.startsWith("zd_") ? "; zamówienie sprawdza zd_sprawdz" : ""}.` }, { status: 400 });
  }
  const writer = await firmaWriter();
  if (!writer) return NextResponse.json({ error: NO_ACCOUNT }, { status: 503 });
  try {
    const wynik = czynnosc ? await wykonajCzynnosc(operacja, czynnosc, input, writer) : await FIRMA_WRITES[operacja]!(input, writer);
    if (operacja !== "zd_sprawdz" && input.sprawdz !== true) revalidatePath("/", "layout"); // sama kontrola niczego nie zmienia
    return NextResponse.json({ ok: true, ...wynik });
  } catch (e) {
    if (e instanceof FirmaWriteError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(`[api/firma/zapis/${operacja}]`, e);
    // Zapis mógł dojść (np. zerwane połączenie z Subiektem): firma AI pokaże „nie wiadomo” i nie ponowi sama.
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Zapis nie udał się", niepewny: true }, { status: 500 });
  }
}
