/**
 * Zapisy organizacji AI działu dostaw (`POST /api/firma/zapis`): odpowiedź na tablicy, termin realizacji ZD i korekty ilości
 * w propozycji Automatu. Każdy zapis zatwierdza wcześniej właściciel w biurze firmy AI; tutaj jest podpisany kontem osoby,
 * która włączyła zapis w Ustawieniach (`data/firma-writer-setting.ts`). ZD powstaje tylko drogą Kreatora (`firma-kreator.ts`). Nic tu nie wysyła maila z ZD,
 * niczego nie usuwa i nie zmienia ustawień.
 *
 * Ponowienie po zerwanym połączeniu jest bezpieczne: ta sama odpowiedź nie doda się drugi raz, a termin i ilości są ustawiane wprost.
 */
import { canAccessZdEstimate, isAdmin } from "@/lib/auth-roles";
import { DEPARTMENT_BOARD_THREAD_SELECT, type DepartmentBoardThreadRow } from "@/lib/data/department-board";
import { fetchFirmaWriterId } from "@/lib/data/firma-writer-setting";
import { fetchZdAutoProposalById, saveZdFirmaCorrections, type ZdFirmaCorrections } from "@/lib/data/zd-auto-proposals";
import {
  BOARD_SUPPLIER_FILE_MAX_BYTES,
  BOARD_SUPPLIER_FILE_MAX_COUNT,
  boardDocumentFileType,
  boardSupplierFileType,
  looksLikeBoardDocumentBytes,
  looksLikeBoardImageBytes,
} from "@/lib/department-board/attachments";
import { saveBoardReply, type BoardSupplierFileData } from "@/lib/department-board/board-reply";
import { ZD_AUTO_PROPOSAL_EDIT_MAX_UNITS } from "@/lib/orders/zd-auto-proposal-create";
import { zdTerminError } from "@/lib/orders/zd-send-plan";
import { getSubiektOrdersZd, searchSubiektOrdersZd, setSubiektOrdersZdTermin } from "@/lib/subiekt/api";
import { query } from "@/lib/db/pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayDateKeyInWarsaw } from "@/lib/time/warsaw";
import { FirmaWriteError, type FirmaWriter } from "@/lib/services/firma-write-types";
import { zdOznacz, zdSprawdz, zdUtworz } from "@/lib/services/firma-kreator";
import type { UserRole, Workspace } from "@/types/database";

export { FirmaWriteError, type FirmaWriter };
type Input = Record<string, unknown>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `dok_Status` ZD: 8 = zrealizowane. */
const ZD_DONE = 8;

function text(input: Input, key: string, max: number): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim()) throw new FirmaWriteError(400, `Brak pola „${key}”.`);
  if (value.trim().length > max) throw new FirmaWriteError(400, `Pole „${key}” ma ponad ${max} znaków.`);
  return value.trim();
}

/** Konto, którym podpisane są zapisy; null = nikt nie włączył zapisu albo to konto straciło prawo do tablicy zakupów i Kreatora. */
export async function firmaWriter(): Promise<FirmaWriter | null> {
  const userId = await fetchFirmaWriterId();
  if (!userId) return null;
  const { data, error } = await createAdminClient().from("profiles").select("id, role, email, assigned_workspaces").eq("id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { id: string; role: UserRole; email: string | null; assigned_workspaces: Workspace[] | null } | null;
  return row && (isAdmin(row.role) || canAccessZdEstimate(row.role, row.assigned_workspaces ?? [])) ? { id: row.id, role: row.role, email: row.email ?? "" } : null;
}

function files(raw: unknown): BoardSupplierFileData[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > BOARD_SUPPLIER_FILE_MAX_COUNT) throw new FirmaWriteError(400, `Najwyżej ${BOARD_SUPPLIER_FILE_MAX_COUNT} plików.`);
  return raw.map((f: Input) => {
    const filename = text(f ?? {}, "nazwa", 200);
    const type = boardSupplierFileType(filename);
    if (!type) throw new FirmaWriteError(400, `„${filename}”: dozwolone PDF, zdjęcia, Excel, Word i CSV.`);
    const data = Buffer.from(typeof f.tresc === "string" ? f.tresc : "", "base64");
    if (data.length > BOARD_SUPPLIER_FILE_MAX_BYTES) throw new FirmaWriteError(400, `„${filename}” jest za duży.`);
    if (!(boardDocumentFileType(filename) ? looksLikeBoardDocumentBytes(data, type.ext) : looksLikeBoardImageBytes(data, type.mime))) {
      throw new FirmaWriteError(400, `„${filename}” nie wygląda na plik ${type.ext.toUpperCase()}.`);
    }
    return { filename, data, ...type };
  });
}

/** { watek, tresc, przygotowano, pliki? } — odpowiedź zakupów na pytanie handlowca, z mailem do niego jak z ekranu. */
async function tablicaOdpowiedz(input: Input, writer: FirmaWriter) {
  const threadId = text(input, "watek", 40);
  const body = text(input, "tresc", 8000);
  const prepared = Date.parse(text(input, "przygotowano", 40));
  if (!UUID_RE.test(threadId) || !Number.isFinite(prepared)) throw new FirmaWriteError(400, "Zły numer wątku albo czas przygotowania.");
  const supplierFileData = files(input.pliki);
  const db = createAdminClient();
  const { data, error } = await db.from("department_board_threads").select(DEPARTMENT_BOARD_THREAD_SELECT).eq("id", threadId).maybeSingle();
  if (error) throw new Error(error.message);
  const thread = data as unknown as DepartmentBoardThreadRow | null;
  if (!thread || thread.kind !== "question") throw new FirmaWriteError(404, "Nie ma takiego pytania na tablicy.");
  const { data: rows, error: postsError } = await db
    .from("department_board_posts")
    .select("id, created_by, body, created_at")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (postsError) throw new Error(postsError.message);
  const newer = ((rows ?? []) as Array<{ id: string; created_by: string; body: string; created_at: string }>).filter((p) => Date.parse(p.created_at) > prepared);
  const same = newer.find((p) => p.created_by === writer.id && p.body === body);
  if (same) return { wpis: same.id, juzBylo: true };
  if (thread.archived_at) throw new FirmaWriteError(409, "To pytanie jest już zakończone.");
  if (newer.length) throw new FirmaWriteError(409, "Od przygotowania odpowiedzi w wątku pojawił się nowy wpis. Przeczytaj go i przygotuj odpowiedź jeszcze raz.");
  // Odpowiedź handlowcowi zamyka w Poczcie odpowiedzi dostawców z tego wątku, więc nie może wyprzedzić takiej, której nikt jeszcze nie widział.
  const { rows: odDostawcy } = await query(
    `SELECT 1 FROM supplier_mail_messages m JOIN supplier_inquiry_emails i ON i.id = m.case_id
      WHERE m.case_kind = 'inquiry' AND i.thread_id = $1 AND m.kind IN ('supplier', 'bounce') AND m.handled_at IS NULL AND m.created_at > $2 LIMIT 1`,
    [threadId, new Date(prepared).toISOString()]
  );
  if (odDostawcy.length) throw new FirmaWriteError(409, "Od przygotowania odpowiedzi przyszedł do tego pytania mail od dostawcy. Przeczytaj go i przygotuj odpowiedź jeszcze raz.");
  const { post } = await saveBoardReply({ thread, userId: writer.id, isProcurement: true, isSales: false, body, supplierFileData });
  return { wpis: (post as { id: string }).id, juzBylo: false };
}

const docNumber = (value: unknown) => String(value ?? "").toUpperCase().replace(/\s+/g, " ").trim().replace(/^ZD\s*/, "");

/** { zd, termin } — termin realizacji ZD w Subiekcie, tą samą drogą co po wysyłce z Kreatora. */
async function terminZd(input: Input) {
  const zd = docNumber(text(input, "zd", 40));
  const termin = text(input, "termin", 10);
  if (!/^\d{1,6}\/[\w/-]{1,20}$/.test(zd)) throw new FirmaWriteError(400, "Podaj pełny numer ZD, np. ZD 12/11/2026.");
  const invalid = zdTerminError(termin, todayDateKeyInWarsaw());
  if (invalid) throw new FirmaWriteError(400, invalid);
  const found = ((await searchSubiektOrdersZd({ search: zd, page: 1, pageSize: 50 })).data ?? []).filter((d) => docNumber(d.dok_NrPelny) === zd);
  if (found.length !== 1) throw new FirmaWriteError(404, found.length ? `W Subiekcie jest więcej niż jedno ZD ${zd}.` : `W Subiekcie nie ma ZD ${zd}.`);
  const dokId = Number(found[0]!.dok_Id);
  const doc = await getSubiektOrdersZd(dokId);
  if (Number(doc.dok_Status) === ZD_DONE) throw new FirmaWriteError(409, `ZD ${zd} jest już zrealizowane.`);
  const bylo = String(doc.dok_TerminRealizacji ?? "").slice(0, 10) || null;
  if (bylo === termin) return { zd: doc.dok_NrPelny ?? zd, bylo, jest: termin, juzBylo: true };
  const jest = await setSubiektOrdersZdTermin(dokId, termin);
  if (jest !== termin) throw new Error(`Subiekt zapisał termin ${jest ?? "pusty"} zamiast ${termin}. Sprawdź ZD ${zd} w Subiekcie.`);
  return { zd: doc.dok_NrPelny ?? zd, bylo, jest, juzBylo: false };
}

/** { propozycja, pozycje: [{ symbol, ilosc }], powod } — tylko zmieniane pozycje; 0 usuwa, reszta zostaje. ZD tworzy człowiek. */
async function kreatorIlosci(input: Input) {
  const id = text(input, "propozycja", 40);
  const powod = text(input, "powod", 500);
  if (!UUID_RE.test(id)) throw new FirmaWriteError(400, "Zły numer propozycji Automatu.");
  if (!Array.isArray(input.pozycje) || !input.pozycje.length || input.pozycje.length > 500) throw new FirmaWriteError(400, "Podaj pozycje do zmiany.");
  const proposal = await fetchZdAutoProposalById(id);
  if (!proposal) throw new FirmaWriteError(404, "Nie ma takiej propozycji Automatu.");
  if (!["pending", "deferred"].includes(proposal.status) || proposal.createAttemptedAt) {
    throw new FirmaWriteError(409, "Ta propozycja Automatu już nie czeka: zatwierdzono ją, odrzucono albo zastąpiła ją nowsza.");
  }
  const bySymbol = new Map(proposal.lines.map((l) => [l.symbol.trim().toUpperCase(), l]));
  const ilosci: ZdFirmaCorrections["ilosci"] = {};
  const obce: string[] = [];
  for (const p of input.pozycje as Input[]) {
    const symbol = text(p ?? {}, "symbol", 60);
    const line = bySymbol.get(symbol.toUpperCase());
    const ilosc = p.ilosc;
    if (typeof ilosc !== "number" || !Number.isInteger(ilosc) || ilosc < 0 || ilosc > ZD_AUTO_PROPOSAL_EDIT_MAX_UNITS) {
      throw new FirmaWriteError(400, `${symbol}: ilość to liczba całkowita od 0 do ${ZD_AUTO_PROPOSAL_EDIT_MAX_UNITS}.`);
    }
    if (!line) obce.push(symbol);
    else ilosci[String(line.twId)] = [line.zdUnits, ilosc];
  }
  if (obce.length) throw new FirmaWriteError(400, `W propozycji Automatu nie ma: ${obce.slice(0, 10).join(", ")}. Dodasz je w Kreatorze.`);
  if (!(await saveZdFirmaCorrections(id, { zapisano: new Date().toISOString(), powod, ilosci }))) {
    throw new FirmaWriteError(409, "Ta propozycja Automatu właśnie przestała czekać.");
  }
  return { propozycja: id, zmienione: Object.values(ilosci).filter(([a, b]) => a !== b).length };
}

export const FIRMA_WRITES: Record<string, (input: Input, writer: FirmaWriter) => Promise<object>> = {
  tablica_odpowiedz: tablicaOdpowiedz,
  termin_zd: terminZd,
  kreator_ilosci: kreatorIlosci,
  zd_sprawdz: zdSprawdz,
  zd_utworz: zdUtworz,
  zd_oznacz: zdOznacz,
};
