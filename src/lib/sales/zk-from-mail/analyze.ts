/**
 * Mail (treść + HTML + tekst PDF-ów z załączników) → linie do dopasowania. Wspólne dla ekranu (akcja serwera)
 * i testu wstecznego (scripts/zk-mail-backtest.ts) — wynik testu ma być wynikiem ekranu.
 */

import { parseCustomerMail, type ParsedMail } from "./parse";

/**
 * Wersja analizy zapisywana w trybie cienia — podnieś przy zmianie parsera albo dopasowania, żeby raport
 * pokazał wyniki przed i po na tych samych mailach.
 */
export const analyzeVersion = "2026-11-20.1";

/** Mail z Gmaila niesie cały wątek (przekazania, stopki, klauzule) — 40 tys. znaków mieści zmierzone przypadki. */
export const ZK_MAIL_MAX_CHARS = 40_000;
/**
 * Dłuższy mail to raczej cennik niż zamówienie — bez limitu 200 linii = setki zapytań do Subiekta.
 * Prawdziwe zamówienie z systemu zakupowego klienta miało 33 linie (plan, sekcja 10).
 */
export const ZK_MAIL_MAX_LINES = 80;
/** HTML maila tylko po to, żeby odczytać tabelę zamówienia; większy (obrazki w treści, długi wątek) pomijamy. */
export const ZK_MAIL_MAX_HTML_CHARS = 300_000;

/** Tekst z załącznika (PDF) do analizy razem z mailem; `label` trafia do wiersza jako źródło pozycji. */
export type ZkMailDocumentText = { label: string; text: string };

export function parseMailWithDocuments(raw: string, html: string | null | undefined, documents: ZkMailDocumentText[] = []): ParsedMail {
  const body = parseCustomerMail(raw, { html: html || undefined });
  const fromDocs = documents.map((d) => ({ ...parseCustomerMail(d.text, { document: true }), source: d.label }));
  return {
    ...body,
    // NIP klienta bywa tylko w PO (nagłówek zamawiającego).
    nip: body.nip ?? fromDocs.find((d) => d.nip)?.nip ?? null,
    lines: [...body.lines, ...fromDocs.flatMap((d) => d.lines.map((l) => ({ ...l, source: d.source })))],
  };
}
