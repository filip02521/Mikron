import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { SurveyEditor } from "@/components/surveys/SurveyEditor";
import { getSessionUser } from "@/lib/auth";
import { canAccessOperations } from "@/lib/auth-roles";
import { fetchSurveyRespondents } from "@/lib/data/sales-surveys";
import { newSurveyQuestion } from "@/lib/surveys/model";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { adminPageShellClass } from "@/lib/ui/ontime-theme";

export const metadata: Metadata = pageMetadataFor("procurementBoard");
export const dynamic = "force-dynamic";

export default async function NewSurveyPage() {
  const user = await getSessionUser();
  if (!user?.role || !canAccessOperations(user.role, user.assignedWorkspaces)) redirect("/login");
  const respondents = await fetchSurveyRespondents().catch(() => []);

  return (
    <div className={adminPageShellClass}>
      <PageHeader
        back={{ href: "/zakupy/tablica/ankiety", label: "Ankiety" }}
        title="Nowa ankieta"
        description="Ułóż pytania, sprawdź podgląd i opublikuj. Do publikacji ankietę widzi tylko dział zakupów."
      />
      <SurveyEditor
        surveyId={null}
        respondentCount={respondents.length}
        initial={{ title: "", intro: "", anonymous: false, deadlineKey: "", questions: [newSurveyQuestion("single")] }}
      />
    </div>
  );
}
