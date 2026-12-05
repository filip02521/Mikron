import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SurveyAsSalesPreview } from "@/components/surveys/SurveyAsSalesPreview";
import Link from "next/link";
import { SurveyLinkCard } from "@/components/surveys/SurveyLinkCard";
import { SurveyLiveRefresh } from "@/components/surveys/SurveyLiveRefresh";
import { SurveyManagePanel } from "@/components/surveys/SurveyManagePanel";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { surveyDayText, surveyDeadlineText } from "@/components/surveys/survey-ui";
import {
  fetchSurveyEditorContext,
  fetchSurveyResults,
  surveyLinkSchema,
  type SalesSurveyRow,
  type SurveyResultsSource,
} from "@/lib/data/sales-surveys";
import { cn } from "@/lib/cn";
import { audienceChoiceOf, surveyAccessOf } from "@/lib/surveys/access";
import { publicSurveyPath } from "@/lib/surveys/public-link";
import { resolveAppUrl } from "@/lib/env/resolve-app-url.server";
import { surveyDeadlineKeyFromClosesAt, surveyEndedAtIso } from "@/lib/surveys/model";
import {
  adminPageShellClass,
  panelChoiceChipClass,
  panelChoiceChipIdleClass,
  panelChoiceChipSelectedClass,
  panelPageShellClass,
} from "@/lib/ui/ontime-theme";

const SOURCE_LABEL: Record<SurveyResultsSource, string> = {
  all: "Wszyscy",
  sales: "Handlowcy w OnTime",
  link: "Osoby z linku",
};

/** `?zrodlo=` z adresu → filtr wyników (nieznana wartość = wszyscy). */
export function surveyResultsSourceFromParam(value: string | undefined): SurveyResultsSource {
  return value === "link" ? "link" : value === "handlowcy" ? "sales" : "all";
}

/** Filtr wyników po źródle — w adresie, żeby przetrwał odświeżenie i dało się go podesłać. */
function SourceFilter({ basePath, surveyId, source }: { basePath: string; surveyId: string; source: SurveyResultsSource }) {
  return (
    <nav aria-label="Czyje odpowiedzi pokazać" className="flex flex-wrap items-center gap-2">
      <span className="text-[0.8125rem] font-semibold text-slate-600">Wyniki:</span>
      {(Object.keys(SOURCE_LABEL) as SurveyResultsSource[]).map((key) => (
        <Link
          key={key}
          href={key === "all" ? `${basePath}/${surveyId}` : `${basePath}/${surveyId}?zrodlo=${key === "sales" ? "handlowcy" : "link"}`}
          aria-current={source === key ? "page" : undefined}
          scroll={false}
          className={cn(
            panelChoiceChipClass,
            "inline-flex min-h-11 items-center text-sm sm:min-h-9",
            source === key ? panelChoiceChipSelectedClass : panelChoiceChipIdleClass
          )}
        >
          {SOURCE_LABEL[key]}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Ankieta oczami prowadzącego (zakupy albo kierownik-autor — uprawnienie sprawdza strona):
 * szkic = edytor, opublikowana = zarządzanie, podgląd i wyniki na bieżąco.
 * `managedGroupIds` podaje tylko kierownik-autor: wtedy edytor pozwala wybrać „Mój zespół / Cały dział”.
 */
export async function SurveyOwnerView({
  row,
  basePath,
  justPublished,
  managedGroupIds,
  source = "all",
}: {
  /** Filtr wyników z `?zrodlo=` (działa przy ankiecie dla handlowców i osób z linkiem). */
  source?: SurveyResultsSource;
  row: SalesSurveyRow;
  basePath: string;
  justPublished: boolean;
  managedGroupIds: string[] | null;
}) {
  const back = { href: basePath, label: "Ankiety" };
  const forTeam = audienceChoiceOf(row) === "team";
  const schema = await surveyLinkSchema().catch(() => ({ link: false, results: false }));

  if (row.status === "draft") {
    const { respondentCounts, authorName } = await fetchSurveyEditorContext(row, managedGroupIds).catch(() => ({
      respondentCounts: { all: 0, team: null },
      authorName: null,
    }));
    const audienceChoice = managedGroupIds !== null;
    return (
      <div className={adminPageShellClass}>
        <PageHeader
          back={back}
          title={row.title || "Szkic ankiety"}
          description={
            audienceChoice || !authorName
              ? "Szkic widzisz tylko Ty i dział zakupów. Po publikacji ankieta trafi do handlowców."
              : `Szkic kierownika: ${authorName}, ${forTeam ? "do zespołu" : "do całego działu"}. Po publikacji trafi do handlowców.`
          }
        />
        <SurveyEditor
          surveyId={row.id}
          respondentCounts={respondentCounts}
          audienceChoice={audienceChoice}
          authorName={authorName}
          basePath={basePath}
          initial={{
            title: row.title,
            intro: row.intro,
            anonymous: row.anonymous,
            deadlineKey: surveyDeadlineKeyFromClosesAt(row.closes_at),
            questions: row.questions,
            // Kierownik bez grup nie ma wyboru „Mój zespół” — szkic zapisuje się jako cały dział.
            audience: managedGroupIds !== null && managedGroupIds.length === 0 ? "all" : audienceChoiceOf(row),
            access: surveyAccessOf(row),
            linkResults: row.link_results,
          }}
          linkAvailable={schema.link}
          linkResultsAvailable={schema.results}
        />
      </div>
    );
  }

  // Filtr ma sens tylko, gdy odpowiadają i handlowcy w OnTime, i osoby z linku.
  const filterable = Boolean(row.public_token) && !row.link_only;
  const activeSource: SurveyResultsSource = filterable ? source : "all";
  const [results, appUrl] = await Promise.all([
    fetchSurveyResults(row.id, { kind: "owner" }, new Date(), { source: activeSource }),
    resolveAppUrl(),
  ]);
  if (!results) notFound();
  const publicUrl = row.public_token ? `${appUrl}${publicSurveyPath(row.public_token)}` : null;
  const deadline = surveyDeadlineText(row.closes_at);
  const isOpen = results.status === "open";
  const who = forTeam ? "handlowcy z zespołu" : "wszyscy handlowcy";
  const resultsAfter = row.link_only ? "" : ` ${forTeam ? "Handlowcy z zespołu" : "Handlowcy"} zobaczą wyniki po zakończeniu.`;
  const statusSentence = isOpen
    ? `Trwa, ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}.${resultsAfter}`
    : `Zakończona ${surveyDayText(surveyEndedAtIso(row))}.${row.link_only ? "" : ` Wyniki widzą ${who}.`}`;

  return (
    <div className={panelPageShellClass}>
      <PageHeader
        back={back}
        title={row.title}
        description={
          managedGroupIds !== null
            ? `Twoja ankieta, ${forTeam ? "do zespołu" : "do całego działu"}`
            : results.authorName
              ? `Ankieta kierownika: ${results.authorName}, ${forTeam ? "do zespołu" : "do całego działu"}`
              : undefined
        }
      />
      {justPublished && isOpen ? (
        <Alert tone="success" title="Ankieta opublikowana">
          {row.link_only
            ? "Skopiuj link poniżej i wyślij go np. na Slacku. Odpowiedzi pojawią się niżej na bieżąco."
            : `${forTeam ? "Handlowcy z zespołu" : "Handlowcy"} widzą ją na Tablicy i w „Moje”.${publicUrl ? " Link dla osób spoza OnTime jest poniżej." : ""} Odpowiedzi pojawią się niżej na bieżąco.`}
        </Alert>
      ) : null}
      <SurveyManagePanel
        surveyId={row.id}
        basePath={basePath}
        forTeam={forTeam}
        linkOnly={row.link_only}
        statusSentence={statusSentence}
        canChangeDeadline={row.status === "open"}
        endedByDeadline={!isOpen && row.status === "open"}
        canClose={isOpen}
        deadlineKey={surveyDeadlineKeyFromClosesAt(row.closes_at)}
        responseCount={results.totals.all}
      />
      <SurveyLinkCard
        // Po zakończeniu ankiety stary komunikat karty („Link gotowy”) znika.
        key={isOpen ? "open" : "closed"}
        surveyId={row.id}
        publicUrl={publicUrl}
        linkOnly={row.link_only}
        isOpen={isOpen}
        title={row.title}
        deadlineText={deadline}
        linkResults={row.link_results}
        linkResultsAvailable={schema.results}
        linkResponseCount={results.totals.link}
        linkAvailable={schema.link}
      />
      <SurveyAsSalesPreview
        intro={row.intro}
        anonymous={row.anonymous}
        questions={row.questions}
        authorName={results.authorName}
        linkOnly={row.link_only}
      />
      {isOpen ? <SurveyLiveRefresh /> : null}
      {filterable ? <SourceFilter basePath={basePath} surveyId={row.id} source={activeSource} /> : null}
      <SurveyResults
        surveyId={row.id}
        title={row.title}
        questions={row.questions}
        summary={results.summary}
        responses={results.responses}
        responseCount={results.responseCount}
        linkResponseCount={results.linkResponseCount}
        respondentCount={results.respondentCount}
        missing={results.missing}
        showsNames={results.showsNames}
        anonymous={row.anonymous}
        authorName={results.authorName}
      />
    </div>
  );
}
