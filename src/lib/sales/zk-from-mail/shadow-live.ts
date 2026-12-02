/**
 * Tryb cienia na żywo: Gmail (tylko odczyt), Subiekt live (SUBIEKT_API_BASE_URL, tylko GET: wyszukiwarka towarów
 * i klientów, ZK handlowców, karty), baza (migracja 217). Wyszukiwarka jest na tym samym hoście co ZK handlowców —
 * host ekranu (SUBIEKT_API_ZK_BASE_URL) to do czasu zgody kopia testowa :5082 z nieaktualnym katalogiem i innymi
 * nowymi towarami, więc cień na nim mierzyłby i uczyłby się na złych danych. Włączony tylko dla skrzynek
 * z ZK_MAIL_SHADOW_GMAILS (lista adresów Gmail pilotażowych handlowców, po przecinku) — bez tej zmiennej nic nie czyta.
 */

import { isUndefinedTableError } from "@/lib/db/pool";
import { captureServerEvent } from "@/lib/posthog/server";
import { fetchGmailAttachment, getGmailMessageMeta, getGmailMessageTextAndHtml, listGmailMessages } from "@/lib/google/gmail";
import { gmailReadTokenForUser } from "@/lib/google/gmail-connections";
import {
  getSubiektKontrahent,
  getSubiektProduct,
  getSubiektZk,
  resolveSubiektIssuerId,
  searchSubiektCustomers,
  searchSubiektFs,
  searchSubiektProducts,
  searchSubiektZk,
  searchSubiektZkHostClients,
  searchSubiektZkHostProducts,
} from "@/lib/subiekt/api";
import { getSubiektConfig } from "@/lib/subiekt/config";
import { parseMailWithDocuments, ZK_MAIL_MAX_CHARS, ZK_MAIL_MAX_HTML_CHARS, ZK_MAIL_MAX_LINES, type ZkMailDocumentText } from "./analyze";
import { ZK_MAIL_MAX_PDFS, zkAttachmentSource, zkVisibleAttachments } from "./attachments";
import { mailTextForAnalysis } from "./inbox";
import { mapLimit, matchZkMail, toClientOption, type ZkMatchDeps } from "./match";
import { pdfOrderText, ZK_PDF_MAX_BYTES } from "./pdf-text";
import { runZkMailShadowCycle, type ShadowCycleDeps, type ShadowCycleResult, type ShadowZk } from "./shadow-cycle";
import { shadowGmails } from "./shadow";
import * as store from "./shadow-store";

/** Data ostatniej FS albo ZK klienta z ostatniego roku (główny Subiekt, tylko odczyt) — wybór karty, gdy pasuje kilka. */
async function clientLastDocDate(khId: number): Promise<string | null> {
  const range = { kh_id: khId, dataOd: new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10), dataDo: new Date().toISOString().slice(0, 10), page: 1, pageSize: 20 };
  const own = (d: { dok_OdbiorcaId?: unknown; dok_PlatnikId?: unknown }) => [d.dok_OdbiorcaId, d.dok_PlatnikId].map(Number).includes(khId);
  const [fs, zk] = await Promise.all([searchSubiektFs(range as never), searchSubiektZk(range as never)]);
  const dates = [...(fs.data ?? []), ...(zk.data ?? [])].filter(own).map((d) => String(d.dok_DataWyst ?? "").slice(0, 10)).filter(Boolean);
  return dates.sort().at(-1) ?? null;
}

/** Brak tabel cienia (migracja niewgrana) = brak nauki, nie błąd ekranu. */
const orEmpty = async <T>(fn: () => Promise<T>, empty: T): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (isUndefinedTableError(e)) return empty;
    throw e;
  }
};

const learned = {
  learnedClients: (senderKey: string) => orEmpty(() => store.learnedClientsFor(senderKey), []),
  learnedAlias: (khId: number, key: string) => orEmpty(() => store.learnedAliasFor(khId, key), null),
};

/** Dopasowanie na ekranie: wyszukiwarka hosta ZK (tam powstaje ZK), nauka z cienia. */
export const zkLiveMatchDeps: ZkMatchDeps = {
  searchProducts: (params) => searchSubiektZkHostProducts(params),
  searchClients: (params) => searchSubiektZkHostClients(params),
  clientLastDocDate,
  ...learned,
};

/** Dopasowanie w cieniu: ten sam kod, wyszukiwarka na Subiekcie live — tym samym, z którego są ZK handlowców. */
const shadowMatchDeps: ZkMatchDeps = {
  searchProducts: async (params) => (await searchSubiektProducts(params)).data ?? [],
  searchClients: async (params) => (await searchSubiektCustomers(params)).data ?? [],
  clientLastDocDate,
  ...learned,
};

const productService = new Map<number, boolean>();
async function isService(towarId: number, symbol: string): Promise<boolean> {
  if (/^koszty\//i.test(symbol)) return true;
  if (!productService.has(towarId)) {
    const p = await getSubiektProduct(towarId).catch(() => null);
    productService.set(towarId, Number(p?.tw_Rodzaj) === 2);
  }
  return productService.get(towarId)!;
}

type ZkListRow = Record<string, unknown>;

/** ZK z pozycjami; `cache` — w obrębie jednego przebiegu (te same ZK sprawdza kilka maili). */
async function zkWithLines(d: ZkListRow, khId: number, cache: Map<number, ShadowZk>): Promise<ShadowZk> {
  const id = Number(d.dok_Id);
  const hit = cache.get(id);
  if (hit) return hit;
  const doc = (await getSubiektZk(id)) as unknown as Record<string, unknown>;
  const lines = [];
  for (const l of (doc.dok_Pozycja ?? []) as Array<Record<string, unknown>>) {
    const towarId = Number(l.ob_TowId ?? l.tw_Id);
    const symbol = String(l.tw_Symbol ?? "");
    lines.push({ towarId, symbol, nazwa: String(l.tw_Nazwa ?? ""), qty: Number(l.ob_Ilosc ?? 0), service: await isService(towarId, symbol) });
  }
  const zk: ShadowZk = {
    kind: "zk",
    id,
    number: String(d.dok_NrPelny ?? ""),
    date: String(d.dok_DataWyst ?? "").slice(0, 10),
    ref: `${doc.dok_NrPelnyOryg ?? ""} ${doc.dok_Uwagi ?? ""}`,
    personelId: Number(d.dok_PersonelId ?? doc.dok_PersonelId),
    khId,
    lines,
  };
  cache.set(id, zk);
  return zk;
}

async function clientZk(khId: number, from: string, to: string, cache: Map<number, ShadowZk>): Promise<ShadowZk[]> {
  const list = await searchSubiektZk({ kh_id: khId, dataOd: from, dataDo: to, page: 1, pageSize: 50 } as never);
  const out: ShadowZk[] = [];
  for (const d of (list.data ?? []) as unknown as ZkListRow[]) {
    if (![d.dok_OdbiorcaId, d.dok_PlatnikId].map(Number).includes(khId)) continue;
    out.push(await zkWithLines(d, khId, cache));
  }
  return out;
}

/** Wszystkie ZK handlowca z okna (lista bez filtra klienta, strony po 200 — limit API), pozycje tylko jego ZK. */
async function issuerZk(personelId: number, from: string, to: string, cache: Map<number, ShadowZk>): Promise<ShadowZk[]> {
  const out: ShadowZk[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = ((await searchSubiektZk({ dataOd: from, dataDo: to, page, pageSize: 200 } as never)).data ?? []) as unknown as ZkListRow[];
    for (const d of rows) if (Number(d.dok_PersonelId) === personelId) out.push(await zkWithLines(d, Number(d.dok_OdbiorcaId), cache));
    if (rows.length < 200) break;
  }
  return out;
}

function liveDeps(gmails: string[]): ShadowCycleDeps {
  const tokens = new Map<string, string | null>();
  const token = async (userId: string) => {
    if (!tokens.has(userId)) {
      const conn = await gmailReadTokenForUser(userId);
      tokens.set(userId, conn.ok ? conn.token : null);
    }
    return tokens.get(userId)!;
  };
  const zkCache = new Map<number, ShadowZk>();
  return {
    now: () => Date.now(),
    mailboxes: () => store.shadowMailboxes(gmails),
    async newMails(userId, limit) {
      const t = await token(userId);
      if (!t) return null;
      // 200 najnowszych z 2 dni: przy dużej skrzynce zamówienie nie wypada z listy, zanim przebieg do niego dojdzie.
      const listed = await listGmailMessages(t, "in:inbox newer_than:2d", 200);
      const seen = await store.shadowSeenIds(userId, listed.map((m) => m.id));
      const fresh = listed.filter((m) => !seen.has(m.id)).slice(0, limit);
      const metas = await mapLimit(fresh, 4, (m) => getGmailMessageMeta(t, m.id));
      return metas
        .filter((m): m is NonNullable<typeof m> => m != null)
        .map((m) => ({ id: m.id, subject: m.subject.trim(), receivedAt: m.receivedAt, bulk: m.bulk }));
    },
    async parseMail(userId, mail) {
      const t = await token(userId);
      if (!t) return null;
      const [meta, content] = await Promise.all([getGmailMessageMeta(t, mail.id), getGmailMessageTextAndHtml(t, mail.id)]);
      if (!meta || !content) return null;
      // PDF lokalnie (bez AI), id załącznika z tej samej odpowiedzi co treść; zdjęcia pomijamy (odczyt AI, z niego się nie uczymy).
      const pdfs = zkVisibleAttachments(meta.attachments).filter((a) => a.kind === "pdf" && a.size <= ZK_PDF_MAX_BYTES).slice(0, ZK_MAIL_MAX_PDFS);
      const documents: ZkMailDocumentText[] = [];
      for (const a of pdfs) {
        const data = await fetchGmailAttachment(t, mail.id, a.attachmentId).catch(() => null);
        const text = data ? await pdfOrderText(new Uint8Array(data)) : null;
        if (text) documents.push({ label: zkAttachmentSource("pdf", a.filename), text: text.slice(0, ZK_MAIL_MAX_CHARS) });
      }
      const text = mailTextForAnalysis({ from: meta.from, subject: meta.subject, body: content.text }).slice(0, ZK_MAIL_MAX_CHARS);
      const html = content.html && content.html.length <= ZK_MAIL_MAX_HTML_CHARS ? content.html : undefined;
      const parsed = parseMailWithDocuments(text, html, documents);
      return { parsed: { ...parsed, lines: parsed.lines.slice(0, ZK_MAIL_MAX_LINES) }, text };
    },
    match: (parsed) => matchZkMail(parsed, shadowMatchDeps),
    // Użytkownicy z hosta live — ZK handlowców też są z live (host kreatora ZD bywa kopią testową).
    issuerId: (loginEmail) => resolveSubiektIssuerId(loginEmail, getSubiektConfig()!),
    clientZk: (khId, from, to) => clientZk(khId, from, to, zkCache),
    issuerZk: (personelId, from, to) => issuerZk(personelId, from, to, zkCache),
    clientCard: async (khId) => {
      const k = await getSubiektKontrahent(khId).catch(() => null);
      return k ? toClientOption(k) : null;
    },
    alert: (e) => captureServerEvent("zk_mail_shadow_sure_wrong", e),
    store: {
      insert: store.insertShadow,
      pending: store.pendingShadows,
      close: store.closeShadow,
      touch: store.touchShadow,
      contradictAlias: store.contradictAlias,
      contradictClient: store.contradictClient,
      learnClient: store.learnClientLink,
      learnAliases: store.learnLineAliases,
      zkLearned: store.zkLearned,
      purge: store.purgeOldShadows,
    },
  };
}

/**
 * Jeden przebieg cienia do `deadline`. null = wyłączony (brak skrzynek w ZK_MAIL_SHADOW_GMAILS albo Subiekta live);
 * „brak tabel” = migracja 217 niewgrana.
 */
export async function runZkMailShadowLive(opts: { deadline: number }): Promise<ShadowCycleResult | { skipped: string } | null> {
  const gmails = shadowGmails();
  if (!gmails.length || !getSubiektConfig()) return null;
  try {
    return await runZkMailShadowCycle(liveDeps(gmails), opts);
  } catch (e) {
    if (isUndefinedTableError(e)) return { skipped: "brak tabel cienia (migracja 217)" };
    throw e;
  }
}
