import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { SurveyOwnerView, surveyResultsSourceFromParam } from "@/components/surveys/SurveyOwnerView";
import { SURVEYS_PROCUREMENT_PATH } from "@/components/surveys/survey-ui";
import { getSessionUser } from "@/lib/auth";
import { canAccessOperations } from "@/lib/auth-roles";
import { fetchSurveyRow } from "@/lib/data/sales-surveys";
import { pageMetadataFor } from "@/lib/ui/page-metadata";

export const metadata: Metadata = pageMetadataFor("procurementBoard");
export const dynamic = "force-dynamic";

/** Zakupy prowadzą każdą ankietę — także kierowników (odbiorców ankiety kierownika nie zmieniają). */
export default async function ProcurementSurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ opublikowano?: string; zrodlo?: string }>;
}) {
  const [{ id }, { opublikowano, zrodlo }] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user?.role || !canAccessOperations(user.role, user.assignedWorkspaces)) redirect("/login");

  const row = await fetchSurveyRow(id);
  if (!row) notFound();
  return (
    <SurveyOwnerView
      row={row}
      basePath={SURVEYS_PROCUREMENT_PATH}
      justPublished={Boolean(opublikowano)}
      managedGroupIds={null}
      source={surveyResultsSourceFromParam(zrodlo)}
    />
  );
}
