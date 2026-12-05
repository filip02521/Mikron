import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SurveyAsSalesPreview } from "@/components/surveys/SurveyAsSalesPreview";
import { SurveyLinkCard } from "@/components/surveys/SurveyLinkCard";
import { SurveyManagePanel } from "@/components/surveys/SurveyManagePanel";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { surveyDayText, surveyDeadlineText } from "@/components/surveys/survey-ui";
import { fetchSurveyEditorContext, fetchSurveyResults, type SalesSurveyRow } from "@/lib/data/sales-surveys";
import { audienceChoiceOf, surveyAccessOf } from "@/lib/surveys/access";
import { publicSurveyPath } from "@/lib/surveys/public-link";
import { resolveAppUrl } from "@/lib/env/resolve-app-url.server";
import { surveyDeadlineKeyFromClosesAt, surveyEndedAtIso } from "@/lib/surveys/model";
import { adminPageShellClass, panelPageShellClass } from "@/lib/ui/ontime-theme";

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
}: {
  row: SalesSurveyRow;
  basePath: string;
  justPublished: boolean;
  managedGroupIds: string[] | null;
}) {
  const back = { href: basePath, label: "Ankiety" };
  const forTeam = audienceChoiceOf(row) === "team";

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
          }}
        />
      </div>
    );
  }

  const [results, appUrl] = await Promise.all([fetchSurveyResults(row.id, { kind: "owner" }), resolveAppUrl()]);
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
        responseCount={results.responseCount}
      />
      <SurveyLinkCard
        // Po zakończeniu ankiety stary komunikat karty („Link gotowy”) znika.
        key={isOpen ? "open" : "closed"}
        surveyId={row.id}
        publicUrl={publicUrl}
        linkOnly={row.link_only}
        isOpen={isOpen}
      />
      <SurveyAsSalesPreview
        intro={row.intro}
        anonymous={row.anonymous}
        questions={row.questions}
        authorName={results.authorName}
        linkOnly={row.link_only}
      />
      <SurveyResults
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
