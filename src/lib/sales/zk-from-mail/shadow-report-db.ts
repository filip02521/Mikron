/** Dane ekranu raportu cienia (/admin/zk-z-maila): wiersze cienia, nauka, skrzynki pilotażowe, ostatni przebieg. */

import { isUndefinedTableError, query } from "@/lib/db/pool";
import { readCronRun } from "@/lib/services/cron-run-log";
import { displayNameFromEmail } from "@/lib/users/display-name";
import { shadowGmails, SHADOW_SURE_CONFIRMATIONS } from "./shadow";
import { shadowMailboxes } from "./shadow-store";
import type { ShadowReportRow } from "./shadow-report";

export type ShadowLastRun = {
  at: string;
  analyzed?: number;
  paired?: number;
  sureWrong?: number;
  skipped?: string;
  error?: string;
  errors?: string[];
};

export type ShadowReportData =
  | { state: "brak_tabel" }
  | {
      state: "ok";
      pilots: Array<{ gmail: string; userId: string | null; userName: string | null }>;
      lastRun: ShadowLastRun | null;
      rows: ShadowReportRow[];
      learned: { senders: number; sendersSure: number; aliases: number; aliasesSure: number };
      /** Pominięte maile z 4 tygodni wg powodu; `users` — kto (dla „brak użytkownika Subiekta”). */
      skipped: Array<{ reason: string; count: number; users: string[] }>;
    };

export async function fetchShadowReportData(): Promise<ShadowReportData> {
  try {
    const gmails = shadowGmails();
    const boxes = await shadowMailboxes(gmails);
    const { rows } = await query<{
      user_id: string;
      email: string;
      order_date: Date | string;
      status: ShadowReportRow["status"];
      subject: string;
      zk_number: string | null;
      result: ShadowReportRow["result"];
    }>(
      `SELECT s.user_id, u.email, s.order_date, s.status, s.subject, s.zk_number, s.result
         FROM public.zk_mail_shadow s JOIN public.app_users u ON u.id = s.user_id
        WHERE s.status IN ('czeka', 'sparowany', 'bez_zk')
        ORDER BY s.order_date DESC
        LIMIT 5000`
    );
    const sure = SHADOW_SURE_CONFIRMATIONS;
    const { rows: [learned] } = await query<{ senders: number; senders_sure: number; aliases: number; aliases_sure: number }>(
      `SELECT (SELECT count(*)::int FROM public.zk_mail_client_links) AS senders,
              (SELECT count(*)::int FROM public.zk_mail_client_links WHERE confirmations >= $1 AND contradictions = 0) AS senders_sure,
              (SELECT count(*)::int FROM public.zk_mail_line_aliases) AS aliases,
              (SELECT count(*)::int FROM public.zk_mail_line_aliases WHERE confirmations >= $1 AND contradictions = 0) AS aliases_sure`,
      [sure]
    );
    const { rows: skippedRows } = await query<{ skip_reason: string | null; email: string; n: number }>(
      `SELECT s.skip_reason, u.email, count(*)::int AS n
         FROM public.zk_mail_shadow s JOIN public.app_users u ON u.id = s.user_id
        WHERE s.status = 'pominiety' AND s.analyzed_at > now() - interval '28 days'
        GROUP BY 1, 2`
    );
    const skipped = new Map<string, { reason: string; count: number; users: string[] }>();
    for (const r of skippedRows) {
      const reason = r.skip_reason ?? "bez powodu";
      const s = skipped.get(reason) ?? { reason, count: 0, users: [] };
      s.count += r.n;
      s.users.push(displayNameFromEmail(r.email) ?? r.email);
      skipped.set(reason, s);
    }
    const run = await readCronRun("zd_eta_sync").catch(() => null);
    const shadow = (run?.detail as { zkMailShadow?: Omit<ShadowLastRun, "at"> } | undefined)?.zkMailShadow;
    return {
      state: "ok",
      pilots: gmails.map((g) => {
        const box = boxes.find((b) => b.gmail.toLowerCase() === g);
        return { gmail: g, userId: box?.userId ?? null, userName: box ? (displayNameFromEmail(box.loginEmail) ?? box.loginEmail) : null };
      }),
      lastRun: run && shadow ? { at: run.at, ...shadow } : null,
      rows: rows.map((r) => ({
        userId: r.user_id,
        userName: displayNameFromEmail(r.email) ?? r.email,
        orderDate: r.order_date instanceof Date ? r.order_date.toISOString().slice(0, 10) : String(r.order_date).slice(0, 10),
        status: r.status,
        subject: r.subject,
        zkNumber: r.zk_number,
        result: r.result,
      })),
      skipped: [...skipped.values()].sort((a, b) => b.count - a.count),
      learned: {
        senders: learned?.senders ?? 0,
        sendersSure: learned?.senders_sure ?? 0,
        aliases: learned?.aliases ?? 0,
        aliasesSure: learned?.aliases_sure ?? 0,
      },
    };
  } catch (e) {
    if (isUndefinedTableError(e)) return { state: "brak_tabel" };
    throw e;
  }
}
