"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { IconArrowDown, IconArrowUp, IconChevronDown, IconCopy, IconPlus, IconTrash2, IconX } from "@/components/icons/StrokeIcons";
import { cn } from "@/lib/cn";
import { polishPluralWord } from "@/lib/email/polish-plural";
import { changeSurveyQuestionKind, newSurveyOption, surveyNumberRangeText, type SurveyDraftIssue } from "@/lib/surveys/model";
import {
  SURVEY_KIND_HINT,
  SURVEY_KIND_LABEL,
  SURVEY_LIMITS,
  SURVEY_QUESTION_KINDS,
  type SurveyQuestion,
} from "@/lib/surveys/types";
import { checkboxBrandClass, panelChoiceChipClass, panelChoiceChipIdleClass, panelChoiceChipSelectedClass } from "@/lib/ui/ontime-theme";

const iconButtonClass =
  "inline-flex size-11 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-40 sm:size-9";

function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 text-[0.9375rem] leading-snug text-slate-700 sm:min-h-9">
      <input type="checkbox" className={cn(checkboxBrandClass, "mt-0.5")} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Pole liczby w ustawieniach: tekst w trakcie pisania („2,”), liczba zapisana przy wyjściu z pola. */
function NumberSetting({ value, onCommit }: { value: number | null; onCommit: (value: number | null) => void }) {
  const [text, setText] = useState(value === null ? "" : String(value).replace(".", ","));
  return (
    <Input
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value.replace(/[^\d,.\-]/g, ""))}
      onBlur={() => {
        const n = Number(text.replace(",", "."));
        const next = text.trim() === "" || !Number.isFinite(n) ? null : n;
        setText(next === null ? "" : String(next).replace(".", ","));
        onCommit(next);
      }}
    />
  );
}

/** Skrót ustawień zwiniętego pytania: „5 odpowiedzi + Inne · najwyżej 2 · obowiązkowe”. */
function questionSettingsSummary(q: SurveyQuestion): string {
  const parts: string[] = [];
  if (q.kind === "single" || q.kind === "multi") {
    const filled = q.options.filter((o) => o.label.trim()).length;
    parts.push(`${filled} ${polishPluralWord(filled, "odpowiedź", "odpowiedzi", "odpowiedzi")} do wyboru${q.allowOther ? " + Inne" : ""}`);
    if (q.kind === "multi" && q.maxChoices !== null) parts.push(`najwyżej ${q.maxChoices}`);
  }
  if (q.kind === "yes_no" && q.allowUnsure) parts.push("z „Nie wiem”");
  if (q.kind === "scale") parts.push(`od 1 do ${q.scaleMax}`);
  if (q.kind === "number") {
    const range = surveyNumberRangeText(q);
    parts.push([q.unit ? `liczba w ${q.unit}` : "liczba", range].filter(Boolean).join(", "));
  }
  if (q.kind === "text") parts.push(q.long ? "kilka zdań" : "jedna linia");
  parts.push(q.required ? "obowiązkowe" : "nieobowiązkowe");
  return parts.join(" · ");
}

/** Karta jednego pytania w edytorze: rodzaj, treść, ustawienia odpowiedzi, przesuwanie, kopia, usunięcie. */
export function SurveyQuestionEditor({
  collapsed = false,
  onToggle,
  question,
  index,
  total,
  issues,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
}: {
  /** Zwinięte: jedna linia z treścią i skrótem ustawień; klik rozwija. */
  collapsed?: boolean;
  onToggle?: () => void;
  question: SurveyQuestion;
  index: number;
  total: number;
  issues: SurveyDraftIssue[];
  onChange: (next: SurveyQuestion) => void;
  onMove: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const [focusOptionId, setFocusOptionId] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(Boolean(question.help));
  const set = (patch: Partial<SurveyQuestion>) => onChange({ ...question, ...patch });
  const titleIssue = issues.find((i) => i.field === "questionTitle");
  const otherIssues = issues.filter((i) => i.field !== "questionTitle");
  const isChoice = question.kind === "single" || question.kind === "multi";
  const label = `Pytanie ${index + 1}`;

  function updateOption(id: string, text: string) {
    set({ options: question.options.map((o) => (o.id === id ? { ...o, label: text } : o)) });
  }

  function addOptionAfter(index: number, label = "") {
    if (question.options.length >= SURVEY_LIMITS.options) return;
    const option = newSurveyOption(label);
    const options = [...question.options];
    options.splice(index + 1, 0, option);
    set({ options });
    setFocusOptionId(option.id);
  }

  /** Wklejenie kilku linii = kilka odpowiedzi naraz (np. lista z maila). */
  function pasteOptions(index: number, text: string): boolean {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*[-•*\d.)]+\s+/, "").trim())
      .filter(Boolean);
    if (lines.length < 2) return false;
    const options = [...question.options];
    const current = options[index];
    const room = SURVEY_LIMITS.options - options.length + (current && !current.label ? 1 : 0);
    const added = lines.slice(0, Math.max(0, room)).map((l) => newSurveyOption(l.slice(0, SURVEY_LIMITS.optionLabel)));
    if (current && !current.label) options.splice(index, 1, ...added);
    else options.splice(index + 1, 0, ...added);
    set({ options });
    return true;
  }

  function moveOption(index: number, delta: -1 | 1) {
    const options = [...question.options];
    const target = index + delta;
    if (target < 0 || target >= options.length) return;
    [options[index], options[target]] = [options[target]!, options[index]!];
    set({ options });
  }

  return (
    <section
      aria-label={label}
      className={cn(
        "rounded-[var(--radius-panel)] border bg-[var(--card)] shadow-[var(--shadow-card)]",
        issues.length ? "border-red-300" : "border-slate-200"
      )}
    >
      <header className={cn("flex flex-wrap items-center justify-between gap-x-2 py-1.5 pl-2 pr-2 sm:flex-nowrap sm:pl-3", !collapsed && "border-b border-slate-100")}>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="flex min-h-11 min-w-[min(100%,14rem)] flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:min-w-0 sm:px-3"
        >
          <IconChevronDown size={16} open={!collapsed} className="mt-0.5 shrink-0 text-slate-500" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-900">
              {label}
              <span className="font-normal text-slate-500"> · {SURVEY_KIND_LABEL[question.kind]}</span>
            </span>
            {collapsed ? (
              <>
                <span className="mt-0.5 block break-words text-[0.9375rem] leading-snug text-slate-800">
                  {question.title || <span className="text-slate-500">(pytanie bez treści)</span>}
                </span>
                <span className="mt-0.5 block text-[0.8125rem] text-slate-500">{questionSettingsSummary(question)}</span>
              </>
            ) : null}
          </span>
        </button>
        {/* Na telefonie przyciski schodzą do osobnego rzędu — treść pytania ma całą szerokość. */}
        <div className="flex shrink-0 items-center max-sm:w-full max-sm:justify-end">
          <button type="button" className={iconButtonClass} aria-label={`${label}: przesuń wyżej`} title="Przesuń wyżej" disabled={index === 0} onClick={() => onMove(-1)}>
            <IconArrowUp size={18} />
          </button>
          <button type="button" className={iconButtonClass} aria-label={`${label}: przesuń niżej`} title="Przesuń niżej" disabled={index === total - 1} onClick={() => onMove(1)}>
            <IconArrowDown size={18} />
          </button>
          <button type="button" className={iconButtonClass} aria-label={`${label}: zrób kopię`} title="Zrób kopię pytania" onClick={onDuplicate}>
            <IconCopy size={18} />
          </button>
          <button type="button" className={cn(iconButtonClass, "hover:bg-red-50 hover:text-red-700")} aria-label={`${label}: usuń`} title="Usuń pytanie" onClick={onRemove}>
            <IconTrash2 size={18} />
          </button>
        </div>
      </header>

      {collapsed ? null : (
      <div className="space-y-5 p-5 sm:p-6">
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-600">Rodzaj odpowiedzi</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SURVEY_QUESTION_KINDS.map((kind) => {
              const selected = question.kind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => !selected && onChange(changeSurveyQuestionKind(question, kind))}
                  className={cn(panelChoiceChipClass, "min-h-11 text-sm", selected ? panelChoiceChipSelectedClass : panelChoiceChipIdleClass)}
                >
                  <span className="block font-medium">{SURVEY_KIND_LABEL[kind]}</span>
                  <span className={cn("mt-0.5 block text-[0.75rem] font-normal leading-snug", selected ? "text-indigo-800" : "text-slate-500")}>
                    {SURVEY_KIND_HINT[kind]}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-2">
          <Field label="Treść pytania" error={titleIssue?.message}>
            <Input
              value={question.title}
              maxLength={SURVEY_LIMITS.questionTitle}
              placeholder="np. Czy klienci pytają o nowy klej do protez?"
              state={titleIssue ? "error" : "default"}
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
          {showHelp ? (
            <Field label="Opis pod pytaniem (opcjonalny)">
              <textarea
                rows={2}
                maxLength={SURVEY_LIMITS.questionHelp}
                value={question.help}
                placeholder="np. Chodzi o ostatnie trzy miesiące."
                onChange={(e) => set({ help: e.target.value })}
                className="w-full resize-y rounded-md border border-slate-200 bg-card px-3.5 py-2.5 text-base leading-snug text-slate-900 shadow-sm placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:text-sm"
              />
            </Field>
          ) : (
            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className="min-h-11 text-sm font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900 sm:min-h-8"
            >
              Dodaj opis pod pytaniem
            </button>
          )}
        </div>

        <div className="space-y-3 rounded-lg bg-slate-50 p-4">
          {isChoice ? (
            <>
              <p className="text-xs font-semibold text-slate-600">
                Odpowiedzi do wyboru
                <span className="font-normal text-slate-500"> · Enter dodaje następną, wklejona lista dzieli się na odpowiedzi</span>
              </p>
              <ol className="space-y-2">
                {question.options.map((o, i) => (
                  <li key={o.id} className="flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className={cn(
                        "hidden size-4 shrink-0 border-2 border-slate-300 sm:block",
                        question.kind === "multi" ? "rounded-[0.25rem]" : "rounded-full"
                      )}
                    />
                    <Input
                      aria-label={`Odpowiedź ${i + 1}`}
                      value={o.label}
                      maxLength={SURVEY_LIMITS.optionLabel}
                      placeholder={`Odpowiedź ${i + 1}`}
                      autoFocus={focusOptionId === o.id}
                      className="min-w-0 flex-1"
                      onChange={(e) => updateOption(o.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addOptionAfter(i);
                        }
                      }}
                      onPaste={(e) => {
                        if (pasteOptions(i, e.clipboardData.getData("text"))) e.preventDefault();
                      }}
                    />
                    {/* Na telefonie tylko usuwanie — strzałki zjadały szerokość pola (przestawianie na komputerze). */}
                    <button type="button" className={cn(iconButtonClass, "max-sm:hidden")} aria-label={`Odpowiedź ${i + 1}: wyżej`} disabled={i === 0} onClick={() => moveOption(i, -1)}>
                      <IconArrowUp size={16} />
                    </button>
                    <button type="button" className={cn(iconButtonClass, "max-sm:hidden")} aria-label={`Odpowiedź ${i + 1}: niżej`} disabled={i === question.options.length - 1} onClick={() => moveOption(i, 1)}>
                      <IconArrowDown size={16} />
                    </button>
                    <button
                      type="button"
                      className={cn(iconButtonClass, "hover:bg-red-50 hover:text-red-700")}
                      aria-label={`Usuń odpowiedź ${i + 1}`}
                      onClick={() => set({ options: question.options.filter((x) => x.id !== o.id) })}
                    >
                      <IconX size={16} />
                    </button>
                  </li>
                ))}
              </ol>
              <Button
                variant="secondary"
                size="sm"
                className="min-h-11 sm:min-h-9"
                disabled={question.options.length >= SURVEY_LIMITS.options}
                onClick={() => addOptionAfter(question.options.length - 1)}
              >
                <IconPlus size={16} />
                Dodaj odpowiedź
              </Button>
              <Toggle checked={question.allowOther} onChange={(v) => set({ allowOther: v })}>
                Pole „Inne”: handlowiec może wpisać własną odpowiedź
              </Toggle>
              {question.kind === "multi" ? (
                <label className="flex flex-wrap items-center gap-2 text-[0.9375rem] text-slate-700">
                  Ile można zaznaczyć:
                  <Select
                    className="w-auto min-w-[9rem]"
                    value={question.maxChoices === null ? "" : String(question.maxChoices)}
                    onChange={(e) => set({ maxChoices: e.target.value ? Number(e.target.value) : null })}
                  >
                    <option value="">dowolnie dużo</option>
                    {Array.from({ length: Math.max(1, question.options.length + (question.allowOther ? 1 : 0) - 1) }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        najwyżej {n}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null}
            </>
          ) : null}

          {question.kind === "yes_no" ? (
            <Toggle checked={question.allowUnsure} onChange={(v) => set({ allowUnsure: v })}>
              Trzecia odpowiedź „Nie wiem”
            </Toggle>
          ) : null}

          {question.kind === "scale" ? (
            <div className="space-y-3">
              <label className="flex flex-wrap items-center gap-2 text-[0.9375rem] text-slate-700">
                Ocena od 1 do
                <Select className="w-auto min-w-[5rem]" value={String(question.scaleMax)} onChange={(e) => set({ scaleMax: Number(e.target.value) })}>
                  {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Podpis przy 1 (opcjonalny)">
                  <Input value={question.minLabel} maxLength={60} placeholder="np. Wcale" onChange={(e) => set({ minLabel: e.target.value })} />
                </Field>
                <Field label={`Podpis przy ${question.scaleMax} (opcjonalny)`}>
                  <Input value={question.maxLabel} maxLength={60} placeholder="np. Bardzo często" onChange={(e) => set({ maxLabel: e.target.value })} />
                </Field>
              </div>
            </div>
          ) : null}

          {question.kind === "number" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Jednostka (opcjonalna)">
                  <Input value={question.unit} maxLength={SURVEY_LIMITS.unit} placeholder="np. szt., zł, %" onChange={(e) => set({ unit: e.target.value })} />
                </Field>
                <Field label="Najmniej (opcjonalnie)">
                  <NumberSetting value={question.numberMin} onCommit={(v) => set({ numberMin: v })} />
                </Field>
                <Field label="Najwięcej (opcjonalnie)">
                  <NumberSetting value={question.numberMax} onCommit={(v) => set({ numberMax: v })} />
                </Field>
              </div>
              <Toggle checked={question.integerOnly} onChange={(v) => set({ integerOnly: v })}>
                Tylko liczby całkowite
              </Toggle>
            </div>
          ) : null}

          {question.kind === "text" ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">Długość odpowiedzi</p>
              <SegmentedControl
                ariaLabel="Długość odpowiedzi"
                value={question.long ? "long" : "short"}
                onChange={(v) => set({ long: v === "long" })}
                touchFriendly
                options={[
                  { value: "short", label: "Krótka, jedna linia" },
                  { value: "long", label: "Dłuższa, kilka zdań" },
                ]}
              />
            </div>
          ) : null}

          {otherIssues.map((issue) => (
            <p key={issue.field} role="alert" className="text-sm text-red-700">
              {issue.message}
            </p>
          ))}
        </div>

        <Toggle checked={question.required} onChange={(v) => set({ required: v })}>
          Obowiązkowe: bez odpowiedzi nie da się wysłać ankiety
        </Toggle>
      </div>
      )}
      {collapsed && issues.length ? (
        <p role="alert" className="px-5 pb-3 text-sm text-red-700 sm:px-6">{issues[0]!.message}</p>
      ) : null}
    </section>
  );
}
