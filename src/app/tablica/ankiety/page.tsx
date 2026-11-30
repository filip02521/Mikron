import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui/Alert";
import { buttonClass } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { IconPlus } from "@/components/icons/StrokeIcons";
import { SalesAccountLinkRequired } from "@/components/sales/SalesAccountLinkRequired";
import { SalesBoardTabs } from "@/components/surveys/SalesBoardTabs";
import { ManagerSurveyList, SalesSurveyList } from "@/components/surveys/SurveyLists";
import { SURVEYS_SALES_PATH } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount, isSalesManager } from "@/lib/auth-roles";
import {
  fetchSurveysForManager,
  fetchSurveysForSales,
  type SalesSurveyListItem,
  type SurveyListItem,
} from "@/lib/data/sales-surveys";
import { DEPARTMENT_BOARD_SALES_PAGE_TITLE } from "@/lib/department-board/copy";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { salesPageShellClass } from "@/lib/ui/ontime-theme";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";

export const metadata: Metadata = pageMetadataFor("tablica");
export const dynamic = "force-dynamic";

export default async function SalesSurveysPage() {
  const user = await getSessionUser();
  if (!user?.role) redirect("/login");
  if (!isSalesAccount(user.role)) {
    // Zakupy i admin oglądają ankiety w swoim widoku (z wynikami na bieżąco).
    redirect(canAccessOperations(user.role, user.assignedWorkspaces) ? "/zakupy/tablica/ankiety" : "/login");
  }
  const manager = isSalesManager(user.role);
  const salesPerson = await resolveSalesPersonForUser(user);
  if (!salesPerson?.id && !manager) {
    return <SalesAccountLinkRequired title="Ankiety" />;
  }

  let items: SalesSurveyListItem[] = [];
  let own: SurveyListItem[] = [];
  let loadError: string | null = null;
  try {
    [items, own] = await Promise.all([
      salesPerson?.id ? fetchSurveysForSales({ salesPersonId: salesPerson.id, profileId: user.id }) : Promise.resolve([]),
      manager ? fetchSurveysForManager(user.id) : Promise.resolve([]),
    ]);
  } catch (e) {
    loadError = userFacingErrorText(e, "Nie udało się wczytać ankiet.");
  }
  const pending = items.filter((s) => s.status === "open" && !s.answeredAt).length;

  return (
    <div className={salesPageShellClass}>
      <div>
        <PageHeader
          title={DEPARTMENT_BOARD_SALES_PAGE_TITLE}
          hint={
            manager
              ? "Ankiety od działu zakupów i kierowników. Własną ankietę wyślesz do swojego zespołu albo do całego działu; po zakończeniu odbiorcy widzą wyniki."
              : "Ankiety od działu zakupów i kierowników. Odpowiedzi możesz zmieniać do zakończenia ankiety, potem widzisz wyniki."
          }
          hintAriaLabel="O ankietach"
          actions={
            manager ? (
              <Link href={`${SURVEYS_SALES_PATH}/nowa`} className={buttonClass("primary", "md", "min-h-11 sm:min-h-10")}>
                <IconPlus size={16} />
                Nowa ankieta
              </Link>
            ) : undefined
          }
        />
        <SalesBoardTabs active="surveys" pendingSurveys={pending} />
      </div>
      {loadError ? <Alert tone="error">{loadError}</Alert> : null}
      {own.length > 0 ? <ManagerSurveyList items={own} /> : null}
      <SalesSurveyList items={items} hideEmpty={own.length > 0} />
    </div>
  );
}
