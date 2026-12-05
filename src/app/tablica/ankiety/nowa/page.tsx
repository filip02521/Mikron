import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { SURVEYS_SALES_PATH } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { isSalesManager } from "@/lib/auth-roles";
import { getManagedGroupIdsForUser } from "@/lib/data/sales-group-access";
import { fetchSurveyEditorContext, surveyLinkSchema } from "@/lib/data/sales-surveys";
import { newSurveyQuestion } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { adminPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("tablica");
export const dynamic = "force-dynamic";

/** Kierownik handlowców: nowa ankieta do swojego zespołu albo całego działu. */
export default async function NewManagerSurveyPage() {
  const user = await getSessionUser();
  if (!user?.role) redirect("/login");
  if (!isSalesManager(user.role)) redirect(SURVEYS_SALES_PATH);
  const managedGroupIds = (await getManagedGroupIdsForUser(user).catch(() => [])) ?? [];
  const { respondentCounts, authorName } = await fetchSurveyEditorContext(
    { created_by: user.id, audience_group_ids: null },
    managedGroupIds
  ).catch(() => ({ respondentCounts: { all: 0, team: null }, authorName: null }));

  const schema = await surveyLinkSchema().catch(() => ({ link: false, results: false }));
  return (
    <div className={adminPageShellClass}>
      <PageHeader
        back={{ href: SURVEYS_SALES_PATH, label: "Ankiety" }}
        title="Nowa ankieta"
        description="Ułóż pytania, wybierz odbiorców i opublikuj. Do publikacji ankietę widzisz tylko Ty i dział zakupów."
      />
      <SurveyEditor
        surveyId={null}
        respondentCounts={respondentCounts}
        audienceChoice
        authorName={authorName ?? "Kierownik"}
        basePath={SURVEYS_SALES_PATH}
        linkAvailable={schema.link}
        linkResultsAvailable={schema.results}
        initial={{
          title: "",
          intro: "",
          anonymous: false,
          deadlineKey: "",
          questions: [newSurveyQuestion("single")],
          audience: respondentCounts.team !== null ? "team" : "all",
        }}
      />
    </div>
  );
}
