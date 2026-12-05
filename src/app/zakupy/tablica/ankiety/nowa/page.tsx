import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SURVEYS_PROCUREMENT_PATH } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { canAccessOperations } from "@/lib/auth-roles";
import { fetchSurveyEditorContext, surveyLinkSchema } from "@/lib/data/sales-surveys";
import { newSurveyQuestion } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { adminPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("procurementBoard");
export const dynamic = "force-dynamic";

export default async function NewSurveyPage() {
  const user = await getSessionUser();
  if (!user?.role || !canAccessOperations(user.role, user.assignedWorkspaces)) redirect("/login");
  const { respondentCounts } = await fetchSurveyEditorContext({ created_by: user.id, audience_group_ids: null }, null).catch(() => ({
    respondentCounts: { all: 0, team: null },
  }));

  const schema = await surveyLinkSchema().catch(() => ({ link: false, results: false }));
  return (
    <div className={adminPageShellClass}>
      <PageHeader
        back={{ href: SURVEYS_PROCUREMENT_PATH, label: "Ankiety" }}
        title="Nowa ankieta"
        description="Ułóż pytania, sprawdź podgląd i opublikuj. Do publikacji ankietę widzi tylko dział zakupów."
      />
      <SurveyEditor
        surveyId={null}
        respondentCounts={respondentCounts}
        audienceChoice={false}
        authorName={null}
        basePath={SURVEYS_PROCUREMENT_PATH}
        linkAvailable={schema.link}
        linkResultsAvailable={schema.results}
        initial={{ title: "", intro: "", anonymous: false, deadlineKey: "", questions: [newSurveyQuestion("single")] }}
      />
    </div>
  );
}
