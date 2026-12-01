import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SurveyAsSalesPreview } from "@/components/surveys/SurveyAsSalesPreview";
import { SurveyManagePanel } from "@/components/surveys/SurveyManagePanel";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { surveyDayText, surveyDeadlineText } from "@/components/surveys/survey-ui";
import { fetchSurveyEditorContext, fetchSurveyResults, type SalesSurveyRow } from "@/lib/data/sales-surveys";
import { audienceChoiceOf } from "@/lib/surveys/access";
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
          }}
        />
      </div>
    );
  }

  const results = await fetchSurveyResults(row.id, { kind: "owner" });
  if (!results) notFound();
  const deadline = surveyDeadlineText(row.closes_at);
  const isOpen = results.status === "open";
  const who = forTeam ? "handlowcy z zespołu" : "wszyscy handlowcy";
  const statusSentence = isOpen
    ? `Trwa, ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}. ${forTeam ? "Handlowcy z zespołu" : "Handlowcy"} zobaczą wyniki po zakończeniu.`
    : `Zakończona ${surveyDayText(surveyEndedAtIso(row))}. Wyniki widzą ${who}.`;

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
          {forTeam ? "Handlowcy z zespołu" : "Handlowcy"} widzą ją na Tablicy i w „Moje”. Odpowiedzi pojawią się poniżej na bieżąco.
        </Alert>
      ) : null}
      <SurveyManagePanel
        surveyId={row.id}
        basePath={basePath}
        forTeam={forTeam}
        statusSentence={statusSentence}
        canChangeDeadline={row.status === "open"}
        endedByDeadline={!isOpen && row.status === "open"}
        canClose={isOpen}
        deadlineKey={surveyDeadlineKeyFromClosesAt(row.closes_at)}
        responseCount={results.responseCount}
      />
      <SurveyAsSalesPreview intro={row.intro} anonymous={row.anonymous} questions={row.questions} authorName={results.authorName} />
      <SurveyResults
        title={row.title}
        questions={row.questions}
        summary={results.summary}
        responses={results.responses}
        responseCount={results.responseCount}
        respondentCount={results.respondentCount}
        missing={results.missing}
        showsNames={results.showsNames}
        anonymous={row.anonymous}
        authorName={results.authorName}
      />
    </div>
  );
}
