import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { DataTable, TableScroll } from "@/components/ui/DataTable";
import { cn } from "@/lib/cn";
import { polishPlural } from "@/lib/email/polish-plural";
import { formatAutomatDay } from "@/lib/orders/zd-automat-daily";
import {
  share,
  SHADOW_MIN_ORDERS,
  SHADOW_THRESHOLDS,
  type ShadowMetrics,
  type ShadowReadiness,
  type ShadowReport,
} from "@/lib/sales/zk-from-mail/shadow-report";
import type { ShadowLastRun } from "@/lib/sales/zk-from-mail/shadow-report-db";
import { panelTypography } from "@/lib/ui/ontime-theme";

const pct = (a: number, b: number) => {
  const v = share(a, b);
  return v == null ? "—" : `${Math.round(v * 100)}%`;
};
const perPosition = (m: ShadowMetrics) => {
  const v = share(m.clicks, m.positions);
  return v == null ? "—" : v.toFixed(1).replace(".", ",");
};
const shortDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

function runTime(at: string, today: string): string {
  const d = new Date(at);
  const day = d.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
  const time = d.toLocaleTimeString("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" });
  return `${formatAutomatDay(day, today)} ${time}`;
}

type Tone = "danger" | "warning" | "success" | "neutral";

const SKIP_NO_ISSUER = "brak użytkownika Subiekta dla konta";
/** Powody pominięcia z cyklu cienia (shadow-cycle.ts) po ludzku. */
const SKIP_LABELS: Record<string, string> = {
  newsletter: "Newslettery i wysyłki masowe",
  "bez pozycji": "Bez pozycji do zamówienia (pytania, same zdjęcia, rozmowa)",
  "maila nie ma": "Usunięte ze skrzynki przed odczytem",
  [SKIP_NO_ISSUER]: "Handlowiec bez użytkownika w Subiekcie, więc nie widać jego ZK",
  "skrzynka poza pilotem": "Skrzynka usunięta z pilotażu",
};

function StatusPanel({ tone, headline, detail, action }: { tone: Tone; headline: string; detail: string; action?: React.ReactNode }) {
  const dot = { danger: "bg-red-600", warning: "bg-amber-500", success: "bg-emerald-600", neutral: "bg-slate-400" }[tone];
  return (
    <Card padding={false}>
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5" role="status">
        <div className="min-w-0">
          <p className="flex items-start gap-2.5 text-lg font-semibold leading-snug tracking-[-0.015em] text-balance text-slate-900">
            <span className={cn("mt-2 size-2.5 shrink-0 rounded-full", dot)} aria-hidden />
            {headline}
          </p>
          <p className="mt-1 max-w-3xl pl-5 text-sm leading-relaxed text-slate-600">{detail}</p>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </Card>
  );
}

function ReadinessBadge({ readiness }: { readiness: ShadowReadiness }) {
  const nowrap = "whitespace-nowrap";
  if (readiness.state === "gotowy") return <Badge variant="success" className={nowrap}>Gotowy</Badge>;
  if (readiness.state === "za_malo") return <Badge className={nowrap}>Mało danych {readiness.orders}/{SHADOW_MIN_ORDERS}</Badge>;
  if (readiness.failed.includes("„Pewne” błędne")) return <Badge variant="danger" className={nowrap}>„Pewne” błędne</Badge>;
  // Które miary są poniżej progu, widać w komórkach (kolor ostrzeżenia).
  return <Badge variant="warning" className={nowrap}>Poniżej progu</Badge>;
}

/** Nagłówek kolumny z progiem pod nazwą (zamiast akapitu o progach nad tabelą). */
function Th({ label, threshold }: { label: string; threshold?: string }) {
  return (
    <th>
      <span className="block">{label}</span>
      {threshold ? <span className="block text-[0.6875rem] font-normal text-slate-500">{threshold}</span> : null}
    </th>
  );
}

/** `marks` — miara poniżej progu wejścia w kolorze ostrzeżenia (tabela handlowców; w tygodniach bez oceny). */
function MetricCells({ m, marks = false, orders = true }: { m: ShadowMetrics; marks?: boolean; orders?: boolean }) {
  const wrong = m.sureWrong + m.clientSureWrong;
  const below = (value: number | null, ok: (v: number) => boolean) => (marks && value != null && !ok(value) ? "text-amber-800" : "");
  return (
    <>
      {orders ? <td>{m.orders || "—"}</td> : null}
      {/* Kolor na span: .data-table td (poza warstwą) wygrywa z klasą text-* na samej komórce. */}
      <td><span className={wrong ? "font-semibold text-red-700" : ""}>{m.orders ? wrong : "—"}</span></td>
      <td><span className={below(share(m.sureOk, m.positions), (v) => v >= SHADOW_THRESHOLDS.sureOk)}>{pct(m.sureOk, m.positions)}</span></td>
      <td><span className={below(share(m.first, m.positions), (v) => v >= SHADOW_THRESHOLDS.first)}>{pct(m.first, m.positions)}</span></td>
      <td><span className={below(share(m.clicks, m.positions), (v) => v <= SHADOW_THRESHOLDS.clicks)}>{perPosition(m)}</span></td>
      <td><span className={below(share(m.clientSureOk, m.clientKnown), (v) => v >= SHADOW_THRESHOLDS.clientSure)}>{pct(m.clientSureOk, m.clientKnown)}</span></td>
    </>
  );
}

export function ZkMailShadowReport({
  report,
  pilots,
  lastRun,
  learned,
  skipped = [],
  today,
}: {
  report: ShadowReport;
  pilots: Array<{ gmail: string; userId: string | null; userName: string | null }>;
  lastRun: ShadowLastRun | null;
  learned: { senders: number; sendersSure: number; aliases: number; aliasesSure: number };
  skipped?: Array<{ reason: string; count: number; users: string[] }>;
  today: string;
}) {
  const noIssuer = skipped.find((s) => s.reason === SKIP_NO_ISSUER);
  const t = report.total;
  const wrongRecent = t.sureWrong + t.clientSureWrong;
  const notConnected = pilots.filter((p) => !p.userId);
  const ready = report.users.filter((u) => u.readiness.state === "gotowy").length;
  const runLine = lastRun
    ? lastRun.error
      ? `Ostatni przebieg (${runTime(lastRun.at, today)}) przerwał błąd: ${lastRun.error}.`
      : lastRun.skipped
        ? `Ostatni przebieg (${runTime(lastRun.at, today)}) pominięty: ${lastRun.skipped}.`
        : `Ostatni przebieg ${runTime(lastRun.at, today)}: ${polishPlural(lastRun.analyzed ?? 0, "mail przeczytany", "maile przeczytane", "maili przeczytanych")}, ${polishPlural(lastRun.paired ?? 0, "zamówienie sparowane", "zamówienia sparowane", "zamówień sparowanych")} z ZK.`
    : "Cień rusza razem z synchronizacją terminów ZD (co 2 godziny, 8–18); przebiegu jeszcze nie było.";

  const status: { tone: Tone; headline: string; detail: string; action?: React.ReactNode } = !pilots.length
    ? {
        tone: "neutral",
        headline: "Tryb cienia jest wyłączony",
        detail: "Żadna skrzynka nie jest w pilotażu. Dopisz adresy Gmail handlowców do ZK_MAIL_SHADOW_GMAILS na serwerze; każdy z nich łączy Gmaila w Ustawieniach.",
      }
    : wrongRecent
      ? {
          tone: "danger",
          headline: `${polishPlural(wrongRecent, "„Pewne” błędne", "„Pewne” błędne", "„Pewnych” błędnych")} w ostatnich 4 tygodniach`,
          detail: "Obejrzyj je niżej. Jeśli pewność dała nauka, to skojarzenie już ją straciło.",
          action: (
            <a href="#pewne-bledne" className={buttonClass("outline", "md", "min-h-11 sm:min-h-0")}>
              Pokaż „Pewne” błędne
            </a>
          ),
        }
      : ready && ready === report.users.length
        ? { tone: "success", headline: `Próg spełniony u ${polishPlural(ready, "handlowca", "handlowców", "handlowców")}`, detail: `Można zaczynać pilot z ekranem. ${runLine}` }
        : noIssuer
          ? {
              tone: "warning",
              headline: "Nie da się znaleźć ZK części handlowców",
              detail: `${noIssuer.users.join(", ")}: adres konta w OnTime nie pasuje do żadnego użytkownika Subiekta (imię i nazwisko), więc cień nie widzi ich ZK. Popraw adres konta albo imię i nazwisko użytkownika w Subiekcie.`,
            }
          : lastRun?.error || lastRun?.errors?.length
          ? { tone: "warning", headline: "Cień zgłosił błędy w ostatnim przebiegu", detail: lastRun.error ?? lastRun.errors!.slice(0, 2).join("; ") }
          : {
              tone: "neutral",
              headline: `Cień zbiera dane: ${polishPlural(t.orders, "sparowane zamówienie", "sparowane zamówienia", "sparowanych zamówień")} w 4 tygodnie`,
              detail: runLine,
            };

  const userRows = [
    ...report.users,
    ...pilots
      .filter((p) => !p.userId || !report.users.some((u) => u.userId === p.userId))
      .map((p) => ({ userId: p.userId ?? p.gmail, userName: p.userName ?? p.gmail, metrics: null, readiness: null })),
  ];

  return (
    <>
      <StatusPanel {...status} />

      {notConnected.length ? (
        <Card padding={false}>
          <div className="flex flex-wrap items-center gap-2 p-4 sm:p-5" role="status">
            <Badge variant="warning">Gmail niepołączony</Badge>
            <span className="text-sm text-slate-700">
              {notConnected.map((p) => p.gmail).join(", ")} — handlowiec łączy Gmaila w Ustawieniach (zgoda na odczyt), inaczej cień tej skrzynki nie czyta.
            </span>
          </div>
        </Card>
      ) : null}

      <Card padding={false} className="overflow-hidden">
        <CardHeader inset title="Handlowcy w pilotażu" description="Ostatnie 4 tygodnie. Gotowy, gdy wszystkie progi są spełnione na co najmniej 40 zamówieniach." />
        {userRows.length ? (
          <TableScroll>
            <DataTable className="kpi-table min-w-[760px]">
              <thead>
                <tr>
                  <th className="min-w-[13rem]">Handlowiec</th>
                  <th>Stan</th>
                  <Th label="„Pewne” błędne" threshold="próg 0" />
                  <Th label="„Pewne” trafne" threshold={`próg ${SHADOW_THRESHOLDS.sureOk * 100}%`} />
                  <Th label="Właściwy pierwszy" threshold={`próg ${SHADOW_THRESHOLDS.first * 100}%`} />
                  <Th label="Kliknięcia" threshold={`na pozycję, próg ${String(SHADOW_THRESHOLDS.clicks).replace(".", ",")}`} />
                  <Th label="Klient pewny" threshold={`próg ${SHADOW_THRESHOLDS.clientSure * 100}%`} />
                </tr>
              </thead>
              <tbody>
                {userRows.map((u) => (
                  <tr key={u.userId}>
                    <td>
                      <span className={panelTypography.rowTitle}>{u.userName}</span>
                      {u.metrics ? (
                        <span className={cn(panelTypography.rowMeta, "mt-0.5 block")}>
                          {polishPlural(u.metrics.orders, "zamówienie", "zamówienia", "zamówień")}
                          {u.metrics.waiting ? ` · czeka na ZK ${u.metrics.waiting}` : ""}
                          {u.metrics.noZk ? ` · bez ZK ${u.metrics.noZk}` : ""}
                        </span>
                      ) : null}
                    </td>
                    <td>{u.readiness ? <ReadinessBadge readiness={u.readiness} /> : <Badge className="whitespace-nowrap">Mało danych 0/{SHADOW_MIN_ORDERS}</Badge>}</td>
                    {u.metrics ? (
                      <MetricCells m={u.metrics} marks orders={false} />
                    ) : (
                      <td colSpan={5}>
                        <span className="text-slate-500">Jeszcze bez zamówień</span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </TableScroll>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-600 sm:px-6">Pierwsze wyniki pojawią się po przebiegu cienia na skrzynce pilotażowej.</p>
        )}
      </Card>

      <Card padding={false} className="overflow-hidden">
        <div id="pewne-bledne" className="scroll-mt-24">
          <CardHeader
            inset
            title="„Pewne” błędne do obejrzenia"
            description={report.sureWrong.length ? "Pozycje oznaczone jako „Pewne”, których nie było w ZK handlowca, i klienci wybrani na pewno na złą kartę." : undefined}
          />
        </div>
        {report.sureWrong.length ? (
          <ul className="divide-y divide-slate-100">
            {report.sureWrong.map((s, i) => (
              <li key={`${s.orderDate}-${i}`} className="px-5 py-4 sm:px-6">
                <p className={panelTypography.rowTitle}>{s.subject || "(bez tematu)"}</p>
                <p className={cn(panelTypography.rowMeta, "mt-0.5")}>
                  {s.userName} · {formatAutomatDay(s.orderDate, today)}
                  {s.zkNumber ? <> · <span className="whitespace-nowrap font-mono">{s.zkNumber}</span></> : null}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {s.client ? (
                    <li className="flex flex-wrap items-baseline gap-2 text-sm text-slate-700">
                      <Badge variant="danger">Klient</Badge>
                      ZK wystawiono na inną kartę niż wybrana na pewno
                    </li>
                  ) : null}
                  {s.positions.map((p, j) => (
                    <li key={j} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-slate-700">
                      <Badge variant="danger">Pozycja</Badge>
                      <span className="text-slate-900">„{p.text}”</span>
                      <span className="text-slate-600">
                        OnTime: <span className="font-mono text-[0.8125rem]">{p.got}</span>, a w ZK tego towaru nie było
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-600 sm:px-6">Nie było żadnego. Każde nowe pojawi się tu i w PostHogu (zdarzenie zk_mail_shadow_sure_wrong).</p>
        )}
      </Card>

      <Card padding={false} className="overflow-hidden">
        <CardHeader inset title="Tydzień po tygodniu" description="Wszyscy handlowcy w pilotażu, według daty zamówienia." />
        <TableScroll>
          <DataTable className="kpi-table min-w-[760px]">
            <thead>
              <tr>
                <th>Tydzień</th>
                <Th label="Zamówienia" />
                <Th label="„Pewne” błędne" />
                <Th label="„Pewne” trafne" />
                <Th label="Właściwy pierwszy" />
                <Th label="Kliknięcia" threshold="na pozycję" />
                <Th label="Klient pewny" />
                <Th label="Czeka na ZK" />
              </tr>
            </thead>
            <tbody>
              {report.weeks.map((w) => (
                <tr key={w.week}>
                  <td className="whitespace-nowrap">od pn {shortDate(w.week)}</td>
                  <MetricCells m={w.metrics} />
                  <td>{w.metrics.waiting || "—"}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </TableScroll>
      </Card>

      <Card padding={false} className="overflow-hidden">
        <CardHeader inset title="Gdzie handlowiec poprawia najczęściej" description="Pozycje z ostatnich 4 tygodni, przy których OnTime nie dał właściwego towaru na pierwszym miejscu." />
        {report.causes.length ? (
          <ul className="divide-y divide-slate-100">
            {report.causes.map((c) => (
              <li key={c.reason} className="flex items-start justify-between gap-4 px-5 py-3 sm:px-6">
                <span className="min-w-0">
                  <span className={cn(panelTypography.rowTitle, "block")}>{c.reason.charAt(0).toLocaleUpperCase("pl") + c.reason.slice(1)}</span>
                  {c.example ? <span className={cn(panelTypography.rowMeta, "mt-0.5 block")}>np. „{c.example}”</span> : null}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-slate-700">{polishPlural(c.count, "pozycja", "pozycje", "pozycji")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-600 sm:px-6">Brak pozycji do poprawienia w ostatnich 4 tygodniach.</p>
        )}
      </Card>

      {skipped.length ? (
        <Card padding={false} className="overflow-hidden">
          <CardHeader inset density="compact" title="Pominięte maile" description="Ostatnie 4 tygodnie. Te maile cień przeczytał i odłożył, bez porównania z ZK." />
          <ul className="divide-y divide-slate-100">
            {skipped.map((s) => (
              <li key={s.reason} className="flex items-start justify-between gap-4 px-5 py-3 sm:px-6">
                <span className="min-w-0">
                  <span className="block text-sm text-slate-700">{SKIP_LABELS[s.reason] ?? s.reason}</span>
                  {s.reason === SKIP_NO_ISSUER ? <span className={cn(panelTypography.rowMeta, "mt-0.5 block")}>{s.users.join(", ")}</span> : null}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-slate-700">{polishPlural(s.count, "mail", "maile", "maili")}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card padding={false} className="overflow-hidden">
        <CardHeader inset density="compact" title="Nauka" description="„Pewne” z nauki dopiero po 2 potwierdzeniach w ZK i bez żadnej sprzeczności." />
        <dl className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-4 sm:px-6">
            <dt className={panelTypography.rowMeta}>Adres maila → karta klienta</dt>
            <dd className="mt-1 text-sm text-slate-900 tabular-nums">
              {polishPlural(learned.senders, "adres", "adresy", "adresów")}, pewne: {learned.sendersSure}
            </dd>
          </div>
          <div className="px-5 py-4 sm:px-6">
            <dt className={panelTypography.rowMeta}>Tekst klienta → towar</dt>
            <dd className="mt-1 text-sm text-slate-900 tabular-nums">
              {polishPlural(learned.aliases, "skojarzenie", "skojarzenia", "skojarzeń")}, pewne: {learned.aliasesSure}
            </dd>
          </div>
        </dl>
      </Card>
    </>
  );
}
