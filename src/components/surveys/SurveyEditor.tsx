"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  actionDeleteSurvey,
  actionPublishSurvey,
  actionSaveSurveyDraft,
} from "@/app/actions/sales-surveys";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Field, Input } from "@/components/ui/Field";
import { FormNoticeMessage } from "@/components/ui/FormNoticeMessage";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Spinner } from "@/components/ui/Spinner";
import { SurveyFillForm } from "@/components/surveys/SurveyFillForm";
import { SurveyQuestionEditor } from "@/components/surveys/SurveyQuestionEditor";
import { surveyPrivacyText, surveyQuestionsText } from "@/components/surveys/survey-ui";
import { usePreviewMutationBlocker } from "@/components/layout/usePreviewMutationBlocker";
import { cn } from "@/lib/cn";
import { polishPluralWord } from "@/lib/email/polish-plural";
import { addDaysToKey, formatAutomatDay } from "@/lib/orders/zd-automat-daily";
import { newSurveyId, newSurveyQuestion, type SurveyDraftIssue } from "@/lib/surveys/model";
import {
  SURVEY_KIND_HINT,
  SURVEY_KIND_LABEL,
  SURVEY_LIMITS,
  SURVEY_QUESTION_KINDS,
  type SurveyDraftInput,
  type SurveyQuestion,
  type SurveyQuestionKind,
} from "@/lib/surveys/types";
import { formatWarsawDateTime, todayDateKeyInWarsaw } from "@/lib/time/warsaw";
import {
  checkboxBrandClass,
  panelChoiceChipClass,
  panelChoiceChipIdleClass,
  panelChoiceChipSelectedClass,
  panelDashedActionClass,
} from "@/lib/ui/ontime-theme";

type Pending = null | "save" | "publish" | "delete";

type Autosave = { state: "idle" | "saving" | "saved" | "error"; at?: string; message?: string };

const AUTOSAVE_DELAY_MS = 1500;

/**
 * Edytor ankiety (szkic): ustawienia, pytania i podgląd tego, co zobaczy handlowiec.
 * Na szerokim ekranie podgląd stoi obok, węziej przełącza go „Edycja / Podgląd”.
 */
export function SurveyEditor({
  surveyId,
  initial,
  respondentCounts,
  audienceChoice,
  authorName,
  basePath,
  linkAvailable = true,
  linkResultsAvailable = true,
}: {
  /** Migracja 221 wgrana — bez niej ankieta jest tylko w OnTime. */
  linkAvailable?: boolean;
  /** Migracja 222 wgrana — przełącznik wyników dla osób z linku. */
  linkResultsAvailable?: boolean;
  surveyId: string | null;
  initial: SurveyDraftInput;
  /** Ilu handlowców dostanie ankietę: cały dział albo zespół autora (null = ankieta nie ma zespołu). */
  respondentCounts: { all: number; team: number | null };
  /** Kierownik w swojej ankiecie wybiera odbiorców; zakupy nie zmieniają odbiorców ankiety kierownika. */
  audienceChoice: boolean;
  /** Kierownik-autor (null = ankieta zakupów) — do zdania o tym, kto zobaczy nazwiska. */
  authorName: string | null;
  /** Lista ankiet, z której przyszedł edytor: `/zakupy/tablica/ankiety` albo `/tablica/ankiety`. */
  basePath: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<SurveyDraftInput>(initial);
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<SurveyDraftIssue[]>([]);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const { readOnly, blockIfReadOnly } = usePreviewMutationBlocker((message) => setNotice({ tone: "error", text: message }));
  const [pending, setPending] = useState<Pending>(null);
  // Id szkicu po pierwszym zapisie (także autozapisie nowej ankiety). Adresu nie podmieniamy:
  // Next traktuje replaceState jak nawigację i przemontowuje edytor (ginie fokus w trakcie pisania).
  const savedIdRef = useRef<string | null>(surveyId);
  const [savedId, setSavedId] = useState<string | null>(surveyId);
  const [autosave, setAutosave] = useState<Autosave>({ state: "idle" });
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  // Długą ankietę widać jako listę zwiniętych pytań; nowa i krótka startuje rozwinięta.
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(initial.questions.length <= 2 ? initial.questions.map((q) => q.id) : [])
  );
  const [confirm, setConfirm] = useState<null | "publish" | "delete">(null);
  const [view, setView] = useState<"edit" | "preview">("edit");
  // Podgląd pokazuje stan formularza od nowa po każdej zmianie pytań (stare odpowiedzi mogłyby nie pasować).
  const previewKey = useMemo(() => JSON.stringify(draft.questions), [draft.questions]);
  // Jak po publikacji: puste odpowiedzi do wyboru znikają.
  const previewQuestions = useMemo(
    () => draft.questions.map((q) => ({ ...q, options: q.options.filter((o) => o.label.trim()) })),
    [draft.questions]
  );

  function rememberSavedId(id: string) {
    if (savedIdRef.current) return;
    savedIdRef.current = id;
    setSavedId(id);
  }

  // Autozapis szkicu chwilę po ostatniej zmianie (bez przeładowania i bez gubienia fokusu).
  useEffect(() => {
    if (!dirty || pending !== null || readOnly || !draft.title.trim()) return;
    const timer = window.setTimeout(async () => {
      const snapshot = draftRef.current;
      setAutosave({ state: "saving" });
      const result = await actionSaveSurveyDraft(savedIdRef.current, snapshot);
      if (!result.ok) {
        setAutosave({ state: "error", message: result.error });
        return;
      }
      if (!savedIdRef.current) {
        savedIdRef.current = result.id;
        setSavedId(result.id);
      }
      if (draftRef.current === snapshot) setDirty(false);
      setAutosave({ state: "saved", at: new Date().toISOString() });
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, pending, readOnly]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const todayKey = todayDateKeyInWarsaw();
  const deadlineChoices = [
    { key: addDaysToKey(todayKey, 7), label: "Za tydzień" },
    { key: addDaysToKey(todayKey, 14), label: "Za 2 tygodnie" },
    { key: "", label: "Bez terminu" },
  ];

  function update(patch: Partial<SurveyDraftInput>) {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setNotice(null);
  }

  function updateQuestions(fn: (questions: SurveyQuestion[]) => SurveyQuestion[]) {
    setDraft((d) => ({ ...d, questions: fn(d.questions) }));
    setDirty(true);
    setNotice(null);
  }

  function addQuestion(kind: SurveyQuestionKind) {
    const question = newSurveyQuestion(kind);
    updateQuestions((qs) => [...qs, question]);
    setExpanded((s) => new Set(s).add(question.id));
  }

  function toggleQuestion(id: string) {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function run(kind: "save" | "publish") {
    if (blockIfReadOnly()) return;
    setPending(kind);
    setNotice(null);
    try {
      const result =
        kind === "save"
          ? await actionSaveSurveyDraft(savedIdRef.current, draft)
          : await actionPublishSurvey(savedIdRef.current, draft);
      if (!result.ok) {
        const found = result.issues ?? [];
        setIssues(found);
        // Pytania z błędem rozwijamy, żeby było widać, co poprawić.
        setExpanded((s) => new Set([...s, ...found.flatMap((x) => (x.questionId ? [x.questionId] : []))]));
        const only = found.length === 1 ? found[0] : null;
        const onlyIndex = only?.questionId ? draft.questions.findIndex((q) => q.id === only.questionId) : -1;
        setNotice({ tone: "error", text: onlyIndex >= 0 ? `Pytanie ${onlyIndex + 1}: ${result.error}` : result.error });
        if (found.length) {
          const first = found[0]!;
          // Po zamknięciu okna fokus wraca na przycisk i przewija stronę — przewijamy dopiero po nim.
          window.setTimeout(() => {
            document
              .getElementById(first.questionId ? `edytor-${first.questionId}` : "edytor-ankieta")
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 120);
        }
        return;
      }
      setIssues([]);
      setDirty(false);
      if (kind === "publish") {
        router.push(`${basePath}/${result.id}?opublikowano=1`);
      } else {
        rememberSavedId(result.id);
        setAutosave({ state: "saved", at: new Date().toISOString() });
        setNotice({ tone: "success", text: "Szkic zapisany. Ankieta trafi do odpowiadających dopiero po publikacji." });
      }
    } finally {
      setPending(null);
      setConfirm(null);
    }
  }

  async function remove() {
    if (!savedIdRef.current || blockIfReadOnly()) return;
    setPending("delete");
    const result = await actionDeleteSurvey(savedIdRef.current);
    setPending(null);
    setConfirm(null);
    if (!result.ok) {
      setNotice({ tone: "error", text: result.error });
      return;
    }
    setDirty(false);
    router.push(basePath);
  }

  const surveyIssues = issues.filter((i) => !i.questionId);
  const titleIssue = surveyIssues.find((i) => i.field === "title");
  const deadlineIssue = surveyIssues.find((i) => i.field === "deadline");
  const questionsIssue = surveyIssues.find((i) => i.field === "questions");
  const deadlineLabel = draft.deadlineKey ? formatAutomatDay(draft.deadlineKey, todayKey) : null;
  const access = draft.access ?? "app";
  const viaApp = access !== "link";
  const forTeam = viaApp && draft.audience === "team" && respondentCounts.team !== null;
  const respondentCount = forTeam ? (respondentCounts.team ?? 0) : respondentCounts.all;
  const handlowcowText = (n: number) => `${n} ${polishPluralWord(n, "handlowca", "handlowców", "handlowców")}`;

  const editor = (
    <div className="space-y-4">
      <Card>
        <div id="edytor-ankieta" className="scroll-mt-24 space-y-5">
          <h2 className="text-base font-semibold text-slate-900">Ustawienia ankiety</h2>
          <Field label="Tytuł" error={titleIssue?.message}>
            <Input
              value={draft.title}
              maxLength={SURVEY_LIMITS.title}
              placeholder="np. O co pytają klienci w grudniu"
              state={titleIssue ? "error" : "default"}
              onChange={(e) => update({ title: e.target.value })}
            />
          </Field>
          <Field label={viaApp ? "Wstęp dla handlowców (opcjonalny)" : "Wstęp (opcjonalny)"} hint="Po co ta ankieta i co zrobicie z wynikami.">
            <textarea
              rows={3}
              maxLength={SURVEY_LIMITS.intro}
              value={draft.intro}
              onChange={(e) => update({ intro: e.target.value })}
              className="w-full resize-y rounded-md border border-slate-200 bg-card px-3.5 py-2.5 text-base leading-snug text-slate-900 shadow-sm placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:text-sm"
              placeholder="np. Planujemy zamówienia na styczeń. Dwie minuty, pięć pytań."
            />
          </Field>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Kto odpowiada</p>
            <SegmentedControl
              ariaLabel="Kto odpowiada na ankietę"
              value={access}
              onChange={(v) => update({ access: v })}
              disabled={!linkAvailable}
              touchFriendly
              options={[
                { value: "app", label: "Handlowcy w OnTime" },
                { value: "app_link", label: "OnTime i link" },
                { value: "link", label: "Tylko link" },
              ]}
            />
            <p className="text-[0.8125rem] leading-snug text-slate-600">
              {!linkAvailable
                ? "Ankieta trafi do handlowców na Tablicę i do „Moje”. Link dla osób spoza OnTime zadziała po uruchomieniu migracji 221."
                : access === "app"
                ? "Ankieta trafi do handlowców na Tablicę i do „Moje”."
                : access === "app_link"
                  ? "Handlowcy dostaną ją w OnTime, a link (np. na Slacka) otworzy każdy, także bez konta. Link dostaniesz po publikacji."
                  : "Nikt nie dostanie jej w OnTime. Odpowie każdy, kto otworzy link, także bez konta. Link dostaniesz po publikacji."}
            </p>
            {access !== "app" && linkResultsAvailable ? (
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1 text-[0.9375rem] leading-snug text-slate-700 sm:min-h-9">
                <input
                  type="checkbox"
                  className={cn(checkboxBrandClass, "mt-0.5")}
                  checked={draft.linkResults === true}
                  onChange={(e) => update({ linkResults: e.target.checked })}
                />
                <span>Pokaż osobom z linkiem wyniki zbiorcze po zakończeniu (bez nazwisk)</span>
              </label>
            ) : null}
          </div>

          {audienceChoice && viaApp ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">Którzy handlowcy</p>
              {respondentCounts.team !== null ? (
                <>
                  <SegmentedControl
                    ariaLabel="Do kogo trafi ankieta"
                    value={forTeam ? "team" : "all"}
                    onChange={(v) => update({ audience: v })}
                    touchFriendly
                    options={[
                      { value: "team", label: `Mój zespół (${respondentCounts.team})` },
                      { value: "all", label: `Cały dział (${respondentCounts.all})` },
                    ]}
                  />
                  <p className="text-[0.8125rem] leading-snug text-slate-600">
                    {forTeam
                      ? "Tylko handlowcy z grup, którymi kierujesz. Inni nie zobaczą ankiety ani wyników."
                      : "Wszyscy handlowcy, jak w ankietach działu zakupów."}
                  </p>
                </>
              ) : (
                <p className="text-[0.8125rem] leading-snug text-slate-600">
                  Cały dział handlowy ({handlowcowText(respondentCounts.all)}). Nie kierujesz żadną grupą, więc nie wyślesz ankiety tylko do zespołu.
                </p>
              )}
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Ostatni dzień na odpowiedzi</p>
            <div className="flex flex-wrap items-center gap-2">
              {deadlineChoices.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  aria-pressed={draft.deadlineKey === c.key}
                  onClick={() => update({ deadlineKey: c.key })}
                  className={cn(panelChoiceChipClass, "min-h-11 text-sm sm:min-h-9", draft.deadlineKey === c.key ? panelChoiceChipSelectedClass : panelChoiceChipIdleClass)}
                >
                  {c.label}
                </button>
              ))}
              <Input
                type="date"
                aria-label="Ostatni dzień na odpowiedzi"
                className="w-auto min-w-[10rem]"
                min={todayKey}
                value={draft.deadlineKey}
                state={deadlineIssue ? "error" : "default"}
                onChange={(e) => update({ deadlineKey: e.target.value })}
              />
            </div>
            <p className={cn("text-[0.8125rem] leading-snug", deadlineIssue ? "text-red-700" : "text-slate-600")}>
              {deadlineIssue?.message ??
                (deadlineLabel
                  ? `Odpowiedzi do końca dnia: ${deadlineLabel}. Potem ankieta zamyka się sama${viaApp ? ` i ${forTeam ? "handlowcy z zespołu widzą" : "wszyscy handlowcy widzą"} wyniki` : ""}.`
                  : `Bez terminu: ankietę zakończysz ręcznie${viaApp ? `, wtedy ${forTeam ? "handlowcy z zespołu zobaczą" : "wszyscy handlowcy zobaczą"} wyniki` : ""}.`)}
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Kto zobaczy, kto co odpowiedział</p>
            <SegmentedControl
              ariaLabel="Imienna czy anonimowa"
              value={draft.anonymous ? "anon" : "named"}
              onChange={(v) => update({ anonymous: v === "anon" })}
              touchFriendly
              options={[
                { value: "named", label: "Imienna" },
                { value: "anon", label: "Anonimowa" },
              ]}
            />
            <p className="text-[0.8125rem] leading-snug text-slate-600">
              {viaApp ? surveyPrivacyText(draft.anonymous, "owner", authorName) : surveyPrivacyText(draft.anonymous, "public", authorName)}
            </p>
          </div>
        </div>
      </Card>

      {draft.questions.length > 2 ? (
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-sm font-semibold text-slate-900">Pytania: {draft.questions.length}</p>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() =>
              setExpanded(expanded.size > 0 ? new Set() : new Set(draft.questions.map((q) => q.id)))
            }
          >
            {expanded.size > 0 ? "Zwiń wszystkie" : "Rozwiń wszystkie"}
          </Button>
        </div>
      ) : null}

      {draft.questions.map((q, i) => (
        <div key={q.id} id={`edytor-${q.id}`} className="scroll-mt-24">
          <SurveyQuestionEditor
            collapsed={!expanded.has(q.id)}
            onToggle={() => toggleQuestion(q.id)}
            question={q}
            index={i}
            total={draft.questions.length}
            issues={issues.filter((x) => x.questionId === q.id)}
            onChange={(next) => updateQuestions((qs) => qs.map((x) => (x.id === q.id ? next : x)))}
            onMove={(delta) =>
              updateQuestions((qs) => {
                const next = [...qs];
                const j = i + delta;
                if (j < 0 || j >= next.length) return qs;
                [next[i], next[j]] = [next[j]!, next[i]!];
                return next;
              })
            }
            onDuplicate={() => {
              const copy = { ...q, id: newSurveyId(), options: q.options.map((o) => ({ ...o, id: newSurveyId() })) };
              updateQuestions((qs) => {
                const next = [...qs];
                next.splice(i + 1, 0, copy);
                return next;
              });
              setExpanded((s) => new Set(s).add(copy.id));
            }}
            onRemove={() => updateQuestions((qs) => qs.filter((x) => x.id !== q.id))}
          />
        </div>
      ))}

      <section aria-label="Dodaj pytanie" className={cn("space-y-3 rounded-[var(--radius-panel)] p-4", questionsIssue ? "border border-red-300 bg-red-50/40" : "")}>
        <p className="text-sm font-semibold text-slate-900">
          {draft.questions.length === 0 ? "Dodaj pierwsze pytanie" : "Dodaj pytanie"}
        </p>
        {questionsIssue ? <p className="text-sm text-red-700">{questionsIssue.message}</p> : null}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SURVEY_QUESTION_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={draft.questions.length >= SURVEY_LIMITS.questions}
              onClick={() => addQuestion(kind)}
              className={cn(panelDashedActionClass, "min-h-14 text-left")}
            >
              <span className="block">+ {SURVEY_KIND_LABEL[kind]}</span>
              <span className="mt-0.5 block text-[0.75rem] font-normal text-indigo-800/80">{SURVEY_KIND_HINT[kind]}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );

  const preview = (
    <div className="space-y-3">
      <div className="rounded-md bg-slate-100 px-3.5 py-2.5 text-[0.8125rem] leading-snug text-slate-700">
        {viaApp ? "Podgląd: tak handlowiec zobaczy ankietę." : "Podgląd: tak zobaczy ankietę osoba z linku."} Możesz klikać odpowiedzi, nic się nie zapisze.
      </div>
      <div>
        <p className="mb-3 break-words text-lg font-semibold leading-tight text-slate-900">
          {draft.title || <span className="text-slate-500">(bez tytułu)</span>}
        </p>
        <SurveyFillForm
          key={previewKey}
          intro={draft.intro}
          anonymous={draft.anonymous}
          authorName={authorName}
          privacyText={viaApp ? undefined : surveyPrivacyText(draft.anonymous, "public", authorName)}
          questions={previewQuestions}
          mode="preview"
          submitLabel="Wyślij odpowiedzi"
        />
      </div>
    </div>
  );

  const publishLabel =
    access === "link"
      ? "Opublikuj i utwórz link"
      : `Opublikuj dla ${handlowcowText(respondentCount)}${access === "app_link" ? " i link" : ""}`;
  const publishWhere =
    access === "link"
      ? "Dostaniesz link do wklejenia np. na Slacku — odpowie każdy, kto go otworzy, także bez konta."
      : `Ankieta trafi do ${handlowcowText(respondentCount)}${forTeam ? " z Twojego zespołu" : ""} na Tablicę i do „Moje”.${
          access === "app_link" ? " Dostaniesz też link dla osób spoza OnTime." : ""
        }`;

  return (
    <div className="space-y-4">
      <div className="xl:hidden">
        <SegmentedControl
          ariaLabel="Edycja albo podgląd"
          value={view}
          onChange={setView}
          touchFriendly
          options={[
            { value: "edit", label: "Edycja" },
            { value: "preview", label: viaApp ? "Podgląd dla handlowca" : "Podgląd" },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className={cn(view === "preview" && "max-xl:hidden")}>{editor}</div>
        <aside
          aria-label={viaApp ? "Podgląd dla handlowca" : "Podgląd"}
          className={cn("xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:self-start xl:overflow-y-auto xl:pb-4", view === "edit" && "max-xl:hidden")}
        >
          {preview}
        </aside>
      </div>

      <Card className="space-y-4">
        <div className="space-y-1">
          <p className="text-[0.9375rem] font-semibold text-slate-900">
            {draft.questions.length === 0 ? "Ankieta nie ma jeszcze pytań" : `Ankieta ma ${surveyQuestionsText(draft.questions.length)}`}
          </p>
          <p className="text-[0.8125rem] leading-relaxed text-slate-600">
            Szkic widzisz tylko Ty i dział zakupów. {publishWhere} Po publikacji pytań nie da się już zmienić.
          </p>
        </div>
        <p className={cn("text-[0.8125rem]", autosave.state === "error" ? "text-red-700" : "text-slate-600")} role="status">
          {autosave.state === "saving"
            ? "Zapisuję szkic…"
            : autosave.state === "error"
              ? `Autozapis nie przeszedł: ${autosave.message ?? "spróbuj „Zapisz szkic”."}`
              : !draft.title.trim()
                ? "Szkic zapisze się sam, gdy wpiszesz tytuł."
                : autosave.at
                  ? `Szkic zapisany o ${formatWarsawDateTime(autosave.at).slice(-5)}. Zmiany zapisują się same.`
                  : savedId
                    ? "Zmiany zapisują się same."
                    : "Szkic zapisze się sam po pierwszej zmianie."}
        </p>
        {notice ? <FormNoticeMessage message={notice} /> : null}
        {issues.length > 1 && notice?.tone !== "error" ? (
          <Alert tone="error">Popraw miejsca zaznaczone na czerwono.</Alert>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          {savedId ? (
            <Button variant="ghost" className="min-h-11 text-red-700 hover:bg-red-50 hover:text-red-800 sm:min-h-10" disabled={pending !== null} onClick={() => setConfirm("delete")}>
              Usuń szkic
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="secondary" className="min-h-11 sm:min-h-10" disabled={pending !== null || autosave.state === "saving"} onClick={() => void run("save")}>
              {pending === "save" ? <Spinner size="sm" /> : null}
              {pending === "save" ? "Zapisuję…" : "Zapisz szkic"}
            </Button>
            <Button className="min-h-11 sm:min-h-10" disabled={pending !== null || autosave.state === "saving"} onClick={() => setConfirm("publish")}>
              {publishLabel}
            </Button>
          </div>
        </div>
      </Card>

      <ConfirmDialog
        open={confirm === "publish"}
        title="Opublikować ankietę?"
        summary={`${draft.title || "Ankieta bez tytułu"} · ${surveyQuestionsText(draft.questions.length)}`}
        summaryTone="neutral"
        message={`${publishWhere} ${
          deadlineLabel ? `Odpowiedzi do końca dnia: ${deadlineLabel}.` : "Bez terminu: zakończysz ją ręcznie."
        } Po publikacji pytań nie można zmienić. Po zakończeniu wyniki zobaczą ${
          viaApp ? `${forTeam ? "handlowcy z zespołu" : "wszyscy handlowcy"} i dział zakupów` : "tylko prowadzący ankietę i dział zakupów"
        }.`}
        confirmLabel="Opublikuj"
        pending={pending === "publish"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void run("publish")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title="Usunąć szkic ankiety?"
        message="Szkic zniknie razem z pytaniami. Tego nie da się cofnąć."
        confirmLabel="Usuń szkic"
        danger
        pending={pending === "delete"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
