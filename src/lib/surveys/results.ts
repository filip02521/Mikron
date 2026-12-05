import { formatSurveyAnswer, isSurveyAnswerEmpty, yesNoOptions } from "@/lib/surveys/model";
import {
  SURVEY_OTHER_CHOICE,
  type SurveyAnswers,
  type SurveyQuestion,
} from "@/lib/surveys/types";

/**
 * Odpowiedź jednej osoby do wyników. `name` = null, gdy widz nie może znać autora
 * (ankieta anonimowa albo handlowiec oglądający cudze odpowiedzi) — decyduje o tym warstwa odczytu.
 */
export type SurveyResponseForResults = {
  /** Id wiersza odpowiedzi — tylko u prowadzącego (np. usunięcie odpowiedzi z linku). */
  id?: string;
  name: string | null;
  answers: SurveyAnswers;
  submittedAt: string;
  /** Skąd odpowiedź: handlowiec w OnTime albo osoba z linku (brak = OnTime). */
  source?: "sales" | "link";
};

export type SurveyNamedValue<T> = { value: T; name: string | null };

export type SurveyOptionStat = {
  id: string;
  label: string;
  count: number;
  /** Udział wśród osób, które odpowiedziały na to pytanie (0–1). */
  share: number;
  names: string[];
};

type QuestionBase = { question: SurveyQuestion; answered: number; skipped: number };

export type SurveyQuestionResult =
  | (QuestionBase & {
      type: "choice";
      multi: boolean;
      options: SurveyOptionStat[];
      others: SurveyNamedValue<string>[];
    })
  | (QuestionBase & {
      type: "scale";
      average: number | null;
      median: number | null;
      distribution: SurveyOptionStat[];
    })
  | (QuestionBase & {
      type: "number";
      average: number | null;
      median: number | null;
      min: number | null;
      max: number | null;
      sum: number;
      values: SurveyNamedValue<number>[];
    })
  | (QuestionBase & { type: "text"; answers: SurveyNamedValue<string>[] });

export type SurveyResultsSummary = {
  respondents: number;
  questions: SurveyQuestionResult[];
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function optionStats(
  options: { id: string; label: string }[],
  picks: { ids: string[]; name: string | null }[],
  answered: number
): SurveyOptionStat[] {
  return options.map((o) => {
    const hits = picks.filter((p) => p.ids.includes(o.id));
    return {
      id: o.id,
      label: o.label,
      count: hits.length,
      share: answered > 0 ? hits.length / answered : 0,
      names: hits.map((h) => h.name).filter((n): n is string => Boolean(n)),
    };
  });
}

export function summarizeSurveyResults(
  questions: SurveyQuestion[],
  responses: SurveyResponseForResults[]
): SurveyResultsSummary {
  const respondents = responses.length;
  const results = questions.map((question): SurveyQuestionResult => {
    const given = responses
      .map((r) => ({ value: r.answers[question.id], name: r.name }))
      .filter((r) => !isSurveyAnswerEmpty(r.value));
    const answered = given.length;
    const base = { question, answered, skipped: respondents - answered };

    switch (question.kind) {
      case "yes_no":
      case "single":
      case "multi": {
        const options =
          question.kind === "yes_no"
            ? yesNoOptions(question)
            : [
                ...question.options,
                ...(question.allowOther ? [{ id: SURVEY_OTHER_CHOICE, label: "Inne" }] : []),
              ];
        const picks = given.map((g) => {
          const v = g.value;
          const ids =
            typeof v === "string"
              ? [v]
              : v && typeof v === "object" && "choices" in v
                ? v.choices
                : v && typeof v === "object" && "choice" in v
                  ? [v.choice]
                  : [];
          return { ids, name: g.name };
        });
        const others = given
          .map((g) => {
            const v = g.value;
            const other = v && typeof v === "object" && "other" in v ? v.other?.trim() : "";
            return other ? { value: other, name: g.name } : null;
          })
          .filter((o): o is SurveyNamedValue<string> => o !== null);
        return {
          ...base,
          type: "choice",
          multi: question.kind === "multi",
          options: optionStats(options, picks, answered),
          others,
        };
      }
      case "scale": {
        const values = given.map((g) => Number(g.value));
        const scaleOptions = Array.from({ length: question.scaleMax }, (_, i) => ({
          id: String(i + 1),
          label: String(i + 1),
        }));
        return {
          ...base,
          type: "scale",
          average: average(values),
          median: median(values),
          distribution: optionStats(
            scaleOptions,
            given.map((g) => ({ ids: [String(g.value)], name: g.name })),
            answered
          ),
        };
      }
      case "number": {
        const values = given.map((g) => ({ value: Number(g.value), name: g.name }));
        const nums = values.map((v) => v.value);
        return {
          ...base,
          type: "number",
          average: average(nums),
          median: median(nums),
          min: nums.length ? Math.min(...nums) : null,
          max: nums.length ? Math.max(...nums) : null,
          sum: nums.reduce((a, b) => a + b, 0),
          values: [...values].sort((a, b) => b.value - a.value),
        };
      }
      case "text":
        return {
          ...base,
          type: "text",
          answers: given.map((g) => ({ value: String(g.value), name: g.name })),
        };
    }
  });
  return { respondents, questions: results };
}

/**
 * Podsumowanie dla widza bez nazwisk (handlowiec, ankieta anonimowa): bez nazwisk i bez powiązania
 * odpowiedzi jednej osoby między pytaniami — wpisy każdego pytania posortowane osobno, alfabetycznie.
 * Przy kilkunastu handlowcach wiersz „tekst + liczba” z tej samej osoby zdradzałby autora.
 */
export function summarizeSurveyResultsWithoutNames(
  questions: SurveyQuestion[],
  answerSets: SurveyResponseForResults["answers"][]
): SurveyResultsSummary {
  const summary = summarizeSurveyResults(
    questions,
    answerSets.map((answers) => ({ name: null, answers, submittedAt: "" }))
  );
  const byText = (a: SurveyNamedValue<string>, b: SurveyNamedValue<string>) => a.value.localeCompare(b.value, "pl");
  return {
    respondents: summary.respondents,
    questions: summary.questions.map((r) => {
      if (r.type === "text") return { ...r, answers: [...r.answers].sort(byText) };
      if (r.type === "choice") return { ...r, others: [...r.others].sort(byText) };
      return r;
    }),
  };
}

function csvCell(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * CSV do Excela (średnik, BOM): wiersz na osobę, kolumna na pytanie.
 * Kolumna „Handlowiec” tylko wtedy, gdy widz zna nazwiska (te same zasady co ekran wyników).
 */
export function surveyResultsCsv(questions: SurveyQuestion[], responses: SurveyResponseForResults[]): string {
  const withNames = responses.some((r) => r.name);
  // Kolumna „Skąd” tylko wtedy, gdy są odpowiedzi z linku — w zwykłej ankiecie nic nie wnosi.
  const withSource = withNames && responses.some((r) => r.source === "link");
  // Bez nazwisk także bez daty wysłania: godzina potrafi zdradzić autora.
  const header = [
    ...(withNames ? [withSource ? "Osoba" : "Handlowiec", "Wysłano"] : []),
    ...(withSource ? ["Skąd"] : []),
    ...questions.map((q) => q.title),
  ];
  const rows = responses.map((r) => [
    ...(withNames ? [r.name ?? "", r.submittedAt.slice(0, 10)] : []),
    ...(withSource ? [r.source === "link" ? "link" : "OnTime"] : []),
    ...questions.map((q) => formatSurveyAnswer(q, r.answers[q.id])),
  ]);
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n")}\r\n`;
}

/** CSV zbiorcze (bez wierszy osób): pytanie, odpowiedź, liczba, udział — dla widza bez nazwisk. */
export function surveySummaryCsv(summary: SurveyResultsSummary): string {
  const rows: string[][] = [["Pytanie", "Odpowiedź", "Liczba", "Udział"]];
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  for (const r of summary.questions) {
    const title = r.question.title;
    if (r.type === "choice") {
      for (const o of r.options) rows.push([title, o.label, String(o.count), pct(o.share)]);
      for (const o of r.others) rows.push([title, `Inne: ${o.value}`, "1", ""]);
    } else if (r.type === "scale") {
      for (const d of r.distribution) rows.push([title, d.label, String(d.count), pct(d.share)]);
      rows.push([title, "Średnia", r.average === null ? "" : String(Math.round(r.average * 100) / 100).replace(".", ","), ""]);
    } else if (r.type === "number") {
      for (const v of r.values) rows.push([title, String(v.value).replace(".", ","), "1", ""]);
    } else {
      for (const a of r.answers) rows.push([title, a.value, "1", ""]);
    }
    if (r.skipped > 0) rows.push([title, "Bez odpowiedzi", String(r.skipped), ""]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}\r\n`;
}
