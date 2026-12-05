import { addDaysToKey } from "@/lib/orders/zd-automat-daily";
import { todayDateKeyInWarsaw, warsawDateKeyFromIso, warsawMidnightIso } from "@/lib/time/warsaw";
import {
  SURVEY_LIMITS,
  SURVEY_OTHER_CHOICE,
  SURVEY_QUESTION_KINDS,
  SURVEY_SCALE_MAX_RANGE,
  type SurveyAnswerValue,
  type SurveyAnswers,
  type SurveyDraftInput,
  type SurveyOption,
  type SurveyQuestion,
  type SurveyQuestionKind,
  type SurveyStatus,
} from "@/lib/surveys/types";

/** Krótki identyfikator pytania lub odpowiedzi; bez `crypto.randomUUID`, którego nie ma na http w sieci LAN. */
export function newSurveyId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function newSurveyOption(label = ""): SurveyOption {
  return { id: newSurveyId(), label };
}

export function newSurveyQuestion(kind: SurveyQuestionKind): SurveyQuestion {
  return {
    id: newSurveyId(),
    kind,
    title: "",
    help: "",
    required: true,
    options: kind === "single" || kind === "multi" ? [newSurveyOption(), newSurveyOption()] : [],
    allowOther: false,
    maxChoices: null,
    allowUnsure: false,
    scaleMax: 5,
    minLabel: "",
    maxLabel: "",
    unit: "",
    numberMin: null,
    numberMax: null,
    integerOnly: true,
    long: false,
  };
}

/** Zmiana rodzaju zachowuje tytuł, opis i wpisane odpowiedzi (np. jeden → kilka wyborów). */
export function changeSurveyQuestionKind(question: SurveyQuestion, kind: SurveyQuestionKind): SurveyQuestion {
  const fresh = newSurveyQuestion(kind);
  const keepsOptions = (kind === "single" || kind === "multi") && question.options.length > 0;
  return {
    ...question,
    kind,
    options: keepsOptions ? question.options : fresh.options,
  };
}

export function isChoiceKind(kind: SurveyQuestionKind): boolean {
  return kind === "single" || kind === "multi";
}

/** Odpowiedzi tak / nie jako lista opcji — wspólna dla formularza i wyników. */
export function yesNoOptions(question: Pick<SurveyQuestion, "allowUnsure">): SurveyOption[] {
  const base = [
    { id: "yes", label: "Tak" },
    { id: "no", label: "Nie" },
  ];
  return question.allowUnsure ? [...base, { id: "unsure", label: "Nie wiem" }] : base;
}

// ——— Termin ———

/** Ostatni dzień odpowiedzi (Warszawa) → chwila zamknięcia: północ następnego dnia. */
export function surveyClosesAtFromDeadlineKey(deadlineKey: string): string | null {
  const key = deadlineKey.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  return new Date(warsawMidnightIso(addDaysToKey(key, 1))).toISOString();
}

/** Odwrotność: chwila zamknięcia → ostatni dzień odpowiedzi do pola daty. */
export function surveyDeadlineKeyFromClosesAt(closesAt: string | null): string {
  if (!closesAt) return "";
  return warsawDateKeyFromIso(new Date(new Date(closesAt).getTime() - 1000).toISOString());
}

/**
 * Chwila zakończenia do pokazania: ręczne „Zakończ teraz” albo ostatnia sekunda dnia terminu
 * (closes_at to północ następnego dnia — bez tej poprawki „zakończona” pokazywałaby dzień za późno).
 */
export function surveyEndedAtIso(survey: { closed_at: string | null; closes_at: string | null }): string | null {
  if (survey.closed_at) return survey.closed_at;
  if (!survey.closes_at) return null;
  return new Date(new Date(survey.closes_at).getTime() - 1000).toISOString();
}

/** Szkic → szkic, otwarta po terminie → zamknięta (bez crona: liczone przy każdym odczycie). */
export function effectiveSurveyStatus(
  survey: { status: SurveyStatus; closes_at: string | null },
  now: Date = new Date()
): SurveyStatus {
  if (survey.status !== "open") return survey.status;
  if (survey.closes_at && new Date(survey.closes_at).getTime() <= now.getTime()) return "closed";
  return "open";
}

// ——— Szkic ankiety ———

export type SurveyDraftIssue = {
  /** Brak = cała ankieta (tytuł, termin, liczba pytań). */
  questionId?: string;
  field: "title" | "deadline" | "questions" | "questionTitle" | "options" | "scale" | "number" | "maxChoices";
  message: string;
};

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function normalizeQuestion(raw: Partial<SurveyQuestion> | null | undefined, forPublish: boolean): SurveyQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const kind = SURVEY_QUESTION_KINDS.includes(raw.kind as SurveyQuestionKind)
    ? (raw.kind as SurveyQuestionKind)
    : null;
  if (!kind) return null;
  const base = newSurveyQuestion(kind);
  const seen = new Set<string>();
  const options = isChoiceKind(kind)
    ? (Array.isArray(raw.options) ? raw.options : [])
        .slice(0, SURVEY_LIMITS.options)
        .map((o) => ({
          id: typeof o?.id === "string" && o.id.trim() ? o.id.trim().slice(0, 40) : newSurveyId(),
          label: clip(o?.label, SURVEY_LIMITS.optionLabel),
        }))
        .filter((o) => {
          if (seen.has(o.id) || o.id === SURVEY_OTHER_CHOICE) return false;
          seen.add(o.id);
          // Przy publikacji puste pola odpowiedzi nic nie znaczą — znikają.
          return !forPublish || o.label.length > 0;
        })
    : [];
  const scaleMax = Math.round(finiteOrNull(raw.scaleMax) ?? base.scaleMax);
  const maxChoices = finiteOrNull(raw.maxChoices);
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : newSurveyId(),
    kind,
    title: clip(raw.title, SURVEY_LIMITS.questionTitle),
    help: clip(raw.help, SURVEY_LIMITS.questionHelp),
    required: raw.required !== false,
    options,
    allowOther: isChoiceKind(kind) && raw.allowOther === true,
    maxChoices: kind === "multi" && maxChoices !== null && maxChoices >= 1 ? Math.round(maxChoices) : null,
    allowUnsure: kind === "yes_no" && raw.allowUnsure === true,
    scaleMax: Math.min(SURVEY_SCALE_MAX_RANGE.max, Math.max(SURVEY_SCALE_MAX_RANGE.min, scaleMax)),
    minLabel: kind === "scale" ? clip(raw.minLabel, 60) : "",
    maxLabel: kind === "scale" ? clip(raw.maxLabel, 60) : "",
    unit: kind === "number" ? clip(raw.unit, SURVEY_LIMITS.unit) : "",
    numberMin: kind === "number" ? finiteOrNull(raw.numberMin) : null,
    numberMax: kind === "number" ? finiteOrNull(raw.numberMax) : null,
    integerOnly: kind === "number" ? raw.integerOnly !== false : true,
    long: kind === "text" && raw.long === true,
  };
}

/**
 * Czyści szkic przysłany z przeglądarki. Zapis szkicu wymaga tylko tytułu;
 * publikacja dodatkowo sprawdza każde pytanie i termin (nie w przeszłości).
 */
export function validateSurveyDraft(
  input: Partial<SurveyDraftInput> | null | undefined,
  options: { forPublish: boolean; todayKey?: string }
): { value: SurveyDraftInput; issues: SurveyDraftIssue[] } {
  const forPublish = options.forPublish;
  const questions = (Array.isArray(input?.questions) ? input.questions : [])
    .slice(0, SURVEY_LIMITS.questions)
    .map((q) => normalizeQuestion(q, forPublish))
    .filter((q): q is SurveyQuestion => q !== null);
  const value: SurveyDraftInput = {
    title: clip(input?.title, SURVEY_LIMITS.title),
    intro: clip(input?.intro, SURVEY_LIMITS.intro),
    anonymous: input?.anonymous === true,
    deadlineKey: /^\d{4}-\d{2}-\d{2}$/.test(String(input?.deadlineKey ?? "").trim())
      ? String(input?.deadlineKey).trim()
      : "",
    questions,
  };

  const issues: SurveyDraftIssue[] = [];
  if (!value.title) issues.push({ field: "title", message: "Wpisz tytuł ankiety." });
  if (!forPublish) return { value, issues };

  const todayKey = options.todayKey ?? todayDateKeyInWarsaw();
  if (value.deadlineKey && value.deadlineKey < todayKey) {
    issues.push({ field: "deadline", message: "Termin minął. Wybierz dzisiejszą lub późniejszą datę." });
  }
  if (questions.length === 0) {
    issues.push({ field: "questions", message: "Dodaj co najmniej jedno pytanie." });
  }
  for (const q of questions) {
    if (!q.title) issues.push({ questionId: q.id, field: "questionTitle", message: "Wpisz treść pytania." });
    if (isChoiceKind(q.kind)) {
      if (q.options.length < 2) {
        issues.push({ questionId: q.id, field: "options", message: "Wpisz co najmniej dwie odpowiedzi do wyboru." });
      } else {
        const labels = q.options.map((o) => o.label.toLocaleLowerCase("pl"));
        if (new Set(labels).size !== labels.length) {
          issues.push({ questionId: q.id, field: "options", message: "Dwie odpowiedzi mają tę samą treść. Zmień jedną z nich." });
        }
      }
    }
    if (q.kind === "multi" && q.maxChoices !== null && q.maxChoices > q.options.length + (q.allowOther ? 1 : 0)) {
      issues.push({ questionId: q.id, field: "maxChoices", message: "Limit wyborów jest większy niż liczba odpowiedzi." });
    }
    if (q.kind === "number" && q.numberMin !== null && q.numberMax !== null && q.numberMin > q.numberMax) {
      issues.push({ questionId: q.id, field: "number", message: "Najmniejsza liczba jest większa od największej." });
    }
  }
  return { value, issues };
}

// ——— Odpowiedzi handlowca ———

function numberRangeText(q: SurveyQuestion): string {
  const unit = q.unit ? ` ${q.unit}` : "";
  if (q.numberMin !== null && q.numberMax !== null) return `od ${q.numberMin} do ${q.numberMax}${unit}`;
  if (q.numberMin !== null) return `co najmniej ${q.numberMin}${unit}`;
  if (q.numberMax !== null) return `najwyżej ${q.numberMax}${unit}`;
  return "";
}

/** Czy odpowiedź jest pusta (pytanie pominięte). */
export function isSurveyAnswerEmpty(value: SurveyAnswerValue | undefined | null): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "number") return !Number.isFinite(value);
  // Śmieci z formularza (true, tablica) to brak odpowiedzi, nie wyjątek przy `in`.
  if (typeof value !== "object" || Array.isArray(value)) return true;
  if ("choices" in value) return value.choices.length === 0;
  if ("choice" in value) return !value.choice;
  return true;
}

/**
 * Sprawdza odpowiedzi względem pytań. Zwraca oczyszczone odpowiedzi (tylko znane pytania, bez pustych)
 * i błędy po id pytania, w kolejności pytań — formularz przewija do pierwszego.
 */
export function validateSurveyAnswers(
  questions: SurveyQuestion[],
  raw: Record<string, unknown> | null | undefined
): { answers: SurveyAnswers; errors: Record<string, string> } {
  const answers: SurveyAnswers = {};
  const errors: Record<string, string> = {};
  const input = raw && typeof raw === "object" ? raw : {};

  for (const q of questions) {
    const value = input[q.id] as SurveyAnswerValue | undefined;
    if (isSurveyAnswerEmpty(value)) {
      if (q.required) errors[q.id] = "Odpowiedz na to pytanie.";
      continue;
    }
    switch (q.kind) {
      case "yes_no": {
        const allowed = yesNoOptions(q).map((o) => o.id);
        if (typeof value === "string" && allowed.includes(value)) answers[q.id] = value;
        else errors[q.id] = "Wybierz jedną z odpowiedzi.";
        break;
      }
      case "single": {
        const v = value as { choice?: unknown; other?: unknown };
        const choice = typeof v?.choice === "string" ? v.choice : "";
        if (choice === SURVEY_OTHER_CHOICE && q.allowOther) {
          const other = clip(v.other, SURVEY_LIMITS.other);
          if (!other) errors[q.id] = "Wpisz swoją odpowiedź w polu „Inne”.";
          else answers[q.id] = { choice, other };
        } else if (q.options.some((o) => o.id === choice)) {
          answers[q.id] = { choice };
        } else {
          errors[q.id] = "Wybierz jedną z odpowiedzi.";
        }
        break;
      }
      case "multi": {
        const v = value as { choices?: unknown; other?: unknown };
        const list = Array.isArray(v?.choices) ? v.choices.filter((c): c is string => typeof c === "string") : [];
        const known = new Set([...q.options.map((o) => o.id), ...(q.allowOther ? [SURVEY_OTHER_CHOICE] : [])]);
        // Kolejność jak w ankiecie, bez powtórzeń i nieznanych.
        const choices = [...q.options.map((o) => o.id), SURVEY_OTHER_CHOICE].filter(
          (id) => known.has(id) && list.includes(id)
        );
        const other = choices.includes(SURVEY_OTHER_CHOICE) ? clip(v.other, SURVEY_LIMITS.other) : "";
        if (choices.length === 0) {
          if (q.required) errors[q.id] = "Zaznacz co najmniej jedną odpowiedź.";
        } else if (choices.includes(SURVEY_OTHER_CHOICE) && !other) {
          errors[q.id] = "Wpisz swoją odpowiedź w polu „Inne”.";
        } else if (q.maxChoices !== null && choices.length > q.maxChoices) {
          errors[q.id] = `Zaznacz najwyżej ${q.maxChoices}.`;
        } else {
          answers[q.id] = other ? { choices, other } : { choices };
        }
        break;
      }
      case "scale": {
        const n = typeof value === "number" ? value : Number(value);
        if (Number.isInteger(n) && n >= 1 && n <= q.scaleMax) answers[q.id] = n;
        else errors[q.id] = `Wybierz ocenę od 1 do ${q.scaleMax}.`;
        break;
      }
      case "number": {
        const n = finiteOrNull(value);
        const range = numberRangeText(q);
        if (n === null) errors[q.id] = "Wpisz liczbę.";
        else if (q.integerOnly && !Number.isInteger(n)) errors[q.id] = "Wpisz liczbę całkowitą.";
        else if ((q.numberMin !== null && n < q.numberMin) || (q.numberMax !== null && n > q.numberMax))
          errors[q.id] = `Wpisz liczbę ${range}${range.endsWith(".") ? "" : "."}`;
        else answers[q.id] = n;
        break;
      }
      case "text": {
        const max = q.long ? SURVEY_LIMITS.textLong : SURVEY_LIMITS.textShort;
        const text = typeof value === "string" ? value.trim() : "";
        if (text.length > max) errors[q.id] = `Skróć odpowiedź do ${max} znaków.`;
        else answers[q.id] = text;
        break;
      }
    }
  }
  return { answers, errors };
}

/** Odpowiedź w zdaniu — podsumowanie przed wysłaniem, odpowiedzi osoby, CSV. */
export function formatSurveyAnswer(question: SurveyQuestion, value: SurveyAnswerValue | undefined): string {
  if (isSurveyAnswerEmpty(value)) return "";
  switch (question.kind) {
    case "yes_no":
      return yesNoOptions({ allowUnsure: true }).find((o) => o.id === value)?.label ?? "";
    case "single": {
      const v = value as { choice: string; other?: string };
      if (v.choice === SURVEY_OTHER_CHOICE) return `Inne: ${v.other ?? ""}`;
      return question.options.find((o) => o.id === v.choice)?.label ?? "";
    }
    case "multi": {
      const v = value as { choices: string[]; other?: string };
      return v.choices
        .map((id) =>
          id === SURVEY_OTHER_CHOICE ? `Inne: ${v.other ?? ""}` : question.options.find((o) => o.id === id)?.label ?? ""
        )
        .filter(Boolean)
        .join(", ");
    }
    case "scale":
      return `${value} z ${question.scaleMax}`;
    case "number":
      return `${String(value).replace(".", ",")}${question.unit ? ` ${question.unit}` : ""}`;
    case "text":
      return String(value);
  }
}

export { numberRangeText as surveyNumberRangeText };
