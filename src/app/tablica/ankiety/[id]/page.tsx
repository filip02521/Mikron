import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { SalesAccountLinkRequired } from "@/components/sales/SalesAccountLinkRequired";
import { OwnAnswersList, SalesSurveyRespond } from "@/components/surveys/SalesSurveyRespond";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { surveyDayText, surveyDeadlineText } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount } from "@/lib/auth-roles";
import { fetchOwnSurveyAnswers, fetchSurveyResults, fetchSurveyRow } from "@/lib/data/sales-surveys";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { salesPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("tablica");
export const dynamic = "force-dynamic";

export default async function SalesSurveyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user?.role) redirect("/login");
  if (!isSalesAccount(user.role)) {
    redirect(canAccessOperations(user.role, user.assignedWorkspaces) ? `/zakupy/tablica/ankiety/${id}` : "/login");
  }
  const salesPerson = await resolveSalesPersonForUser(user);
  if (!salesPerson?.id) {
    return <SalesAccountLinkRequired title="Ankieta" />;
  }

  const row = await fetchSurveyRow(id);
  if (!row || row.status === "draft") notFound();
  const status = effectiveSurveyStatus(row);
  const own = await fetchOwnSurveyAnswers(row.id, salesPerson.id);
  const back = { href: "/tablica/ankiety", label: "Ankiety" };

  if (status === "open") {
    const deadline = surveyDeadlineText(row.closes_at);
    return (
      <div className={salesPageShellClass}>
        <PageHeader
          back={back}
          title={row.title}
          description={`Od działu zakupów · ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}`}
        />
        <SalesSurveyRespond
          surveyId={row.id}
          intro={row.intro}
          anonymous={row.anonymous}
          questions={row.questions}
          ownAnswers={own?.answers ?? null}
          deadlineText={deadline}
        />
      </div>
    );
  }

  const results = await fetchSurveyResults(row.id, { kind: "sales", salesPersonId: salesPerson.id });
  if (!results) notFound();
  const closedLine = `Zakończona ${surveyDayText(surveyEndedAtIso(row))}`;

  return (
    <div className={salesPageShellClass}>
      <PageHeader back={back} title={row.title} description="Wyniki ankiety działu zakupów" />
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
        respondentCount={results.respondentCount}
        missing={null}
        showsNames={false}
        anonymous={row.anonymous}
        statusLine={closedLine}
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
