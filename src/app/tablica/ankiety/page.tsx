import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/PageHeader";
import { SalesAccountLinkRequired } from "@/components/sales/SalesAccountLinkRequired";
import { SalesBoardTabs } from "@/components/surveys/SalesBoardTabs";
import { SalesSurveyList } from "@/components/surveys/SurveyLists";
import { getSessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import { canAccessOperations, isSalesAccount } from "@/lib/auth-roles";
import { fetchSurveysForSales, type SalesSurveyListItem } from "@/lib/data/sales-surveys";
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
  const salesPerson = await resolveSalesPersonForUser(user);
  if (!salesPerson?.id) {
    return <SalesAccountLinkRequired title="Ankiety" />;
  }

  let items: SalesSurveyListItem[] = [];
  let loadError: string | null = null;
  try {
    items = await fetchSurveysForSales(salesPerson.id);
  } catch (e) {
    loadError = userFacingErrorText(e, "Nie udało się wczytać ankiet.");
  }
  const pending = items.filter((s) => s.status === "open" && !s.answeredAt).length;

  return (
    <div className={salesPageShellClass}>
      <div>
        <PageHeader
          title={DEPARTMENT_BOARD_SALES_PAGE_TITLE}
          hint="Ankiety od działu zakupów. Odpowiedzi możesz zmieniać do zakończenia ankiety, potem wszyscy widzą wyniki."
          hintAriaLabel="O ankietach"
        />
        <SalesBoardTabs active="surveys" pendingSurveys={pending} />
      </div>
      {loadError ? <Alert tone="error">{loadError}</Alert> : null}
      <SalesSurveyList items={items} />
    </div>
  );
}
