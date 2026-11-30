import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SurveyAsSalesPreview } from "@/components/surveys/SurveyAsSalesPreview";
import { SurveyManagePanel } from "@/components/surveys/SurveyManagePanel";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { surveyDayText, surveyDeadlineText } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { canAccessOperations } from "@/lib/auth-roles";
import { fetchSurveyRespondents, fetchSurveyResults, fetchSurveyRow } from "@/lib/data/sales-surveys";
import { surveyDeadlineKeyFromClosesAt, surveyEndedAtIso } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { adminPageShellClass, panelPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("procurementBoard");
export const dynamic = "force-dynamic";

export default async function ProcurementSurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ opublikowano?: string }>;
}) {
  const [{ id }, { opublikowano }] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user?.role || !canAccessOperations(user.role, user.assignedWorkspaces)) redirect("/login");

  const row = await fetchSurveyRow(id);
  if (!row) notFound();

  if (row.status === "draft") {
    const respondents = await fetchSurveyRespondents().catch(() => []);
    return (
      <div className={adminPageShellClass}>
        <PageHeader
          back={{ href: "/zakupy/tablica/ankiety", label: "Ankiety" }}
          title={row.title || "Szkic ankiety"}
          description="Szkic widzi tylko dział zakupów. Po publikacji ankieta trafi do handlowców."
        />
        <SurveyEditor
          surveyId={row.id}
          respondentCount={respondents.length}
          initial={{
            title: row.title,
            intro: row.intro,
            anonymous: row.anonymous,
            deadlineKey: surveyDeadlineKeyFromClosesAt(row.closes_at),
            questions: row.questions,
          }}
        />
      </div>
    );
  }

  const results = await fetchSurveyResults(id, { kind: "procurement" });
  if (!results) notFound();
  const deadline = surveyDeadlineText(row.closes_at);
  const isOpen = results.status === "open";
  const closedAt = surveyEndedAtIso(row);
  const statusSentence = isOpen
    ? `Trwa, ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}. Handlowcy zobaczą wyniki po zakończeniu.`
    : `Zakończona ${surveyDayText(closedAt)}. Wyniki widzą wszyscy handlowcy.`;

  return (
    <div className={panelPageShellClass}>
      <PageHeader back={{ href: "/zakupy/tablica/ankiety", label: "Ankiety" }} title={row.title} />
      {opublikowano && isOpen ? (
        <Alert tone="success" title="Ankieta opublikowana">
          Handlowcy widzą ją na Tablicy i w „Moje”. Odpowiedzi pojawią się poniżej na bieżąco.
        </Alert>
      ) : null}
      <SurveyManagePanel
        surveyId={row.id}
        statusSentence={statusSentence}
        canChangeDeadline={row.status === "open"}
        endedByDeadline={!isOpen && row.status === "open"}
        canClose={isOpen}
        deadlineKey={surveyDeadlineKeyFromClosesAt(row.closes_at)}
        responseCount={results.responseCount}
      />
      <SurveyAsSalesPreview intro={row.intro} anonymous={row.anonymous} questions={row.questions} />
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
      />
    </div>
  );
}
