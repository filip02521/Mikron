"use server";

import { requireSalesAccount } from "@/lib/auth";
import {
  createSubiektZk,
  getSubiektZkFromZkHost,
  resolveSubiektIssuerId,
  searchSubiektZkHostClients,
  searchSubiektZkHostProducts,
  zkHostConfigOrThrow,
} from "@/lib/subiekt/api";
import { resolveSubiektZkConfig } from "@/lib/subiekt/config";
import {
  parseMailWithDocuments,
  ZK_MAIL_MAX_CHARS,
  ZK_MAIL_MAX_HTML_CHARS,
  ZK_MAIL_MAX_LINES,
  type ZkMailDocumentText,
} from "@/lib/sales/zk-from-mail/analyze";
import {
  cardHasEmail,
  mapLimit,
  matchZkMail,
  toClientOption,
  toProductOption,
  ZK_MATCH_MAX_CANDIDATES,
  type ZkClientOption,
  type ZkMailMatch,
  type ZkProductOption,
} from "@/lib/sales/zk-from-mail/match";
import {
  previewSymbols,
  zkCreateFailure,
  validateZkCreateRequest,
  zkReadbackMismatches,
  type ZkMailCreateRequest,
} from "@/lib/sales/zk-from-mail/create";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";
import { gmailReadTokenForUser } from "@/lib/google/gmail-connections";
import { zkLiveMatchDeps } from "@/lib/sales/zk-from-mail/shadow-live";
import { fetchGmailAttachment, getGmailMessageMeta, getGmailMessageTextAndHtml, listGmailMessages } from "@/lib/google/gmail";
import { pdfOrderText, ZK_PDF_MAX_BYTES } from "@/lib/sales/zk-from-mail/pdf-text";
import { imageLinesToMailLines, readOrderImage, ZK_IMAGE_MAX_BYTES } from "@/lib/sales/zk-from-mail/image-read";
import { ZK_MAIL_MAX_PDFS, zkAttachmentSource, zkVisibleAttachments, type ZkAttachmentKind } from "@/lib/sales/zk-from-mail/attachments";
import { isCustomsAiConfigured, userFacingCustomsAiError } from "@/lib/customs/customs-ai";
import type { MatchedZkLine } from "@/lib/sales/zk-from-mail/match";
import {
  inboxSenderKind,
  looksLikeOrderMail,
  mailTextForAnalysis,
  parseFromHeader,
  ZK_MAIL_INBOX_MAX,
  zkMailInboxQuery,
  type ZkInboxSenderKind,
} from "@/lib/sales/zk-from-mail/inbox";

const MAX_MAIL_CHARS = ZK_MAIL_MAX_CHARS;
const MAX_MAIL_LINES = ZK_MAIL_MAX_LINES;
const MAX_MAIL_HTML_CHARS = ZK_MAIL_MAX_HTML_CHARS;

const deps = zkLiveMatchDeps;

export type ZkMailAnalyzeResult =
  | ({ ok: true; senderEmail: string | null; skippedLines: number } & ZkMailMatch)
  | { ok: false; message: string };

export type ZkMailDocument = ZkMailDocumentText;

/**
 * Czyta wklejony albo wybrany mail i proponuje klienta i pozycje. Nic nie zapisuje.
 * HTML = tabela zamówienia z Gmaila; `documents` = tekst PDF-ów z załączników (pozycje podpisane plikiem).
 */
export async function actionZkMailAnalyze(text: string, html?: string | null, documents: ZkMailDocument[] = []): Promise<ZkMailAnalyzeResult> {
  await requireSalesAccount("read");
  const raw = String(text ?? "");
  const docs = (Array.isArray(documents) ? documents : [])
    .slice(0, ZK_MAIL_MAX_PDFS)
    .map((d) => ({ label: String(d?.label ?? "").slice(0, 200), text: String(d?.text ?? "").slice(0, MAX_MAIL_CHARS) }))
    .filter((d) => d.text.trim());
  if (!raw.trim() && !docs.length) return { ok: false, message: "Wklej treść maila." };
  if (raw.length > MAX_MAIL_CHARS) return { ok: false, message: "Mail jest za długi. Wklej samą treść zamówienia, bez cytatów i stopki." };
  const zkHost = resolveSubiektZkConfig();
  if (!zkHost.ok) return { ok: false, message: zkHost.message };

  const htmlRaw = typeof html === "string" && html.length <= MAX_MAIL_HTML_CHARS ? html : undefined;
  const parsed = parseMailWithDocuments(raw, htmlRaw, docs);
  const lines = parsed.lines.slice(0, MAX_MAIL_LINES);
  try {
    const match = await matchZkMail({ ...parsed, lines }, deps);
    return { ok: true, senderEmail: parsed.senderEmail, skippedLines: parsed.lines.length - lines.length, ...match };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się połączyć z Subiektem. Spróbuj ponownie za chwilę.") };
  }
}

function validQuery(query: string): string | null {
  const q = String(query ?? "").trim();
  return q.length >= 2 && q.length <= 80 ? q : null;
}

export async function actionZkMailSearchProducts(
  query: string
): Promise<{ ok: true; items: ZkProductOption[] } | { ok: false; message: string }> {
  await requireSalesAccount("read");
  const q = validQuery(query);
  if (!q) return { ok: false, message: "Wpisz co najmniej 2 znaki." };
  try {
    const items = (await searchSubiektZkHostProducts({ search: q, pageSize: 10 })).filter((p) => !p.tw_Zablokowany);
    return { ok: true, items: items.map(toProductOption) };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wyszukać towaru.") };
  }
}

export async function actionZkMailSearchClients(
  query: string
): Promise<{ ok: true; items: ZkClientOption[] } | { ok: false; message: string }> {
  await requireSalesAccount("read");
  const q = validQuery(query);
  if (!q) return { ok: false, message: "Wpisz co najmniej 2 znaki." };
  try {
    const items = await searchSubiektZkHostClients({ search: q, pageSize: ZK_MATCH_MAX_CANDIDATES * 2 });
    return { ok: true, items: items.map(toClientOption) };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się wyszukać klienta.") };
  }
}

export type ZkMailCreateResult =
  | { ok: true; dokId: number; numer: string; clientName: string; lineCount: number; mismatches: string[] }
  | { ok: false; message: string; uncertain?: boolean };

/** Tworzy ZK w Subiekcie z zatwierdzonego podglądu, potem odczytuje je z powrotem. */
export async function actionZkMailCreate(input: ZkMailCreateRequest): Promise<ZkMailCreateResult> {
  const user = await requireSalesAccount("mutate");
  const validated = validateZkCreateRequest(input ?? { khId: null, lines: null });
  if (!validated.ok) return validated;

  let config;
  try {
    config = zkHostConfigOrThrow();
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e) };
  }

  // Brak pewnego dopasowania konta → „Wystawił” zostaje operatorem Sfery (jak w formularzu testowym).
  const personelId = await resolveSubiektIssuerId(user.email, config, false).catch(() => null);
  const body = { ...validated.body, ...(personelId ? { personelId } : {}) };

  let created;
  try {
    created = await createSubiektZk(body);
  } catch (e) {
    return { ok: false, ...zkCreateFailure(e) };
  }

  const fallbackNumer = created.dok_NrPelny?.trim() || `ZK/${created.dok_Id}`;
  try {
    const doc = await getSubiektZkFromZkHost(created.dok_Id);
    const lines = doc.dok_Pozycja ?? [];
    const client = doc.kh__Kontrahent_Odbiorca ?? doc.kh__Kontrahent_Platnik ?? null;
    return {
      ok: true,
      dokId: created.dok_Id,
      numer: doc.dok_NrPelny?.trim() || fallbackNumer,
      clientName: client ? toClientOption(client).nazwa : "",
      lineCount: lines.length,
      mismatches: zkReadbackMismatches(validated.body, doc, previewSymbols(input?.lines)),
    };
  } catch {
    // ZK powstało — nie każ tworzyć drugiego; brak odczytu pokazujemy jako różnicę do sprawdzenia.
    return {
      ok: true,
      dokId: created.dok_Id,
      numer: fallbackNumer,
      clientName: "",
      lineCount: 0,
      mismatches: ["nie udało się odczytać ZK z Subiekta, sprawdź je w Subiekcie"],
    };
  }
}

export type ZkInboxItem = {
  id: string;
  fromName: string;
  fromEmail: string;
  senderKind: ZkInboxSenderKind;
  subject: string;
  receivedAt: string;
  snippet: string;
  hasAttachment: boolean;
  orderLike: boolean;
  /** Karta klienta w Subiekcie z tym adresem (tylko nadawcy spoza firmy). */
  clientName: string | null;
};

export type ZkMailInboxResult =
  | { ok: true; state: "connected"; email: string; items: ZkInboxItem[] }
  | { ok: true; state: "none" | "reconnect" | "unconfigured" }
  | { ok: false; message: string };

/** Maile z ostatnich 14 dni ze skrzynki zalogowanej osoby. Nic nie zapisuje — ani w OnTime, ani w Gmailu. */
export async function actionZkMailInbox(search?: string | null): Promise<ZkMailInboxResult> {
  const user = await requireSalesAccount("read");
  try {
    const conn = await gmailReadTokenForUser(user.id);
    if (!conn.ok) return { ok: true, state: conn.reason };
    const listed = await listGmailMessages(conn.token, zkMailInboxQuery(search), ZK_MAIL_INBOX_MAX);
    const metas = (await mapLimit(listed, 6, (m) => getGmailMessageMeta(conn.token, m.id))).filter(
      (m): m is NonNullable<typeof m> => m != null
    );
    const own = conn.email.toLowerCase();
    const items = metas
      .map((m) => {
        const from = parseFromHeader(m.from);
        return {
          id: m.id,
          fromName: from.name,
          fromEmail: from.email,
          senderKind: inboxSenderKind(from.email),
          subject: m.subject.trim(),
          receivedAt: m.receivedAt,
          snippet: m.snippet.slice(0, 160),
          hasAttachment: m.attachments.some((a) => !a.inline),
          orderLike: looksLikeOrderMail({ subject: m.subject, snippet: m.snippet, bulk: m.bulk }),
          clientName: null as string | null,
        };
      })
      .filter((i) => i.fromEmail !== own);

    // Klient po adresie z karty — tylko gdy jest host ZK; błąd Subiektu nie blokuje listy maili.
    if (resolveSubiektZkConfig().ok) {
      const emails = [...new Set(items.filter((i) => i.senderKind === "external" && i.fromEmail).map((i) => i.fromEmail))];
      const names = new Map<string, string>();
      await mapLimit(emails, 4, async (email) => {
        const hits = await searchSubiektZkHostClients({ search: email, pageSize: 10 }).catch(() => []);
        const card = hits.find((k) => cardHasEmail(k, email));
        if (card) names.set(email, toClientOption(card).nazwa);
      });
      for (const i of items) i.clientName = names.get(i.fromEmail) ?? null;
    }
    return { ok: true, state: "connected", email: conn.email, items };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się pobrać maili z Gmaila. Spróbuj ponownie za chwilę.") };
  }
}

/** Załącznik wybranego maila: PDF ma tekst odczytany przy otwarciu (null = skan bez tekstu), zdjęcie czyta się kliknięciem. */
export type ZkMailAttachment = { filename: string; kind: ZkAttachmentKind; sizeKb: number; pdfText?: string | null };

export type ZkMailOpenResult =
  | { ok: true; text: string; html: string | null; subject: string; from: string; receivedAt: string; attachments: ZkMailAttachment[] }
  | { ok: false; message: string; reconnect?: boolean };

/** Treść wybranego maila (z przekazaną częścią) jako tekst do analizy. Tylko własna skrzynka. */
export async function actionZkMailOpen(messageId: string): Promise<ZkMailOpenResult> {
  const user = await requireSalesAccount("read");
  const id = String(messageId ?? "").trim();
  if (!/^[a-zA-Z0-9]{6,32}$/.test(id)) return { ok: false, message: "Nieprawidłowy mail." };
  try {
    const conn = await gmailReadTokenForUser(user.id);
    if (!conn.ok) return { ok: false, message: "Połącz Gmaila, żeby otworzyć mail.", reconnect: true };
    const [meta, content] = await Promise.all([getGmailMessageMeta(conn.token, id), getGmailMessageTextAndHtml(conn.token, id)]);
    if (!meta || !content) return { ok: false, message: "Tego maila nie ma już w skrzynce." };
    // PDF czytamy od razu (lokalnie, bez AI): id załącznika z tej samej odpowiedzi Gmaila (później bywa inne).
    let pdfs = 0;
    const attachments: ZkMailAttachment[] = await Promise.all(
      zkVisibleAttachments(meta.attachments).map(async (a) => {
        const item: ZkMailAttachment = { filename: a.filename, kind: a.kind, sizeKb: Math.round(a.size / 1024) };
        if (a.kind !== "pdf" || a.size > ZK_PDF_MAX_BYTES || pdfs++ >= ZK_MAIL_MAX_PDFS) return item;
        const data = await fetchGmailAttachment(conn.token, id, a.attachmentId).catch(() => null);
        return { ...item, pdfText: data ? await pdfOrderText(new Uint8Array(data)) : null };
      })
    );
    return {
      ok: true,
      text: mailTextForAnalysis({ from: meta.from, subject: meta.subject, body: content.text }).slice(0, MAX_MAIL_CHARS),
      html: content.html && content.html.length <= MAX_MAIL_HTML_CHARS ? content.html : null,
      subject: meta.subject.trim(),
      from: meta.from,
      receivedAt: meta.receivedAt,
      attachments,
    };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się otworzyć maila. Spróbuj ponownie.") };
  }
}

export type ZkMailImageResult =
  | { ok: true; lines: MatchedZkLine[]; preview: string | null }
  | { ok: false; message: string };

/** Zdjęcie wgrane z dysku (już zmniejszone w przeglądarce) albo zdjęcie / skan PDF z wybranego maila. */
export type ZkMailImageInput =
  | { kind: "upload"; filename: string; mimeType: string; dataBase64: string }
  | { kind: "gmail"; messageId: string; filename: string };

const IMAGE_MIME_RE = /^(image\/(jpeg|png|webp)|application\/pdf)$/;

/**
 * Odczyt pozycji ze zdjęcia przez Gemini (decyzja 9) i dopasowanie w Subiekcie. Nic nie zapisuje.
 * Każda pozycja wraca jako „do sprawdzenia”; `preview` = zmniejszony obraz do wycinków przy wierszach (tylko z Gmaila).
 */
export async function actionZkMailReadImage(input: ZkMailImageInput): Promise<ZkMailImageResult> {
  const user = await requireSalesAccount("read");
  if (!isCustomsAiConfigured()) return { ok: false, message: "Odczyt zdjęć jest wyłączony: brak klucza Google AI na serwerze. Wpisz pozycje ręcznie." };
  const zkHost = resolveSubiektZkConfig();
  if (!zkHost.ok) return { ok: false, message: zkHost.message };

  let data: Uint8Array;
  let mimeType: string;
  let filename: string;
  let preview: string | null = null;
  try {
    if (input?.kind === "upload") {
      filename = String(input.filename ?? "zdjęcie").slice(0, 120);
      mimeType = String(input.mimeType ?? "");
      if (!IMAGE_MIME_RE.test(mimeType)) return { ok: false, message: "Wgraj zdjęcie JPG, PNG albo WebP." };
      data = Buffer.from(String(input.dataBase64 ?? ""), "base64");
    } else if (input?.kind === "gmail") {
      const id = String(input.messageId ?? "").trim();
      if (!/^[a-zA-Z0-9]{6,32}$/.test(id)) return { ok: false, message: "Nieprawidłowy mail." };
      const conn = await gmailReadTokenForUser(user.id);
      if (!conn.ok) return { ok: false, message: "Połącz Gmaila, żeby odczytać załącznik." };
      const meta = await getGmailMessageMeta(conn.token, id);
      const ref = meta && zkVisibleAttachments(meta.attachments).find((a) => a.filename === input.filename && a.kind !== "other");
      if (!ref) return { ok: false, message: "Tego załącznika nie ma już w mailu." };
      if (ref.size > ZK_IMAGE_MAX_BYTES) return { ok: false, message: "Plik jest za duży do odczytu (ponad 8 MB)." };
      const raw = await fetchGmailAttachment(conn.token, id, ref.attachmentId);
      if (!raw) return { ok: false, message: "Tego załącznika nie ma już w mailu." };
      filename = ref.filename;
      if (ref.kind === "pdf") {
        mimeType = "application/pdf";
        data = new Uint8Array(raw);
      } else {
        // Ten sam obraz (obrócony wg EXIF, zmniejszony) idzie do AI i na ekran — wycinki z AI pasują do podglądu.
        const upright = await uprightJpeg(raw);
        if (!upright) return { ok: false, message: "Nie da się otworzyć tego zdjęcia. Zapisz je jako JPG i wgraj z dysku." };
        mimeType = "image/jpeg";
        data = new Uint8Array(upright);
        preview = `data:image/jpeg;base64,${upright.toString("base64")}`;
      }
    } else {
      return { ok: false, message: "Nie wybrano zdjęcia." };
    }
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się pobrać zdjęcia. Spróbuj ponownie.") };
  }
  if (!data.byteLength) return { ok: false, message: "Plik jest pusty." };
  if (data.byteLength > ZK_IMAGE_MAX_BYTES) return { ok: false, message: "Plik jest za duży do odczytu (ponad 8 MB)." };

  let read;
  try {
    read = await readOrderImage(data, mimeType);
  } catch (e) {
    return { ok: false, message: userFacingCustomsAiError(e) };
  }
  if (!read.length) return { ok: true, lines: [], preview };
  try {
    const lines = imageLinesToMailLines(read, zkAttachmentSource(mimeType === "application/pdf" ? "pdf" : "image", filename)).slice(0, MAX_MAIL_LINES);
    const match = await matchZkMail({ senderEmail: null, onlyOwnSender: false, nip: null, lines }, deps);
    return { ok: true, lines: match.lines, preview };
  } catch (e) {
    return { ok: false, message: userFacingErrorText(e, "Nie udało się połączyć z Subiektem. Spróbuj ponownie za chwilę.") };
  }
}

/** Zdjęcie z maila obrócone wg EXIF i zmniejszone do 1600 px (JPEG) — jak zdjęcie wgrane z przeglądarki. */
async function uprightJpeg(raw: Buffer): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    return await sharp(raw).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  } catch {
    return null;
  }
}
