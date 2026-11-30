/**
 * Tryb cienia — zapis w bazie (migracja 217). Bez treści maili: pozycje z analizy, adres nadawcy, temat.
 * Nauka: potwierdzenie podbija licznik pary, każda inna para z tym samym kluczem dostaje sprzeczność.
 */

import { query } from "@/lib/db/pool";
import type { ZkClientOption, ZkProductOption } from "./match";
import type { LearnedClient, LearnedProduct, ShadowLine, ShadowPair } from "./shadow";

/** Ile dni trzymamy wiersze cienia. */
export const ZK_SHADOW_RETENTION_DAYS = 90;

export type ShadowStatus = "czeka" | "sparowany" | "bez_zk" | "pominiety";

export type ShadowRow = {
  id: string;
  user_id: string;
  gmail_message_id: string;
  order_date: string;
  sender_email: string | null;
  order_refs: string[];
  client_kh_id: number | null;
  client_level: string;
  client_candidates: number[];
  lines: ShadowLine[];
  code_version?: string;
};

/** Skrzynki pilotażowe: połączenie z odczytem i Gmail z listy (ZK_MAIL_SHADOW_GMAILS). */
export async function shadowMailboxes(gmails: string[]): Promise<Array<{ userId: string; gmail: string; loginEmail: string }>> {
  if (!gmails.length) return [];
  const { rows } = await query<{ user_id: string; google_email: string; email: string }>(
    `SELECT c.user_id, c.google_email, u.email
       FROM public.google_mail_connections c JOIN public.app_users u ON u.id = c.user_id
      WHERE lower(c.google_email) = ANY($1::text[]) AND c.scope LIKE '%gmail.readonly%'`,
    [gmails.map((g) => g.toLowerCase())]
  );
  return rows.map((r) => ({ userId: r.user_id, gmail: r.google_email, loginEmail: r.email }));
}

export async function shadowSeenIds(userId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { rows } = await query<{ gmail_message_id: string }>(
    `SELECT gmail_message_id FROM public.zk_mail_shadow WHERE user_id = $1 AND gmail_message_id = ANY($2::text[])`,
    [userId, ids]
  );
  return new Set(rows.map((r) => r.gmail_message_id));
}

export async function insertShadow(row: {
  userId: string;
  gmailMessageId: string;
  receivedAt: string;
  orderDate: string;
  senderEmail: string | null;
  subject: string;
  orderRefs: string[];
  codeVersion: string;
  clientKhId: number | null;
  clientLevel: string;
  clientCandidates: number[];
  lines: ShadowLine[];
  status?: ShadowStatus;
  skipReason?: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO public.zk_mail_shadow
       (user_id, gmail_message_id, received_at, order_date, sender_email, subject, order_refs, code_version,
        client_kh_id, client_level, client_candidates, lines, status, skip_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14)
     ON CONFLICT (user_id, gmail_message_id) DO NOTHING`,
    [
      row.userId, row.gmailMessageId, row.receivedAt, row.orderDate, row.senderEmail, row.subject.slice(0, 300), row.orderRefs,
      row.codeVersion, row.clientKhId, row.clientLevel, row.clientCandidates, JSON.stringify(row.lines), row.status ?? "czeka",
      row.skipReason ?? null,
    ]
  );
}

/** Wiersze czekające na ZK — najpierw nigdy nie sprawdzane, potem najdawniej sprawdzane (kolejka się nie zapycha). */
export async function pendingShadows(limit: number): Promise<ShadowRow[]> {
  const { rows } = await query<Omit<ShadowRow, "order_date"> & { order_date: Date | string }>(
    `SELECT id, user_id, gmail_message_id, order_date, sender_email, order_refs, client_kh_id, client_level, client_candidates, lines, code_version
       FROM public.zk_mail_shadow WHERE status = 'czeka' ORDER BY checked_at NULLS FIRST, order_date LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({ ...r, order_date: r.order_date instanceof Date ? r.order_date.toISOString().slice(0, 10) : String(r.order_date).slice(0, 10) }));
}

/** ZK jeszcze nie ma — wiersz wraca na koniec kolejki. */
export async function touchShadow(id: string): Promise<void> {
  await query(`UPDATE public.zk_mail_shadow SET checked_at = now() WHERE id = $1`, [id]);
}

export async function closeShadow(
  id: string,
  outcome: { status: Exclude<ShadowStatus, "czeka">; zkDokId?: number | null; zkNumber?: string | null; truthKhId?: number | null; result?: unknown; skipReason?: string | null }
): Promise<void> {
  await query(
    `UPDATE public.zk_mail_shadow
        SET status = $2, zk_dok_id = $3, zk_number = $4, truth_kh_id = $5, result = $6::jsonb, skip_reason = $7, paired_at = now(), checked_at = now()
      WHERE id = $1`,
    [id, outcome.status, outcome.zkDokId ?? null, outcome.zkNumber ?? null, outcome.truthKhId ?? null, outcome.result == null ? null : JSON.stringify(outcome.result), outcome.skipReason ?? null]
  );
}

/** Adres → karta: potwierdza tę kartę, pozostałe karty z tego adresu dostają sprzeczność. */
export async function learnClientLink(senderKey: string, card: ZkClientOption): Promise<void> {
  await query(
    `INSERT INTO public.zk_mail_client_links (sender_key, kh_id, kh_name, kh_nip, kh_city, confirmations, last_seen)
     VALUES ($1,$2,$3,$4,$5,1,now())
     ON CONFLICT (sender_key, kh_id) DO UPDATE
       SET confirmations = zk_mail_client_links.confirmations + 1, kh_name = EXCLUDED.kh_name, kh_nip = EXCLUDED.kh_nip,
           kh_city = EXCLUDED.kh_city, last_seen = now()`,
    [senderKey, card.khId, card.nazwa, card.nip, card.miejscowosc]
  );
  await query(
    `UPDATE public.zk_mail_client_links SET contradictions = contradictions + 1, last_seen = now() WHERE sender_key = $1 AND kh_id <> $2`,
    [senderKey, card.khId]
  );
}

/** Tekst klienta → towar (osobno dla klienta): potwierdza parę, inne towary pod tym kluczem dostają sprzeczność. */
export async function learnLineAliases(khId: number, pairs: ShadowPair[]): Promise<void> {
  for (const p of pairs) {
    await query(
      `INSERT INTO public.zk_mail_line_aliases (kh_id, alias_key, tw_id, tw_symbol, tw_name, confirmations, last_seen)
       VALUES ($1,$2,$3,$4,$5,1,now())
       ON CONFLICT (kh_id, alias_key, tw_id) DO UPDATE
         SET confirmations = zk_mail_line_aliases.confirmations + 1, tw_symbol = EXCLUDED.tw_symbol, tw_name = EXCLUDED.tw_name, last_seen = now()`,
      [khId, p.key, p.tw.id, p.tw.symbol, p.tw.nazwa]
    );
    await query(
      `UPDATE public.zk_mail_line_aliases SET contradictions = contradictions + 1, last_seen = now()
        WHERE kh_id = $1 AND alias_key = $2 AND tw_id <> $3`,
      [khId, p.key, p.tw.id]
    );
  }
}

/** Karty nauczone dla adresu — najwięcej potwierdzeń najpierw. */
export async function learnedClientsFor(senderKey: string): Promise<LearnedClient[]> {
  const { rows } = await query<{ kh_id: number; kh_name: string; kh_nip: string; kh_city: string; confirmations: number; contradictions: number }>(
    `SELECT kh_id, kh_name, kh_nip, kh_city, confirmations, contradictions FROM public.zk_mail_client_links
      WHERE sender_key = $1 ORDER BY confirmations DESC, contradictions`,
    [senderKey]
  );
  return rows.map((r) => ({
    confirmations: r.confirmations,
    contradictions: r.contradictions,
    option: { khId: r.kh_id, nazwa: r.kh_name, nip: r.kh_nip, miejscowosc: r.kh_city, email: senderKey },
  }));
}

/** Towar nauczony dla klucza linii u klienta — najlepiej potwierdzony najpierw; null = brak. */
export async function learnedAliasFor(khId: number, key: string): Promise<LearnedProduct | null> {
  const { rows } = await query<{ tw_id: number; tw_symbol: string; tw_name: string; confirmations: number; contradictions: number }>(
    `SELECT tw_id, tw_symbol, tw_name, confirmations, contradictions FROM public.zk_mail_line_aliases
      WHERE kh_id = $1 AND alias_key = $2 ORDER BY confirmations DESC, contradictions LIMIT 2`,
    [khId, key]
  );
  const [best, second] = rows;
  if (!best) return null;
  const option: ZkProductOption = { towarId: best.tw_id, symbol: best.tw_symbol, nazwa: best.tw_name };
  // Dwa towary pod tym samym kluczem = klient tym tekstem zamawia różne rzeczy; najlepszy i tak dostaje sprzeczność.
  return { confirmations: best.confirmations, contradictions: best.contradictions + (second ? second.confirmations : 0), option };
}

/** To ZK już raz uczyło: inny mail sparowany z nim z nauką (result.learned ustawione tylko przy nauce). */
export async function zkLearned(zkDokId: number): Promise<boolean> {
  const { rows } = await query(
    `SELECT 1 FROM public.zk_mail_shadow WHERE zk_dok_id = $1 AND status = 'sparowany' AND result ? 'learned' AND result->>'learned' IS NOT NULL LIMIT 1`,
    [zkDokId]
  );
  return rows.length > 0;
}

export async function contradictAlias(khId: number, key: string, towarId: number): Promise<void> {
  await query(
    `UPDATE public.zk_mail_line_aliases SET contradictions = contradictions + 1, last_seen = now() WHERE kh_id = $1 AND alias_key = $2 AND tw_id = $3`,
    [khId, key, towarId]
  );
}

export async function contradictClient(senderKey: string, khId: number): Promise<void> {
  await query(
    `UPDATE public.zk_mail_client_links SET contradictions = contradictions + 1, last_seen = now() WHERE sender_key = $1 AND kh_id = $2`,
    [senderKey, khId]
  );
}

export async function purgeOldShadows(): Promise<number> {
  const res = await query(`DELETE FROM public.zk_mail_shadow WHERE analyzed_at < now() - ($1 || ' days')::interval`, [String(ZK_SHADOW_RETENTION_DAYS)]);
  return res.rowCount ?? 0;
}
