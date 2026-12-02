"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { actionSubmitSurveyAnswers } from "@/app/actions/sales-surveys";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { usePreviewMutationBlocker } from "@/components/layout/usePreviewMutationBlocker";
import { SurveyFillForm } from "@/components/surveys/SurveyFillForm";
import { formatSurveyAnswer } from "@/lib/surveys/model";
import type { SurveyAnswers, SurveyQuestion } from "@/lib/surveys/types";

/** Odpowiedzi handlowca w zdaniach — po wysłaniu i przy zakończonej ankiecie. */
export function OwnAnswersList({ questions, answers }: { questions: SurveyQuestion[]; answers: SurveyAnswers }) {
  return (
    <dl className="divide-y divide-slate-100">
      {questions.map((q, i) => (
        <div key={q.id} className="py-3 first:pt-0 last:pb-0">
          <dt className="break-words text-[0.8125rem] text-slate-500">
            {i + 1}. {q.title}
          </dt>
          <dd className="mt-0.5 whitespace-pre-line break-words text-[0.9375rem] text-slate-900">
            {formatSurveyAnswer(q, answers[q.id]) || <span className="text-slate-500">bez odpowiedzi</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Trwająca ankieta u handlowca: formularz albo — po wysłaniu — podsumowanie z „Zmień odpowiedzi”.
 */
export function SalesSurveyRespond({
  surveyId,
  intro,
  anonymous,
  questions,
  ownAnswers,
  deadlineText,
  authorName,
}: {
  surveyId: string;
  intro: string;
  anonymous: boolean;
  /** Kierownik-autor (null = dział zakupów). */
  authorName: string | null;
  questions: SurveyQuestion[];
  ownAnswers: SurveyAnswers | null;
  /** „do pt 12.12” albo null (bez terminu). */
  deadlineText: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(ownAnswers === null);
  const [justSent, setJustSent] = useState(false);
  // Do czasu odświeżenia strony pokazujemy właśnie wysłane odpowiedzi (bez mignięcia pustego formularza).
  const [sentAnswers, setSentAnswers] = useState<SurveyAnswers | null>(null);
  const saved = sentAnswers ?? ownAnswers;
  const { blockIfReadOnly } = usePreviewMutationBlocker();

  if (!editing && saved) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title={justSent ? "Odpowiedzi wysłane" : "Twoje odpowiedzi są zapisane"}>
          {`Możesz je zmienić ${deadlineText ?? "do zakończenia ankiety"}. Wyniki wszystkich zobaczysz tutaj po zakończeniu.`}
        </Alert>
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Twoje odpowiedzi</h2>
            <Button variant="secondary" className="min-h-11 sm:min-h-10" onClick={() => setEditing(true)}>
              Zmień odpowiedzi
            </Button>
          </div>
          <OwnAnswersList questions={questions} answers={saved} />
        </Card>
      </div>
    );
  }

  return (
    <SurveyFillForm
      intro={intro}
      anonymous={anonymous}
      authorName={authorName}
      questions={questions}
      initialAnswers={saved}
      draftStorageKey={saved ? undefined : `ontime-ankieta-odpowiedzi:${surveyId}`}
      mode="live"
      submitLabel={saved ? "Zapisz zmienione odpowiedzi" : "Wyślij odpowiedzi"}
      onSubmit={async (answers) => {
        if (blockIfReadOnly()) return { ok: false, error: "Podgląd: wysyłanie jest wyłączone." };
        const result = await actionSubmitSurveyAnswers(surveyId, answers);
        if (!result.ok) return { ok: false, error: result.error, answerErrors: result.answerErrors };
        setSentAnswers(answers);
        setJustSent(true);
        setEditing(false);
        // W aplikacji przewija się <main>, nie okno.
        document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
        router.refresh();
        return { ok: true };
      }}
    />
  );
}
