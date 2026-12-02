"use client";

import { Input } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { surveyNumberRangeText, yesNoOptions } from "@/lib/surveys/model";
import {
  SURVEY_LIMITS,
  SURVEY_OTHER_CHOICE,
  type SurveyAnswerValue,
  type SurveyChoiceAnswer,
  type SurveyMultiAnswer,
  type SurveyQuestion,
} from "@/lib/surveys/types";
import {
  surveyChoiceTileClass,
  surveyChoiceTileIdleClass,
  surveyChoiceTileSelectedClass,
} from "@/components/surveys/survey-ui";

/** Wartość pola liczby trzymamy jako tekst (np. „2,” w trakcie pisania); walidacja zamienia ją na liczbę. */
export type SurveyDraftAnswerValue = SurveyAnswerValue | undefined;

function Indicator({ selected, multi }: { selected: boolean; multi: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center border-2 transition-colors duration-150",
        multi ? "rounded-[0.3rem]" : "rounded-full",
        selected ? "border-indigo-600 bg-primary" : "border-slate-300 bg-card"
      )}
    >
      {selected ? (
        multi ? (
          <svg viewBox="0 0 24 24" className="size-3.5 text-white" fill="none" stroke="currentColor" strokeWidth={3.5}>
            <path d="M5 12l5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <span className="size-2 rounded-full bg-card" />
        )
      ) : null}
    </span>
  );
}

function ChoiceTile({
  selected,
  multi,
  disabled,
  onClick,
  children,
}: {
  selected: boolean;
  multi: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(surveyChoiceTileClass, selected ? surveyChoiceTileSelectedClass : surveyChoiceTileIdleClass)}
    >
      <Indicator selected={selected} multi={multi} />
      <span className="min-w-0 flex-1 break-words">{children}</span>
    </button>
  );
}

const SCALE_COLS: Record<number, string> = {
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
  6: "grid-cols-6",
  7: "grid-cols-4 sm:grid-cols-7",
  8: "grid-cols-4 sm:grid-cols-8",
  9: "grid-cols-5 sm:grid-cols-9",
  10: "grid-cols-5 sm:grid-cols-10",
};

/** Pole odpowiedzi dla jednego pytania — ten sam wygląd w ankiecie i w podglądzie edytora. */
export function SurveyAnswerInput({
  question,
  value,
  onChange,
  disabled,
  invalid,
  labelledBy,
}: {
  question: SurveyQuestion;
  value: SurveyDraftAnswerValue;
  onChange: (value: SurveyDraftAnswerValue) => void;
  disabled?: boolean;
  invalid?: boolean;
  labelledBy: string;
}) {
  switch (question.kind) {
    case "yes_no": {
      const options = yesNoOptions(question);
      return (
        <div role="radiogroup" aria-labelledby={labelledBy} className={cn("grid gap-2", options.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
          {options.map((o) => (
            <ChoiceTile
              key={o.id}
              selected={value === o.id}
              multi={false}
              disabled={disabled}
              onClick={() => onChange(value === o.id && !question.required ? undefined : o.id)}
            >
              {o.label}
            </ChoiceTile>
          ))}
        </div>
      );
    }
    case "single": {
      const current = (value as SurveyChoiceAnswer | undefined) ?? null;
      const otherSelected = current?.choice === SURVEY_OTHER_CHOICE;
      return (
        <div role="radiogroup" aria-labelledby={labelledBy} className="space-y-2">
          {question.options.map((o) => (
            <ChoiceTile
              key={o.id}
              selected={current?.choice === o.id}
              multi={false}
              disabled={disabled}
              onClick={() => onChange(current?.choice === o.id && !question.required ? undefined : { choice: o.id })}
            >
              {o.label || <span className="text-slate-500">(odpowiedź bez treści)</span>}
            </ChoiceTile>
          ))}
          {question.allowOther ? (
            <>
              <ChoiceTile
                selected={otherSelected}
                multi={false}
                disabled={disabled}
                onClick={() => onChange({ choice: SURVEY_OTHER_CHOICE, other: current?.other ?? "" })}
              >
                Inne
              </ChoiceTile>
              {otherSelected ? (
                <Input
                  aria-label="Inna odpowiedź"
                  placeholder="Wpisz swoją odpowiedź"
                  value={current?.other ?? ""}
                  maxLength={SURVEY_LIMITS.other}
                  disabled={disabled}
                  state={invalid && !current?.other?.trim() ? "error" : "default"}
                  onChange={(e) => onChange({ choice: SURVEY_OTHER_CHOICE, other: e.target.value })}
                  autoFocus
                />
              ) : null}
            </>
          ) : null}
        </div>
      );
    }
    case "multi": {
      const current = (value as SurveyMultiAnswer | undefined) ?? { choices: [] };
      const toggle = (id: string) => {
        const has = current.choices.includes(id);
        const choices = has ? current.choices.filter((c) => c !== id) : [...current.choices, id];
        const next: SurveyMultiAnswer = { choices };
        if (choices.includes(SURVEY_OTHER_CHOICE)) next.other = current.other ?? "";
        onChange(choices.length ? next : undefined);
      };
      const atLimit = question.maxChoices !== null && current.choices.length >= question.maxChoices;
      const otherSelected = current.choices.includes(SURVEY_OTHER_CHOICE);
      return (
        <div role="group" aria-labelledby={labelledBy} className="space-y-2">
          {question.maxChoices !== null ? (
            <p className="text-[0.8125rem] text-slate-600">
              Zaznacz najwyżej {question.maxChoices}
              {current.choices.length > 0 ? ` · zaznaczono ${current.choices.length}` : ""}
            </p>
          ) : (
            <p className="text-[0.8125rem] text-slate-600">Możesz zaznaczyć kilka.</p>
          )}
          {question.options.map((o) => {
            const selected = current.choices.includes(o.id);
            return (
              <ChoiceTile
                key={o.id}
                selected={selected}
                multi
                disabled={disabled || (!selected && atLimit)}
                onClick={() => toggle(o.id)}
              >
                {o.label || <span className="text-slate-500">(odpowiedź bez treści)</span>}
              </ChoiceTile>
            );
          })}
          {question.allowOther ? (
            <>
              <ChoiceTile
                selected={otherSelected}
                multi
                disabled={disabled || (!otherSelected && atLimit)}
                onClick={() => toggle(SURVEY_OTHER_CHOICE)}
              >
                Inne
              </ChoiceTile>
              {otherSelected ? (
                <Input
                  aria-label="Inna odpowiedź"
                  placeholder="Wpisz swoją odpowiedź"
                  value={current.other ?? ""}
                  maxLength={SURVEY_LIMITS.other}
                  disabled={disabled}
                  state={invalid && !current.other?.trim() ? "error" : "default"}
                  onChange={(e) => onChange({ ...current, other: e.target.value })}
                  autoFocus
                />
              ) : null}
            </>
          ) : null}
        </div>
      );
    }
    case "scale": {
      const values = Array.from({ length: question.scaleMax }, (_, i) => i + 1);
      return (
        <div className="space-y-2">
          <div role="radiogroup" aria-labelledby={labelledBy} className={cn("grid gap-1.5 sm:gap-2", SCALE_COLS[question.scaleMax] ?? "grid-cols-5")}>
            {values.map((n) => {
              const selected = value === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={
                    n === 1 && question.minLabel
                      ? `1 — ${question.minLabel}`
                      : n === question.scaleMax && question.maxLabel
                        ? `${n} — ${question.maxLabel}`
                        : String(n)
                  }
                  disabled={disabled}
                  onClick={() => onChange(selected && !question.required ? undefined : n)}
                  className={cn(
                    "flex h-12 min-w-0 items-center justify-center rounded-md border text-base font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed",
                    selected ? surveyChoiceTileSelectedClass : surveyChoiceTileIdleClass
                  )}
                >
                  {n}
                </button>
              );
            })}
          </div>
          {question.minLabel || question.maxLabel ? (
            <div className="flex justify-between gap-4 text-[0.8125rem] leading-snug text-slate-600">
              <span className="min-w-0 break-words">{question.minLabel ? `1 — ${question.minLabel}` : ""}</span>
              <span className="min-w-0 break-words text-right">
                {question.maxLabel ? `${question.scaleMax} — ${question.maxLabel}` : ""}
              </span>
            </div>
          ) : null}
        </div>
      );
    }
    case "number": {
      const range = surveyNumberRangeText(question);
      return (
        <div className="space-y-1.5">
          <div className="flex max-w-xs items-center gap-2">
            <Input
              aria-labelledby={labelledBy}
              inputMode={question.integerOnly ? "numeric" : "decimal"}
              value={value === undefined ? "" : String(value)}
              disabled={disabled}
              state={invalid ? "error" : "default"}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^\d,.\-]/g, "");
                onChange(raw === "" ? undefined : raw);
              }}
            />
            {question.unit ? <span className="shrink-0 text-[0.9375rem] text-slate-700">{question.unit}</span> : null}
          </div>
          {range || question.integerOnly ? (
            <p className="text-[0.8125rem] text-slate-600">
              {[range ? `Liczba ${range}` : "", question.integerOnly ? "bez części dziesiętnych" : ""].filter(Boolean).join(", ")}
            </p>
          ) : null}
        </div>
      );
    }
    case "text": {
      const max = question.long ? SURVEY_LIMITS.textLong : SURVEY_LIMITS.textShort;
      const text = typeof value === "string" ? value : "";
      return question.long ? (
        <div className="space-y-1">
          <textarea
            aria-labelledby={labelledBy}
            rows={4}
            maxLength={max}
            value={text}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
            className={cn(
              "w-full resize-y rounded-md border bg-card px-3.5 py-2.5 text-base leading-relaxed text-slate-900 shadow-sm transition-[border-color,box-shadow] placeholder:text-slate-400 hover:border-slate-300 focus:outline-none focus:ring-2 disabled:bg-slate-50 sm:text-sm",
              invalid ? "border-red-300 focus:border-red-500 focus:ring-red-500/15" : "border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/20"
            )}
            placeholder="Napisz kilka zdań"
          />
          {text.length > max * 0.8 ? (
            <p className="text-right text-[0.8125rem] tabular-nums text-slate-500">
              {text.length} / {max}
            </p>
          ) : null}
        </div>
      ) : (
        <Input
          aria-labelledby={labelledBy}
          maxLength={max}
          value={text}
          disabled={disabled}
          state={invalid ? "error" : "default"}
          placeholder="Twoja odpowiedź"
          onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        />
      );
    }
  }
}
