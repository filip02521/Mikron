"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { actionDeleteLinkResponse } from "@/app/actions/sales-surveys";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormNoticeMessage } from "@/components/ui/FormNoticeMessage";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { IconChevronDown, IconCopy, IconDownload } from "@/components/icons/StrokeIcons";
import {
  surveyNumber,
  surveyParticipationText,
  surveyPercent,
  surveyResponsesText,
} from "@/components/surveys/survey-ui";
import { cn } from "@/lib/cn";
import { polishPlural } from "@/lib/email/polish-plural";
import { formatSurveyAnswer } from "@/lib/surveys/model";
import {
  surveyResultsCsv,
  surveySummaryCsv,
  type SurveyResultsSummary,
  type SurveyNamedValue,
  type SurveyOptionStat,
  type SurveyQuestionResult,
  type SurveyResponseForResults,
} from "@/lib/surveys/results";
import { SURVEY_KIND_LABEL, type SurveyQuestion } from "@/lib/surveys/types";

const PREVIEW_COUNT = 5;

const disclosureClass =
  "inline-flex min-h-11 items-center gap-1 text-[0.8125rem] font-medium text-indigo-700 hover:text-indigo-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:min-h-8";

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={disclosureClass}>
        <IconChevronDown size={14} open={open} />
        {label}
      </button>
      {open ? <div className="mt-1">{children}</div> : null}
    </div>
  );
}

function leaderOf(options: SurveyOptionStat[]): string | null {
  const top = Math.max(0, ...options.map((o) => o.count));
  // „najwięcej” tylko dla jednego zwycięzcy — przy remisie znaczek nic nie mówi.
  return top > 0 && options.filter((o) => o.count === top).length === 1 ? (options.find((o) => o.count === top)?.id ?? null) : null;
}

/** „44% · 4 os.” — udział pogrubiony, liczba osób przygaszona. */
function ShareValue({ option }: { option: SurveyOptionStat }) {
  return (
    <span className="whitespace-nowrap text-[0.9375rem] tabular-nums text-slate-900">
      <span className="font-semibold">{surveyPercent(option.share)}</span>
      <span className="text-slate-500"> · {option.count} os.</span>
    </span>
  );
}

/** Wiersz na odpowiedź: na komputerze etykieta | pasek | wartość w jednej linii, na telefonie pasek pod spodem. */
function OptionRows({ options, showWho }: { options: SurveyOptionStat[]; showWho: boolean }) {
  const leaderId = leaderOf(options);
  return (
    <ul className="space-y-3 sm:space-y-2.5">
      {options.map((o) => (
        <li key={o.id}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7rem]">
            <span className="min-w-0 break-words text-[0.9375rem] leading-snug text-slate-800">
              {o.label}
              {o.id === leaderId ? <Badge variant="info" className="ml-2 align-[0.0625rem]">najwięcej</Badge> : null}
            </span>
            <div className="col-span-2 row-start-2 h-2.5 overflow-hidden rounded-full bg-slate-100 sm:col-span-1 sm:row-start-1 sm:col-start-2" aria-hidden>
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(o.share * 100, o.count > 0 ? 1.5 : 0)}%` }} />
            </div>
            <span className="text-right sm:col-start-3">
              <ShareValue option={o} />
            </span>
          </div>
          {showWho && o.names.length > 0 ? (
            <p className="mt-1 break-words text-[0.8125rem] leading-relaxed text-slate-600 sm:pl-[15.75rem]">{o.names.join(", ")}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Skala jako wykres kolumnowy: czyta się od 1 do N jak sama skala, zajmuje jedną wysokość. */
function ScaleChart({ result, showWho }: { result: Extract<SurveyQuestionResult, { type: "scale" }>; showWho: boolean }) {
  const q = result.question;
  const top = Math.max(1, ...result.distribution.map((d) => d.count));
  const leaderId = leaderOf(result.distribution);
  return (
    <div className="space-y-3">
      <p className="text-[0.9375rem] text-slate-700">
        Średnia <span className="font-semibold tabular-nums text-slate-900">{surveyNumber(result.average)} z {q.scaleMax}</span>
        <span className="text-slate-500"> · mediana {surveyNumber(result.median)}</span>
      </p>
      <div
        className="grid items-end gap-1.5 sm:gap-2"
        style={{ gridTemplateColumns: `repeat(${result.distribution.length}, minmax(0, 1fr))` }}
        role="img"
        aria-label={result.distribution.map((d) => `${d.label}: ${d.count} os.`).join(", ")}
      >
        {result.distribution.map((d) => (
          <div key={d.id} className="flex flex-col items-center gap-1">
            <span className={cn("text-[0.8125rem] tabular-nums", d.id === leaderId ? "font-semibold text-slate-900" : "text-slate-600")}>
              {surveyPercent(d.share)}
            </span>
            <div className="flex h-24 w-full items-end rounded-md bg-slate-100">
              <div
                className={cn("w-full rounded-md", d.count > 0 ? "bg-primary" : "")}
                style={{ height: `${d.count > 0 ? Math.max((d.count / top) * 100, 4) : 0}%` }}
              />
            </div>
            <span className="text-[0.9375rem] font-medium tabular-nums text-slate-900">{d.label}</span>
            <span className="text-[0.75rem] tabular-nums text-slate-500">{d.count} os.</span>
          </div>
        ))}
      </div>
      {q.minLabel || q.maxLabel ? (
        <div className="flex justify-between gap-4 text-[0.8125rem] leading-snug text-slate-600">
          <span className="min-w-0 break-words">{q.minLabel ? `1 — ${q.minLabel}` : ""}</span>
          <span className="min-w-0 break-words text-right">{q.maxLabel ? `${q.scaleMax} — ${q.maxLabel}` : ""}</span>
        </div>
      ) : null}
      {showWho ? (
        <ul className="space-y-0.5 text-[0.8125rem] leading-relaxed text-slate-600">
          {result.distribution
            .filter((d) => d.names.length > 0)
            .map((d) => (
              <li key={d.id} className="break-words">
                <span className="font-medium text-slate-800">{d.label}:</span> {d.names.join(", ")}
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  );
}

function NamedList({ items, showWho }: { items: SurveyNamedValue<string>[]; showWho: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, PREVIEW_COUNT);
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {shown.map((item, i) => (
          <li key={i} className="rounded-lg bg-slate-50 px-3.5 py-2.5">
            <p className="whitespace-pre-line break-words text-[0.9375rem] leading-relaxed text-slate-800">{item.value}</p>
            {showWho && item.name ? <p className="mt-1 text-[0.8125rem] text-slate-500">{item.name}</p> : null}
          </li>
        ))}
      </ul>
      {items.length > PREVIEW_COUNT ? (
        <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={disclosureClass}>
          <IconChevronDown size={14} open={all} />
          {all ? "Pokaż mniej" : `Pokaż wszystkie (${items.length})`}
        </button>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[0.8125rem] text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

function QuestionResultCard({ result, index, showWho }: { result: SurveyQuestionResult; index: number; showWho: boolean }) {
  const q = result.question;
  const unit = q.unit ? ` ${q.unit}` : "";
  return (
    <section className="rounded-[var(--radius-panel)] border border-slate-200 bg-[var(--card)] p-5 shadow-[var(--shadow-card)] sm:p-6">
      <p className="text-[0.8125rem] text-slate-500">
        Pytanie {index + 1} · {SURVEY_KIND_LABEL[q.kind]}
      </p>
      <h2 className="mt-1 break-words text-base font-semibold leading-snug text-slate-900">{q.title}</h2>
      <p className="mt-1 text-[0.8125rem] text-slate-600">
        {surveyResponsesText(result.answered)}
        {result.skipped > 0 ? ` · bez odpowiedzi: ${result.skipped}` : ""}
        {result.type === "choice" && result.multi ? " · można było zaznaczyć kilka, procenty nie sumują się do 100" : ""}
      </p>

      <div className="mt-4">
        {result.answered === 0 ? (
          <p className="text-[0.9375rem] text-slate-600">Nikt nie odpowiedział na to pytanie.</p>
        ) : result.type === "choice" ? (
          <div className="space-y-4">
            <OptionRows options={result.options} showWho={showWho} />
            {result.others.length > 0 ? (
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <p className="text-sm font-semibold text-slate-900">Wpisane w „Inne”</p>
                <NamedList items={result.others} showWho={showWho} />
              </div>
            ) : null}
          </div>
        ) : result.type === "scale" ? (
          <ScaleChart result={result} showWho={showWho} />
        ) : result.type === "number" ? (
          <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-5">
              <Stat label="Razem" value={`${surveyNumber(result.sum, 2)}${unit}`} />
              <Stat label="Średnio" value={`${surveyNumber(result.average)}${unit}`} />
              <Stat label="Mediana" value={`${surveyNumber(result.median)}${unit}`} />
              <Stat label="Najmniej" value={`${surveyNumber(result.min, 2)}${unit}`} />
              <Stat label="Najwięcej" value={`${surveyNumber(result.max, 2)}${unit}`} />
            </dl>
            <Disclosure label={`Wszystkie liczby (${result.values.length})`}>
              <ul className="divide-y divide-slate-100">
                {result.values.map((v, i) => (
                  <li key={i} className="flex justify-between gap-3 py-1.5 text-[0.9375rem]">
                    <span className="min-w-0 break-words text-slate-700">{showWho && v.name ? v.name : `Odpowiedź ${i + 1}`}</span>
                    <span className="shrink-0 tabular-nums text-slate-900">
                      {surveyNumber(v.value, 2)}
                      {unit}
                    </span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          </div>
        ) : (
          <NamedList items={result.answers} showWho={showWho} />
        )}
      </div>
    </section>
  );
}

function PeopleCard({
  questions,
  responses,
  byManager,
  surveyId,
}: {
  questions: SurveyQuestion[];
  responses: SurveyResponseForResults[];
  byManager: boolean;
  /** Prowadzący: może usunąć odpowiedź z linku (spam, próba). */
  surveyId?: string;
}) {
  const router = useRouter();
  const [toDelete, setToDelete] = useState<SurveyResponseForResults | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!surveyId || !toDelete?.id) return;
    setPending(true);
    setError(null);
    const result = await actionDeleteLinkResponse(surveyId, toDelete.id);
    setPending(false);
    setToDelete(null);
    if (!result.ok) setError(result.error);
    else router.refresh();
  }

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Odpowiedzi osób</h2>
        <p className="mt-0.5 text-[0.8125rem] text-slate-600">
          Rozwiń osobę, żeby zobaczyć wszystkie jej odpowiedzi. Widzi to tylko {byManager ? "autor ankiety i dział zakupów" : "dział zakupów"}.
        </p>
      </div>
      {error ? <FormNoticeMessage message={{ tone: "error", text: error }} /> : null}
      <ul className="divide-y divide-slate-100">
        {responses.map((r) => (
          <li key={r.id ?? `${r.name}-${r.submittedAt}`} className="py-1">
            <Disclosure label={r.name ?? "Handlowiec"}>
              {surveyId && r.source === "link" && r.id ? (
                <div className="pb-2 pl-5">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11 text-red-700 hover:bg-red-50 hover:text-red-800 sm:min-h-8"
                    onClick={() => setToDelete(r)}
                  >
                    Usuń tę odpowiedź
                  </Button>
                </div>
              ) : null}
              <dl className="space-y-2 pb-2 pl-5">
                {questions.map((q, i) => (
                  <div key={q.id}>
                    <dt className="text-[0.8125rem] text-slate-500">
                      {i + 1}. {q.title}
                    </dt>
                    <dd className="whitespace-pre-line break-words text-[0.9375rem] text-slate-800">
                      {formatSurveyAnswer(q, r.answers[q.id]) || <span className="text-slate-500">bez odpowiedzi</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={toDelete !== null}
        title="Usunąć odpowiedź z linku?"
        summary={toDelete?.name ?? null}
        summaryTone="neutral"
        message="Odpowiedź zniknie z wyników na stałe. Używaj przy spamie albo próbnych odpowiedziach. Tej osobie formularz otworzy się znowu pusty."
        confirmLabel="Usuń odpowiedź"
        danger
        pending={pending}
        onCancel={() => setToDelete(null)}
        onConfirm={() => void remove()}
      />
    </Card>
  );
}

/** Kto jeszcze nie odpowiedział — przy udziale, bo to pierwsze, co zakupy chcą wiedzieć w trakcie. */
function MissingPeople({ missing }: { missing: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5 rounded-lg bg-slate-50 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">Bez odpowiedzi: {missing.length}</p>
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 sm:min-h-8"
          onClick={() => {
            void navigator.clipboard?.writeText(missing.join(", ")).then(() => setCopied(true));
          }}
        >
          <IconCopy size={14} />
          {copied ? "Skopiowano" : "Kopiuj listę"}
        </Button>
      </div>
      <p className="break-words text-[0.8125rem] leading-relaxed text-slate-600">{missing.join(", ")}</p>
    </div>
  );
}

/**
 * Wyniki ankiety: podsumowanie udziału, karta na pytanie (paski, skala jako wykres kolumnowy, liczby, wpisy),
 * a dla zakupów przy ankiecie imiennej: kto nie odpowiedział, przełącznik nazwisk i odpowiedzi osób. CSV dla każdego widza.
 */
export function SurveyResults({
  title,
  questions,
  summary,
  responses,
  responseCount,
  linkResponseCount = 0,
  respondentCount,
  missing,
  showsNames,
  anonymous,
  statusLine,
  authorName = null,
  surveyId,
  viewer = "owner",
}: {
  /** Tylko prowadzący: pozwala usuwać odpowiedzi z linku. */
  surveyId?: string;
  /** Kto ogląda — od tego zależy podpis o nazwiskach. */
  viewer?: "owner" | "sales" | "public";
  /** Z tego odpowiedzi przez link (osoby bez konta) — liczone osobno od handlowców. */
  linkResponseCount?: number;
  /** Kierownik-autor (null = dział zakupów). */
  authorName?: string | null;
  title: string;
  questions: SurveyQuestion[];
  /** Podsumowanie z serwera — jedyne dane, które dostaje widz bez nazwisk. */
  summary: SurveyResultsSummary;
  /** Odpowiedzi osób — tylko dla widza z nazwiskami (karta osób, CSV wiersz na osobę). */
  responses: SurveyResponseForResults[];
  responseCount: number;
  respondentCount: number;
  missing: string[] | null;
  showsNames: boolean;
  anonymous: boolean;
  /** Np. „Zakończona pt 12.12” — pomiń, gdy stan ankiety stoi już wyżej na ekranie. */
  statusLine?: string;
}) {
  const [showWho, setShowWho] = useState(false);
  // Udział liczymy wśród handlowców; odpowiedzi z linku nie mają „z ilu”, więc stoją obok.
  const appResponses = responseCount - linkResponseCount;
  const total = Math.max(respondentCount, appResponses);
  const share = total > 0 ? appResponses / total : 0;
  const linkOnly = respondentCount === 0 && appResponses === 0;

  function downloadCsv() {
    const csv = showsNames ? surveyResultsCsv(questions, responses) : surveySummaryCsv(summary);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ankieta-${title.toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "wyniki"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="text-lg font-semibold tabular-nums text-slate-900">
              {linkOnly
                ? `Odpowiedzi: ${responseCount}`
                : `Odpowiedziało ${surveyParticipationText(appResponses, total)}${linkResponseCount > 0 ? ` · z linku: ${linkResponseCount}` : ""}`}
            </p>
            <p className="text-[0.8125rem] text-slate-600">
              {[
                statusLine,
                anonymous
                  ? "anonimowa"
                  : showsNames
                    ? "imienna"
                    : viewer === "public"
                      ? "imienna, nazwiska widzi tylko prowadzący"
                      : "imienna, nazwiska widzą tylko zakupy",
                polishPlural(questions.length, "pytanie", "pytania", "pytań"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {showsNames && responseCount > 0 ? (
              <Button variant="secondary" className="min-h-11 sm:min-h-10" aria-pressed={showWho} onClick={() => setShowWho((v) => !v)}>
                {showWho ? "Ukryj nazwiska" : "Pokaż, kto co odpowiedział"}
              </Button>
            ) : null}
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={responseCount === 0} onClick={downloadCsv}>
              <IconDownload size={16} />
              Pobierz CSV
            </Button>
          </div>
        </div>
        {linkOnly ? null : (
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
          </div>
        )}
        {showsNames && missing && missing.length > 0 ? <MissingPeople missing={missing} /> : null}
      </Card>

      {responseCount === 0 ? (
        <Card>
          <p className="text-[0.9375rem] text-slate-600">Nikt jeszcze nie odpowiedział. Wyniki pojawią się po pierwszej odpowiedzi.</p>
        </Card>
      ) : (
        summary.questions.map((r, i) => <QuestionResultCard key={r.question.id} result={r} index={i} showWho={showsNames && showWho} />)
      )}

      {showsNames && responses.length > 0 ? <PeopleCard questions={questions} responses={responses} byManager={authorName !== null} surveyId={surveyId} /> : null}
    </div>
  );
}
