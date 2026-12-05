import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { SalesAccountLinkRequired } from "@/components/sales/SalesAccountLinkRequired";
import { OwnAnswersList, SalesSurveyRespond } from "@/components/surveys/SalesSurveyRespond";
import { SurveyOwnerView, surveyResultsSourceFromParam } from "@/components/surveys/SurveyOwnerView";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { SURVEYS_SALES_PATH, surveyDayText, surveyDeadlineText, surveyFromText } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount, isSalesManager } from "@/lib/auth-roles";
import { getManagedGroupIdsForUser } from "@/lib/data/sales-group-access";
import {
  fetchOwnSurveyAnswers,
  fetchSurveyPeople,
  fetchSurveyResults,
  fetchSurveyRow,
  isSurveyForSalesViewer,
  surveyAuthorName,
} from "@/lib/data/sales-surveys";
import { canManageSurvey } from "@/lib/surveys/access";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { salesPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("tablica");
export const dynamic = "force-dynamic";

export default async function SalesSurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ opublikowano?: string; zrodlo?: string }>;
}) {
  const [{ id }, { opublikowano, zrodlo }] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user?.role) redirect("/login");
  if (!isSalesAccount(user.role)) {
    redirect(canAccessOperations(user.role, user.assignedWorkspaces) ? `/zakupy/tablica/ankiety/${id}` : "/login");
  }

  const row = await fetchSurveyRow(id);
  if (!row) notFound();

  // Kierownik we własnej ankiecie: edytor szkicu albo zarządzanie i wyniki na bieżąco.
  if (isSalesManager(user.role) && canManageSurvey({ profileId: user.id, kind: "manager" }, row)) {
    const managedGroupIds = (await getManagedGroupIdsForUser(user).catch(() => [])) ?? [];
    return (
      <SurveyOwnerView
        row={row}
        basePath={SURVEYS_SALES_PATH}
        justPublished={Boolean(opublikowano)}
        managedGroupIds={managedGroupIds}
        source={surveyResultsSourceFromParam(zrodlo)}
      />
    );
  }

  const salesPerson = await resolveSalesPersonForUser(user);
  if (!salesPerson?.id) {
    return <SalesAccountLinkRequired title="Ankieta" />;
  }
  const viewer = { salesPersonId: salesPerson.id, profileId: user.id };
  if (row.status === "draft" || !(await isSurveyForSalesViewer(row, viewer))) notFound();

  const status = effectiveSurveyStatus(row);
  const back = { href: SURVEYS_SALES_PATH, label: "Ankiety" };

  if (status === "open") {
    const [own, people] = await Promise.all([fetchOwnSurveyAnswers(row.id, salesPerson.id), fetchSurveyPeople()]);
    const authorName = surveyAuthorName(row, people);
    const deadline = surveyDeadlineText(row.closes_at);
    const from = surveyFromText(authorName);
    return (
      <div className={salesPageShellClass}>
        <PageHeader
          back={back}
          title={row.title}
          description={`${from.charAt(0).toUpperCase()}${from.slice(1)} · ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}`}
        />
        <SalesSurveyRespond
          surveyId={row.id}
          intro={row.intro}
          anonymous={row.anonymous}
          authorName={authorName}
          questions={row.questions}
          ownAnswers={own?.answers ?? null}
          deadlineText={deadline}
        />
      </div>
    );
  }

  const [own, results] = await Promise.all([
    fetchOwnSurveyAnswers(row.id, salesPerson.id),
    fetchSurveyResults(row.id, { kind: "sales", ...viewer }),
  ]);
  if (!results) notFound();
  const closedLine = `Zakończona ${surveyDayText(surveyEndedAtIso(row))}`;

  return (
    <div className={salesPageShellClass}>
      <PageHeader back={back} title={row.title} description={`Wyniki ankiety · ${surveyFromText(results.authorName)}`} />
      {row.intro ? (
        <Card>
          <p className="whitespace-pre-line break-words text-[0.9375rem] leading-relaxed text-slate-700">{row.intro}</p>
        </Card>
      ) : null}
      <SurveyResults
        title={row.title}
        questions={row.questions}
        summary={results.summary}
        responses={results.responses}
        responseCount={results.responseCount}
        linkResponseCount={results.linkResponseCount}
        respondentCount={results.respondentCount}
        missing={null}
        showsNames={false}
        anonymous={row.anonymous}
        statusLine={closedLine}
        authorName={results.authorName}
      />
      <Card className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Twoje odpowiedzi</h2>
        {own ? (
          <OwnAnswersList questions={row.questions} answers={own.answers} />
        ) : (
          <p className="text-[0.9375rem] text-slate-600">Ankieta zakończyła się bez Twojej odpowiedzi.</p>
        )}
      </Card>
    </div>
  );
}
