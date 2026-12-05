import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconChevronRight, IconClipboardPen } from "@/components/icons/StrokeIcons";
import {
  SURVEYS_PROCUREMENT_PATH,
  SURVEYS_SALES_PATH,
  surveyDayText,
  surveyDeadlineText,
  surveyFromText,
  surveyQuestionsText,
  surveyResponsesText,
} from "@/components/surveys/survey-ui";
import type { SalesSurveyListItem, SurveyListItem } from "@/lib/data/sales-surveys";
import { panelTypography, sectionTitleClass } from "@/lib/ui/ontime-theme";
import { cn } from "@/lib/cn";

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="space-y-2.5">
      <h2 className={cn(sectionTitleClass, "flex items-baseline gap-2")}>
        {title}
        <span className="font-sans text-[0.8125rem] font-normal tabular-nums text-slate-500">{count}</span>
      </h2>
      <Card padding={false} className="overflow-hidden">
        <ul className="divide-y divide-slate-100">{children}</ul>
      </Card>
    </section>
  );
}

function Row({
  href,
  title,
  meta,
  status,
}: {
  href: string;
  title: string;
  meta: string;
  status: React.ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        className="group flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 transition-colors duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus sm:px-6"
      >
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className={cn(panelTypography.rowTitle, "break-words")}>{title}</p>
          <p className={cn(panelTypography.rowMeta, "mt-0.5")}>{meta}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {status}
          <IconChevronRight size={18} className="text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </div>
      </Link>
    </li>
  );
}

function Progress({ answered, total }: { answered: number; total: number }) {
  const share = total > 0 ? Math.min(1, answered / total) : 0;
  return (
    <span className="flex items-center gap-2.5">
      <span className="text-[0.9375rem] tabular-nums text-slate-700">
        odpowiedziało <span className="text-slate-900">{answered} z {total}</span>
      </span>
      <span className="h-2 w-16 overflow-hidden rounded-full bg-slate-100 sm:w-24" aria-hidden>
        <span className="block h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
      </span>
    </span>
  );
}

/** Udział handlowców; odpowiedzi z linku obok (nie mają „z ilu”), ankieta tylko przez link — sama liczba. */
function ItemProgress({ s }: { s: SurveyListItem }) {
  if (s.access === "link") {
    return <span className="text-[0.9375rem] tabular-nums text-slate-700">{surveyResponsesText(s.responseCount)}</span>;
  }
  const app = s.responseCount - s.linkResponseCount;
  return (
    <span className="flex items-center gap-2.5">
      <Progress answered={app} total={Math.max(s.respondentCount, app)} />
      {s.linkResponseCount > 0 ? <span className="text-[0.8125rem] tabular-nums text-slate-600">+{s.linkResponseCount} z linku</span> : null}
    </span>
  );
}

function accessMeta(s: SurveyListItem): string | null {
  return s.access === "link" ? "tylko przez link" : s.access === "app_link" ? "też przez link" : null;
}

function metaParts(...parts: (string | null | false | undefined)[]): string {
  return parts.filter(Boolean).join(" · ");
}

/** Kto pyta i do kogo — przy ankietach kierowników na liście zakupów. */
function managerMeta(s: SurveyListItem): string | null {
  if (!s.authorName) return null;
  return metaParts(surveyFromText(s.authorName), s.access === "link" ? null : s.audience === "team" ? "do zespołu" : "do całego działu");
}

/** Zakupy: trwające (z udziałem), szkice, zakończone — także ankiety kierowników. */
export function ProcurementSurveyList({ items }: { items: SurveyListItem[] }) {
  const open = items.filter((s) => s.status === "open");
  const drafts = items.filter((s) => s.status === "draft");
  const closed = items.filter((s) => s.status === "closed");
  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<IconClipboardPen size={28} strokeWidth={1.75} />}
          title="Nie ma jeszcze ankiet"
          description="Zapytaj handlowców o to, co słyszą od klientów: czego szukają, co kupują u konkurencji, czego brakuje. Wyniki zobaczysz w jednym miejscu."
        />
      </Card>
    );
  }
  return (
    <div className="space-y-6">
      <Group title="Trwają" count={open.length}>
        {open.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_PROCUREMENT_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(managerMeta(s), surveyDeadlineText(s.closesAt) ?? "bez terminu", accessMeta(s), surveyQuestionsText(s.questionCount), s.anonymous && "anonimowa")}
            status={<ItemProgress s={s} />}
          />
        ))}
      </Group>
      <Group title="Szkice" count={drafts.length}>
        {drafts.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_PROCUREMENT_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(managerMeta(s), surveyQuestionsText(s.questionCount), `zmieniony ${surveyDayText(s.updatedAt)}`)}
            status={<span className="text-sm font-medium text-indigo-700">Dokończ</span>}
          />
        ))}
      </Group>
      <Group title="Zakończone" count={closed.length}>
        {closed.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_PROCUREMENT_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(managerMeta(s), `zakończona ${surveyDayText(s.closedAt)}`, accessMeta(s), surveyQuestionsText(s.questionCount))}
            status={<ItemProgress s={s} />}
          />
        ))}
      </Group>
    </div>
  );
}

/**
 * Kierownik: jego własne ankiety w jednej grupie (szkice do dokończenia, trwające z udziałem, zakończone).
 * Pusta lista = nic, bo „Nowa ankieta” stoi w nagłówku.
 */
export function ManagerSurveyList({ items }: { items: SurveyListItem[] }) {
  const order = { draft: 0, open: 1, closed: 2 } as const;
  const sorted = [...items].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <Group title="Twoje ankiety" count={sorted.length}>
      {sorted.map((s) => (
        <Row
          key={s.id}
          href={`${SURVEYS_SALES_PATH}/${s.id}`}
          title={s.title}
          meta={
            s.status === "draft"
              ? metaParts("szkic", surveyQuestionsText(s.questionCount), `zmieniony ${surveyDayText(s.updatedAt)}`)
              : metaParts(
                  s.status === "open" ? (surveyDeadlineText(s.closesAt) ?? "bez terminu") : `zakończona ${surveyDayText(s.closedAt)}`,
                  s.access === "link" ? "tylko przez link" : s.audience === "team" ? "do zespołu" : "do całego działu",
                  s.access === "app_link" && "też przez link",
                  s.anonymous && "anonimowa"
                )
          }
          status={
            s.status === "draft" ? (
              <span className="text-sm font-medium text-indigo-700">Dokończ</span>
            ) : (
              <ItemProgress s={s} />
            )
          }
        />
      ))}
    </Group>
  );
}

/** Handlowiec: do wypełnienia, wysłane (do zmiany przed terminem), zakończone z wynikami. */
export function SalesSurveyList({ items, hideEmpty = false }: { items: SalesSurveyListItem[]; hideEmpty?: boolean }) {
  const pending = items.filter((s) => s.status === "open" && !s.answeredAt);
  const sent = items.filter((s) => s.status === "open" && s.answeredAt);
  const closed = items.filter((s) => s.status === "closed");
  if (items.length === 0) {
    if (hideEmpty) return null;
    return (
      <Card>
        <EmptyState
          icon={<IconClipboardPen size={28} strokeWidth={1.75} />}
          title="Nie ma ankiet"
          description="Gdy dział zakupów albo kierownik o coś zapyta, ankieta pojawi się tutaj i w „Moje”."
        />
      </Card>
    );
  }
  return (
    <div className="space-y-6">
      <Group title="Do wypełnienia" count={pending.length}>
        {pending.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_SALES_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(surveyFromText(s.authorName), surveyDeadlineText(s.closesAt) ?? "bez terminu", surveyQuestionsText(s.questionCount), s.anonymous && "anonimowa")}
            status={
              <span className="inline-flex min-h-10 items-center rounded-md border border-indigo-200/90 bg-[var(--primary-muted)]/60 px-3.5 text-sm font-medium text-indigo-800">
                Wypełnij
              </span>
            }
          />
        ))}
      </Group>
      <Group title="Wysłane, ankieta trwa" count={sent.length}>
        {sent.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_SALES_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(
              s.closesAt ? `możesz zmienić ${surveyDeadlineText(s.closesAt)}` : "możesz zmienić do zakończenia",
              "wyniki po zakończeniu"
            )}
            status={<Badge variant="success">Wysłano</Badge>}
          />
        ))}
      </Group>
      <Group title="Zakończone" count={closed.length}>
        {closed.map((s) => (
          <Row
            key={s.id}
            href={`${SURVEYS_SALES_PATH}/${s.id}`}
            title={s.title}
            meta={metaParts(`zakończona ${surveyDayText(s.closedAt)}`, surveyResponsesText(s.responseCount), !s.answeredAt && "bez Twojej odpowiedzi")}
            status={<span className="text-sm font-medium text-indigo-700">Wyniki</span>}
          />
        ))}
      </Group>
    </div>
  );
}
