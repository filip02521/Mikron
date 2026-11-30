/**
 * Raport trybu cienia (ekran /admin/zk-z-maila) — czysta logika: z wierszy `zk_mail_shadow` liczby per handlowiec
 * i tydzień, próg wejścia na produkcję (plan, sekcja 13), lista „Pewne” błędnych i najczęstsze przyczyny.
 * Miary liczone jak w teście wstecznym (backtest.ts), żeby wyniki cienia i korpusu były porównywalne.
 */

import type { ClientOutcome, PositionOutcome } from "./backtest";

export type ShadowReportPosition = { outcome: PositionOutcome; qtyOk: boolean | null; clicks?: number; text?: string; got?: string; reason?: string };
export type ShadowReportRow = {
  userId: string;
  userName: string;
  orderDate: string;
  status: "czeka" | "sparowany" | "bez_zk" | "pominiety";
  subject: string;
  zkNumber: string | null;
  result: { client?: ClientOutcome; positions?: ShadowReportPosition[] } | null;
};

/** Próg wejścia na produkcję (plan, sekcja 13 → „Próg wejścia”), liczony z ostatnich 4 tygodni. */
export const SHADOW_THRESHOLDS = { sureOk: 0.6, first: 0.9, clicks: 0.5, clientSure: 0.8 } as const;
/** Mniej sparowanych zamówień niż tyle w 4 tygodnie — za mało, żeby ocenić. */
export const SHADOW_MIN_ORDERS = 40;
export const SHADOW_REPORT_DAYS = 28;

export type ShadowMetrics = {
  orders: number;
  waiting: number;
  noZk: number;
  positions: number;
  sureOk: number;
  sureWrong: number;
  first: number;
  clicks: number;
  clientKnown: number;
  clientSureOk: number;
  clientSureWrong: number;
};

const empty = (): ShadowMetrics => ({ orders: 0, waiting: 0, noZk: 0, positions: 0, sureOk: 0, sureWrong: 0, first: 0, clicks: 0, clientKnown: 0, clientSureOk: 0, clientSureWrong: 0 });

function add(m: ShadowMetrics, row: ShadowReportRow): void {
  if (row.status === "czeka") m.waiting++;
  if (row.status === "bez_zk") m.noZk++;
  if (row.status !== "sparowany" || !row.result) return;
  m.orders++;
  for (const p of row.result.positions ?? []) {
    m.positions++;
    if (p.outcome === "pewne_ok") m.sureOk++;
    if (p.outcome === "pewne_zle") m.sureWrong++;
    if (p.outcome === "pewne_ok" || p.outcome === "pierwszy_ok") m.first++;
    m.clicks += p.clicks ?? 0;
  }
  const c = row.result.client;
  if (c && c !== "nieznany") {
    m.clientKnown++;
    if (c === "pewny_ok") m.clientSureOk++;
    if (c === "pewny_zly") m.clientSureWrong++;
  }
}

export const share = (a: number, b: number): number | null => (b ? a / b : null);

export type ShadowReadiness =
  | { state: "gotowy" }
  | { state: "za_malo"; orders: number }
  | { state: "nie"; failed: string[] };

/** „Gotowy” tylko gdy wszystkie progi spełnione na co najmniej SHADOW_MIN_ORDERS zamówieniach. */
export function shadowReadiness(m: ShadowMetrics): ShadowReadiness {
  if (m.sureWrong + m.clientSureWrong > 0) return { state: "nie", failed: ["„Pewne” błędne"] };
  if (m.orders < SHADOW_MIN_ORDERS) return { state: "za_malo", orders: m.orders };
  const failed: string[] = [];
  if ((share(m.sureOk, m.positions) ?? 0) < SHADOW_THRESHOLDS.sureOk) failed.push("„Pewne” trafne");
  if ((share(m.first, m.positions) ?? 0) < SHADOW_THRESHOLDS.first) failed.push("właściwy pierwszy");
  if ((share(m.clicks, m.positions) ?? Infinity) > SHADOW_THRESHOLDS.clicks) failed.push("kliknięcia");
  if ((share(m.clientSureOk, m.clientKnown) ?? 0) < SHADOW_THRESHOLDS.clientSure) failed.push("klient");
  return failed.length ? { state: "nie", failed } : { state: "gotowy" };
}

const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);
/** Poniedziałek tygodnia daty (RRRR-MM-DD). */
export function weekStart(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

export type ShadowSureWrong = {
  orderDate: string;
  userName: string;
  subject: string;
  zkNumber: string | null;
  client: boolean;
  positions: Array<{ text: string; got: string }>;
};

export type ShadowCause = { reason: string; count: number; example: string };

export type ShadowReport = {
  total: ShadowMetrics;
  users: Array<{ userId: string; userName: string; metrics: ShadowMetrics; readiness: ShadowReadiness }>;
  weeks: Array<{ week: string; metrics: ShadowMetrics }>;
  sureWrong: ShadowSureWrong[];
  causes: ShadowCause[];
};

/** Przyczyna z uzasadnienia pozycji — do pierwszego wtrącenia, bez liczb (grupuje „3 kandydatów” z „5 kandydatów”). */
export function causeKey(reason: string): string {
  return reason.split(/ — | - |;|\(|:/)[0]!.replace(/\d+/g, "N").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 80) || "bez uzasadnienia";
}

export function buildShadowReport(rows: ShadowReportRow[], today: string, weeksBack = 8): ShadowReport {
  const recentFrom = addDays(today, -SHADOW_REPORT_DAYS);
  const recent = rows.filter((r) => r.orderDate >= recentFrom);
  const total = empty();
  const byUser = new Map<string, { userName: string; metrics: ShadowMetrics }>();
  for (const r of recent) {
    add(total, r);
    const u = byUser.get(r.userId) ?? { userName: r.userName, metrics: empty() };
    add(u.metrics, r);
    byUser.set(r.userId, u);
  }
  const firstWeek = weekStart(addDays(today, -7 * (weeksBack - 1)));
  const byWeek = new Map<string, ShadowMetrics>();
  for (let w = firstWeek; w <= today; w = addDays(w, 7)) byWeek.set(w, empty());
  for (const r of rows) {
    const m = byWeek.get(weekStart(r.orderDate));
    if (m) add(m, r);
  }
  const sureWrong = rows
    .filter((r) => r.status === "sparowany" && r.result && (r.result.client === "pewny_zly" || (r.result.positions ?? []).some((p) => p.outcome === "pewne_zle")))
    .sort((a, b) => b.orderDate.localeCompare(a.orderDate))
    .map((r) => ({
      orderDate: r.orderDate,
      userName: r.userName,
      subject: r.subject,
      zkNumber: r.zkNumber,
      client: r.result!.client === "pewny_zly",
      positions: (r.result!.positions ?? []).filter((p) => p.outcome === "pewne_zle").map((p) => ({ text: p.text ?? "", got: p.got ?? "" })),
    }));
  const causes = new Map<string, ShadowCause>();
  for (const r of recent) {
    for (const p of r.status === "sparowany" ? (r.result?.positions ?? []) : []) {
      if (p.outcome === "pewne_ok" || p.outcome === "pierwszy_ok") continue;
      const key = causeKey(p.reason ?? "");
      const c = causes.get(key) ?? { reason: key, count: 0, example: p.text ?? "" };
      c.count++;
      causes.set(key, c);
    }
  }
  return {
    total,
    users: [...byUser.entries()]
      .map(([userId, u]) => ({ userId, ...u, readiness: shadowReadiness(u.metrics) }))
      .sort((a, b) => a.userName.localeCompare(b.userName, "pl")),
    weeks: [...byWeek.entries()].map(([week, metrics]) => ({ week, metrics })).reverse(),
    sureWrong,
    causes: [...causes.values()].sort((a, b) => b.count - a.count).slice(0, 6),
  };
}
