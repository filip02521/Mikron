import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AuthBrandHeader } from "@/components/auth/AuthBrandHeader";
import { BrandMomentLayout } from "@/components/brand/BrandMomentLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { PublicSurveyRespond } from "@/components/surveys/PublicSurveyRespond";
import { OwnAnswersList } from "@/components/surveys/SalesSurveyRespond";
import { SurveyResults } from "@/components/surveys/SurveyResults";
import { Card } from "@/components/ui/Card";
import { SURVEYS_SALES_PATH, surveyDayText, surveyDeadlineText, surveyFromText } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { isSalesAccount } from "@/lib/auth-roles";
import {
  fetchPublicSurveyAnswers,
  fetchSurveyByPublicToken,
  fetchSurveyPeople,
  fetchSurveyResults,
  isSurveyForSalesViewer,
  surveyAuthorName,
} from "@/lib/data/sales-surveys";
import { effectiveSurveyStatus, surveyEndedAtIso } from "@/lib/surveys/model";
import { hashPublicRespondentKey, isPublicRespondentKey, publicRespondentCookieName } from "@/lib/surveys/public-link";

export const dynamic = "force-dynamic";

// Link krąży po Slacku: nie do wyszukiwarek, tytuł bez nazwy ankiety w podglądzie linku,
// a token z adresu nie wychodzi w nagłówku Referer do innych stron.
export const metadata: Metadata = { title: "Ankieta", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Ankieta przez link — bez logowania (proxy nie chroni `/ankieta/*`, AppShell daje lekki układ).
 * Szkic, nieznany albo wyłączony link → „Ten link nie działa”.
 */
export default async function PublicSurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const survey = await fetchSurveyByPublicToken(token);
  if (!survey || survey.status === "draft") notFound();

  // Handlowiec zalogowany w OnTime, do którego ankieta i tak trafia, odpowiada u siebie — bez drugiej odpowiedzi z linku.
  const user = await getSessionUser().catch(() => null);
  if (user?.role && isSalesAccount(user.role) && !survey.link_only) {
    const salesPerson = await resolveSalesPersonForUser(user).catch(() => null);
    if (salesPerson?.id && (await isSurveyForSalesViewer(survey, { salesPersonId: salesPerson.id, profileId: user.id }))) {
      redirect(`${SURVEYS_SALES_PATH}/${survey.id}`);
    }
  }

  const status = effectiveSurveyStatus(survey);
  const stored = (await cookies()).get(publicRespondentCookieName(survey.id))?.value;
  const own = isPublicRespondentKey(stored) ? await fetchPublicSurveyAnswers(survey.id, hashPublicRespondentKey(stored)) : null;

  if (status !== "open") {
    const ended = `„${survey.title}” zakończyła się ${surveyDayText(surveyEndedAtIso(survey))}. Odpowiedzi nie można już wysłać ani zmienić.`;
    const results = survey.link_results ? await fetchSurveyResults(survey.id, { kind: "public" }) : null;
    if (!results) return <BrandMomentLayout title="Ankieta jest zakończona" description={ended} />;
    return (
      <div className="min-h-dvh overflow-x-hidden bg-[var(--background)] px-4 py-6 sm:px-6 sm:py-10">
        <div className="mx-auto w-full max-w-2xl space-y-4">
          <AuthBrandHeader className="mb-6" />
          <PageHeader title={survey.title} description={`Wyniki · ${ended}`} />
          <SurveyResults
            title={survey.title}
            questions={survey.questions}
            summary={results.summary}
            responses={[]}
            responseCount={results.responseCount}
            linkResponseCount={results.linkResponseCount}
            respondentCount={results.respondentCount}
            missing={null}
            showsNames={false}
            anonymous={survey.anonymous}
            authorName={results.authorName}
            viewer="public"
          />
          {own ? (
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Twoje odpowiedzi</h2>
              <OwnAnswersList questions={survey.questions} answers={own.answers} />
            </Card>
          ) : null}
        </div>
      </div>
    );
  }

  const people = await fetchSurveyPeople();
  const authorName = surveyAuthorName(survey, people);
  const deadline = surveyDeadlineText(survey.closes_at);
  const from = surveyFromText(authorName);

  return (
    <div className="min-h-dvh overflow-x-hidden bg-[var(--background)] px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl">
        <AuthBrandHeader className="mb-6" />
        <PageHeader
          title={survey.title}
          description={`${from.charAt(0).toUpperCase()}${from.slice(1)} · ${deadline ? `odpowiedzi ${deadline}` : "bez terminu"}`}
        />
        <PublicSurveyRespond
          token={token}
          intro={survey.intro}
          anonymous={survey.anonymous}
          authorName={authorName}
          questions={survey.questions}
          ownAnswers={own?.answers ?? null}
          ownName={own?.name ?? null}
          deadlineText={deadline}
          resultsAfterClose={survey.link_results}
        />
      </div>
    </div>
  );
}
