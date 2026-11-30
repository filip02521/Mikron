import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui/Alert";
import { buttonClass } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { IconPlus } from "@/components/icons/StrokeIcons";
import { ProcurementBoardSurveyTabs } from "@/components/surveys/ProcurementBoardSurveyTabs";
import { ProcurementSurveyList } from "@/components/surveys/SurveyLists";
import { getSessionUser } from "@/lib/auth";
import { canAccessOperations } from "@/lib/auth-roles";
import { fetchSurveysForProcurement } from "@/lib/data/sales-surveys";
import { DEPARTMENT_BOARD_PROCUREMENT_PAGE_TITLE } from "@/lib/department-board/copy";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { panelPageShellClass } from "@/lib/ui/ontime-theme";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";

export const metadata: Metadata = pageMetadataFor("procurementBoard");
export const dynamic = "force-dynamic";

export default async function ProcurementSurveysPage() {
  const user = await getSessionUser();
  if (!user?.role || !canAccessOperations(user.role, user.assignedWorkspaces)) redirect("/login");

  let data: Awaited<ReturnType<typeof fetchSurveysForProcurement>> = { items: [], respondentCount: 0 };
  let loadError: string | null = null;
  try {
    data = await fetchSurveysForProcurement();
  } catch (e) {
    loadError = userFacingErrorText(e, "Nie udało się wczytać ankiet.");
  }
  const openCount = data.items.filter((s) => s.status === "open").length;

  return (
    <div className={panelPageShellClass}>
      <div>
        <PageHeader
          title={DEPARTMENT_BOARD_PROCUREMENT_PAGE_TITLE}
          hint="Ankiety dla handlowców: pytasz o to, co słyszą od klientów, handlowcy odpowiadają w OnTime, a po zakończeniu wyniki widzą wszyscy."
          hintAriaLabel="O ankietach"
          actions={
            <Link href="/zakupy/tablica/ankiety/nowa" className={buttonClass("primary", "md", "min-h-11 sm:min-h-10")}>
              <IconPlus size={16} />
              Nowa ankieta
            </Link>
          }
        />
        <ProcurementBoardSurveyTabs openSurveys={openCount} />
      </div>
      {loadError ? <Alert tone="error">{loadError}</Alert> : null}
      <ProcurementSurveyList items={data.items} respondentCount={data.respondentCount} />
    </div>
  );
}
