"use client";

import { useState } from "react";
import { IconChevronDown, IconEye } from "@/components/icons/StrokeIcons";
import { SurveyFillForm } from "@/components/surveys/SurveyFillForm";
import { surveyPrivacyText } from "@/components/surveys/survey-ui";
import type { SurveyQuestion } from "@/lib/surveys/types";

/** Opublikowana ankieta oczami handlowca (prowadzący): ten sam formularz co u handlowca, nic się nie zapisuje. */
export function SurveyAsSalesPreview({
  intro,
  anonymous,
  questions,
  authorName,
  linkOnly = false,
}: {
  /** Tylko przez link — podgląd jak u osoby z linku (bez „handlowców”). */
  linkOnly?: boolean;
  intro: string;
  anonymous: boolean;
  questions: SurveyQuestion[];
  authorName: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={linkOnly ? "Ankieta oczami osoby z linku" : "Ankieta oczami handlowca"} className="space-y-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:min-h-9"
      >
        <IconEye size={16} />
        {open ? "Ukryj ankietę" : linkOnly ? "Zobacz ankietę tak, jak widzą ją osoby z linku" : "Zobacz ankietę tak, jak widzą ją handlowcy"}
        <IconChevronDown size={14} open={open} />
      </button>
      {open ? (
        <div className="space-y-3 rounded-[var(--radius-panel)] bg-slate-100/70 p-3 sm:p-4">
          <p className="text-[0.8125rem] text-slate-600">Podgląd: możesz klikać odpowiedzi, nic się nie zapisze.</p>
          <SurveyFillForm
            intro={intro}
            anonymous={anonymous}
            authorName={authorName}
            questions={questions}
            privacyText={linkOnly ? surveyPrivacyText(anonymous, "public", authorName) : undefined}
            mode="preview"
            submitLabel="Wyślij odpowiedzi"
          />
        </div>
      ) : null}
    </section>
  );
}
