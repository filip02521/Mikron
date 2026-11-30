/**
 * Lista maili z Gmaila handlowca na „Nowe ZK z maila” — czysta logika (serwer i testy).
 * Pobieranie robi akcja serwera; tu: zapytanie, nadawca, „wygląda na zamówienie”, tekst do analizy.
 */

import { isOwnEmail } from "./parse";

/** Ostatnie 14 dni ze skrzynki odbiorczej — tyle obejmuje lista (plan, sekcja 4). */
export const ZK_MAIL_INBOX_DAYS = 14;
export const ZK_MAIL_INBOX_MAX = 40;

/** Zapytanie Gmaila: skrzynka odbiorcza z 14 dni, opcjonalnie z tym, co handlowiec wpisał w szukaj. */
export function zkMailInboxQuery(search?: string | null): string {
  const base = `in:inbox newer_than:${ZK_MAIL_INBOX_DAYS}d`;
  const extra = String(search ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  return extra ? `${base} ${extra}` : base;
}

export type ParsedFrom = { name: string; email: string };

/** „Jan Kowalski <jan@firma.pl>” / „jan@firma.pl” → nazwa i adres (małe litery). */
export function parseFromHeader(from: string): ParsedFrom {
  const raw = String(from ?? "").trim();
  const email = (raw.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? raw.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase();
  // Nazwa = tekst przed ostatnim „<” (adres). Bez wycinania znaczników regexem: nawiasy i cudzysłowy znikają pojedynczo.
  const cut = raw.lastIndexOf("<");
  const name = (cut >= 0 ? raw.slice(0, cut) : raw).replace(/[<>"]/g, " ").replace(/\s+/g, " ").trim();
  return { name: name && name.toLowerCase() !== email ? name : "", email };
}

/** Słowa i wzorce z prawdziwych zamówień (plan, sekcja 10): prośba o wysłanie, ilości, kody Mikran. */
const ORDER_WORDS_RE =
  /zam[oó]wien|za[oó]wien|zamawiam|zamawiamy|poprosz[eę]|poprosimy|prosz[eę] o (wys[łl]anie|realizacj)|prośba o realizacj|prosba o realizacj|prosz[eę] wys[łl]a[ćc]|\border\b|\bzam\/\d/i;
const ORDER_QTY_RE = /\b\d{1,4}\s*(szt|sztuk|op|opak|opakowa)/i;
const ORDER_CODE_RE = /\bkod\s*\d{3,6}\b/i;

/**
 * Wstępne „wygląda na zamówienie” — tylko do kolejności na liście, nie do decyzji.
 * Newsletter (List-Unsubscribe) nigdy nie jest zamówieniem.
 */
export function looksLikeOrderMail(input: { subject: string; snippet: string; bulk?: boolean }): boolean {
  if (input.bulk) return false;
  const text = `${input.subject}\n${input.snippet}`;
  return ORDER_WORDS_RE.test(text) || ORDER_QTY_RE.test(text) || ORDER_CODE_RE.test(text);
}

export type ZkInboxSenderKind = "external" | "own";

/** Nadawca z firmy (przekazał kolega) — klient jest wtedy w treści, nie w nagłówku. */
export function inboxSenderKind(email: string): ZkInboxSenderKind {
  return email && isOwnEmail(email) ? "own" : "external";
}

/**
 * Tekst do istniejącej analizy (`parseCustomerMail`): nagłówek „Od:” z Gmaila na górze, żeby nadawca był
 * pewny także wtedy, gdy treść go nie powtarza; przekazane wiadomości zostają w treści (klient = najgłębszy).
 */
export function mailTextForAnalysis(input: { from: string; subject: string; body: string }): string {
  return [`Od: ${input.from}`, `Temat: ${input.subject}`, "", input.body].join("\n");
}
