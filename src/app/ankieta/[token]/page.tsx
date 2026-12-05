import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { AuthBrandHeader } from "@/components/auth/AuthBrandHeader";
import { BrandMomentLayout } from "@/components/brand/BrandMomentLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { PublicSurveyRespond } from "@/components/surveys/PublicSurveyRespond";
import { surveyDayText, surveyDeadlineText, surveyFromText } from "@/components/surveys/survey-ui";
import { fetchPublicSurveyAnswers, fetchSurveyByPublicToken, fetchSurveyPeople, surveyAuthorName } from "@/lib/data/sales-surveys";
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

  const status = effectiveSurveyStatus(survey);
  if (status !== "open") {
    return (
      <BrandMomentLayout
        title="Ankieta jest zakończona"
        description={`„${survey.title}” zakończyła się ${surveyDayText(surveyEndedAtIso(survey))}. Odpowiedzi nie można już wysłać ani zmienić.`}
      />
    );
  }

  const stored = (await cookies()).get(publicRespondentCookieName(survey.id))?.value;
  const [own, people] = await Promise.all([
    isPublicRespondentKey(stored) ? fetchPublicSurveyAnswers(survey.id, hashPublicRespondentKey(stored)) : null,
    fetchSurveyPeople(),
  ]);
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
        />
      </div>
    </div>
  );
}
