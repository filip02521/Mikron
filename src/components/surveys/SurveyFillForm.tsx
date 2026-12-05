"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormNoticeMessage } from "@/components/ui/FormNoticeMessage";
import { Spinner } from "@/components/ui/Spinner";
import { IconLock } from "@/components/icons/StrokeIcons";
import { SurveyAnswerInput, type SurveyDraftAnswerValue } from "@/components/surveys/SurveyAnswerInput";
import { surveyPrivacyText } from "@/components/surveys/survey-ui";
import { cn } from "@/lib/cn";
import { isSurveyAnswerEmpty, validateSurveyAnswers } from "@/lib/surveys/model";
import { SURVEY_KIND_LABEL, type SurveyAnswers, type SurveyQuestion } from "@/lib/surveys/types";

export type SurveyFillSubmitResult = { ok: boolean; error?: string; answerErrors?: Record<string, string> };

export function surveyQuestionAnchor(id: string): string {
  return `ankieta-pytanie-${id}`;
}

function scrollToQuestion(id: string) {
  const el = document.getElementById(surveyQuestionAnchor(id));
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.querySelector<HTMLElement>("button:not([disabled]), input, textarea")?.focus({ preventScroll: true });
}

/**
 * Formularz ankiety: jedna karta na pytanie, duże pola wyboru, na końcu podsumowanie braków i przycisk.
 * `preview` — podgląd w edytorze zakupów: sprawdza odpowiedzi, ale niczego nie zapisuje.
 */
export function SurveyFillForm({
  intro,
  anonymous,
  questions,
  initialAnswers,
  mode,
  submitLabel,
  onSubmit,
  draftStorageKey,
  authorName = null,
  privacyText,
  beforeQuestions = null,
}: {
  /** Zdanie o tym, kto zobaczy odpowiedzi; domyślnie wersja dla handlowca. */
  privacyText?: string;
  /** Np. pole „Imię i nazwisko” na stronie linku — między wstępem a pytaniami. */
  beforeQuestions?: React.ReactNode;
  intro: string;
  anonymous: boolean;
  /** Kierownik-autor (null = dział zakupów) — kto zobaczy imię przy odpowiedziach. */
  authorName?: string | null;
  questions: SurveyQuestion[];
  initialAnswers?: SurveyAnswers | null;
  mode: "live" | "preview";
  submitLabel: string;
  onSubmit?: (answers: SurveyAnswers) => Promise<SurveyFillSubmitResult>;
  /**
   * Klucz w localStorage na niewysłane odpowiedzi (pierwsze wypełnianie): handlowiec przerwany telefonem
   * od klienta wraca do tego, co już zaznaczył. Tylko wygoda tej przeglądarki, nie zapis.
   */
  draftStorageKey?: string;
}) {
  const [answers, setAnswers] = useState<Record<string, SurveyDraftAnswerValue>>(() => ({ ...(initialAnswers ?? {}) }));
  const [touched, setTouched] = useState(false);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    if (!draftStorageKey) return;
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      const saved = raw ? (JSON.parse(raw) as Record<string, SurveyDraftAnswerValue>) : null;
      if (saved && typeof saved === "object" && Object.keys(saved).length) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage jest dostępny dopiero po hydracji
        setAnswers(saved);
        setRestored(true);
      }
    } catch {
      /* prywatne okno albo zablokowany storage — formularz działa bez szkicu */
    }
  }, [draftStorageKey]);

  useEffect(() => {
    if (!draftStorageKey || !touched) return;
    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(answers));
    } catch {
      /* jak wyżej */
    }
  }, [answers, draftStorageKey, touched]);

  // Wyjście z niewysłanym formularzem pyta o potwierdzenie (przeglądarka pokazuje swoje okno).
  useEffect(() => {
    if (mode !== "live" || !touched) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [mode, touched]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  const answeredCount = useMemo(
    () => questions.filter((q) => !isSurveyAnswerEmpty(answers[q.id])).length,
    [questions, answers]
  );
  const missingRequired = questions.filter((q) => q.required && isSurveyAnswerEmpty(answers[q.id]));

  function setAnswer(id: string, value: SurveyDraftAnswerValue) {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    setTouched(true);
    if (errors[id]) setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== id)));
  }

  async function submit() {
    setNotice(null);
    const { answers: clean, errors: found } = validateSurveyAnswers(questions, answers);
    const firstError = questions.find((q) => found[q.id]);
    if (firstError) {
      setErrors(found);
      const n = Object.keys(found).length;
      setNotice({ tone: "error", text: n === 1 ? "Jedno pytanie czeka na odpowiedź." : `Pytania bez poprawnej odpowiedzi: ${n}.` });
      scrollToQuestion(firstError.id);
      return;
    }
    setErrors({});
    if (mode === "preview" || !onSubmit) {
      setNotice({ tone: "info", text: "Odpowiedzi są poprawne. To podgląd, więc niczego nie zapisano." });
      return;
    }
    setPending(true);
    try {
      const result = await onSubmit(clean);
      if (result.ok) {
        setTouched(false);
        if (draftStorageKey) {
          try {
            window.localStorage.removeItem(draftStorageKey);
          } catch {
            /* jak wyżej */
          }
        }
      } else {
        setErrors(result.answerErrors ?? {});
        setNotice({ tone: "error", text: result.error ?? "Nie udało się wysłać odpowiedzi." });
        const first = questions.find((q) => result.answerErrors?.[q.id]);
        if (first) scrollToQuestion(first.id);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {restored ? (
        <Alert tone="info">Przywróciliśmy odpowiedzi zaznaczone wcześniej w tej przeglądarce. Sprawdź je i wyślij.</Alert>
      ) : null}

      {intro ? (
        <Card>
          <p className="whitespace-pre-line break-words text-[0.9375rem] leading-relaxed text-slate-700">{intro}</p>
        </Card>
      ) : null}

      {beforeQuestions}

      {questions.length === 0 ? (
        <Card>
          <p className="text-[0.9375rem] text-slate-600">Ankieta nie ma jeszcze pytań. Dodaj pierwsze pytanie po lewej.</p>
        </Card>
      ) : null}

      {questions.map((q, index) => {
        const error = errors[q.id];
        const titleId = `${surveyQuestionAnchor(q.id)}-tytul`;
        return (
          <section
            key={q.id}
            id={surveyQuestionAnchor(q.id)}
            aria-labelledby={titleId}
            className={cn(
              "scroll-mt-24 rounded-[var(--radius-panel)] border bg-[var(--card)] p-5 shadow-[var(--shadow-card)] sm:p-6",
              error ? "border-red-300" : "border-slate-200"
            )}
          >
            <p className="text-[0.8125rem] text-slate-500">
              Pytanie {index + 1} z {questions.length}
              {q.required ? "" : " · nieobowiązkowe"}
              <span className="sr-only"> · {SURVEY_KIND_LABEL[q.kind]}</span>
            </p>
            <h2 id={titleId} className="mt-1 break-words text-base font-semibold leading-snug text-slate-900 sm:text-lg">
              {q.title || <span className="text-slate-500">(pytanie bez treści)</span>}
            </h2>
            {q.help ? (
              <p className="mt-1 whitespace-pre-line break-words text-[0.9375rem] leading-relaxed text-slate-600">{q.help}</p>
            ) : null}
            <div className="mt-4">
              <SurveyAnswerInput
                question={q}
                value={answers[q.id]}
                onChange={(v) => setAnswer(q.id, v)}
                disabled={pending}
                invalid={Boolean(error)}
                labelledBy={titleId}
              />
            </div>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-red-700">
                {error}
              </p>
            ) : null}
          </section>
        );
      })}

      {questions.length > 0 ? (
        <Card className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[0.9375rem] font-semibold text-slate-900">
                Odpowiedziano na {answeredCount} z {questions.length}
              </p>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                style={{ width: `${(answeredCount / questions.length) * 100}%` }}
              />
            </div>
            {missingRequired.length > 0 ? (
              <div className="text-[0.8125rem] leading-relaxed text-slate-600">
                Bez odpowiedzi:{" "}
                {missingRequired.map((q, i) => (
                  <span key={q.id}>
                    <button
                      type="button"
                      onClick={() => scrollToQuestion(q.id)}
                      className="text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900"
                    >
                      pytanie {questions.indexOf(q) + 1}
                    </button>
                    {i < missingRequired.length - 1 ? ", " : ""}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <p className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-slate-600">
            <IconLock size={16} className="mt-0.5 text-slate-500" />
            <span>{privacyText ?? surveyPrivacyText(anonymous, "sales", authorName)}</span>
          </p>

          {notice ? (
            <FormNoticeMessage message={notice} />
          ) : null}

          <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending}>
            {pending ? <Spinner size="sm" /> : null}
            {pending ? "Wysyłam…" : submitLabel}
          </Button>
        </Card>
      ) : null}
    </form>
  );
}
