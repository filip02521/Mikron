"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { actionSubmitPublicSurveyAnswers } from "@/app/actions/public-surveys";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Field, Input } from "@/components/ui/Field";
import { OwnAnswersList } from "@/components/surveys/SalesSurveyRespond";
import { SurveyFillForm } from "@/components/surveys/SurveyFillForm";
import { surveyPrivacyText } from "@/components/surveys/survey-ui";
import { SURVEY_LIMITS, type SurveyAnswers, type SurveyQuestion } from "@/lib/surveys/types";

/**
 * Ankieta przez link (osoba bez konta): formularz, w ankiecie imiennej z polem „Imię i nazwisko”.
 * Po wysłaniu — podsumowanie i „Zmień odpowiedzi” (ta sama przeglądarka, do zakończenia ankiety).
 */
export function PublicSurveyRespond({
  token,
  intro,
  anonymous,
  authorName,
  questions,
  ownAnswers,
  ownName,
  deadlineText,
  resultsAfterClose = false,
}: {
  /** Prowadzący pokaże wyniki zbiorcze pod tym linkiem po zakończeniu. */
  resultsAfterClose?: boolean;
  token: string;
  intro: string;
  anonymous: boolean;
  authorName: string | null;
  questions: SurveyQuestion[];
  ownAnswers: SurveyAnswers | null;
  ownName: string | null;
  deadlineText: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(ownAnswers === null);
  const [justSent, setJustSent] = useState(false);
  const [sentAnswers, setSentAnswers] = useState<SurveyAnswers | null>(null);
  const [name, setName] = useState(ownName ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Pole-pułapka dla automatów (niewidoczne, poza tabulacją) — człowiek go nie wypełni.
  const [website, setWebsite] = useState("");
  const saved = sentAnswers ?? ownAnswers;
  const privacy = surveyPrivacyText(anonymous, "public", authorName);

  if (!editing && saved) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title={justSent ? "Dziękujemy, odpowiedzi wysłane" : "Twoje odpowiedzi są zapisane"}>
          {`Możesz je zmienić w tej przeglądarce ${deadlineText ?? "do zakończenia ankiety"}.${
            resultsAfterClose ? " Po zakończeniu zobaczysz tu wyniki wszystkich, bez nazwisk." : ""
          }`}
        </Alert>
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Twoje odpowiedzi{!anonymous && name ? ` · ${name}` : ""}</h2>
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
    <>
      <div aria-hidden className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Strona internetowa
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      <SurveyFillForm
        intro={intro}
        anonymous={anonymous}
        questions={questions}
        initialAnswers={saved}
        privacyText={privacy}
        draftStorageKey={saved ? undefined : `ontime-ankieta-link:${token}`}
        mode="live"
        submitLabel={saved ? "Zapisz zmienione odpowiedzi" : "Wyślij odpowiedzi"}
        beforeQuestions={
          anonymous ? null : (
            <Card>
              <Field label="Imię i nazwisko" error={nameError ?? undefined}>
                <Input
                  ref={nameRef}
                  value={name}
                  autoComplete="name"
                  maxLength={SURVEY_LIMITS.respondentName}
                  state={nameError ? "error" : "default"}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                />
              </Field>
            </Card>
          )
        }
        onSubmit={async (answers) => {
          if (!anonymous && name.trim().length < 2) {
            setNameError("Wpisz imię i nazwisko.");
            nameRef.current?.focus();
            return { ok: false, error: "Wpisz imię i nazwisko na górze ankiety." };
          }
          const result = await actionSubmitPublicSurveyAnswers(token, answers, name, website);
          if (!result.ok) {
            if (result.nameError) {
              setNameError(result.nameError);
              nameRef.current?.focus();
            }
            return { ok: false, error: result.error, answerErrors: result.answerErrors };
          }
          setSentAnswers(answers);
          setJustSent(true);
          setEditing(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
          router.refresh();
          return { ok: true };
        }}
      />
    </>
  );
}
