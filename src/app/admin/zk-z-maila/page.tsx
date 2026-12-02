import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AdminSecondaryShell } from "@/components/admin/AdminSecondaryShell";
import { ZkMailShadowReport } from "@/components/admin/ZkMailShadowReport";
import { Alert } from "@/components/ui/Alert";
import { getSessionUser } from "@/lib/auth";
import { logDevPageError } from "@/lib/dev/log-page-error";
import { buildShadowReport } from "@/lib/sales/zk-from-mail/shadow-report";
import { fetchShadowReportData, type ShadowReportData } from "@/lib/sales/zk-from-mail/shadow-report-db";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { userFacingErrorText } from "@/lib/ui/user-facing-error";

export const metadata: Metadata = pageMetadataFor("adminZkMailShadow");
export const dynamic = "force-dynamic";

export default async function AdminZkMailShadowPage() {
  const session = await getSessionUser();
  if (!session || session.role !== "admin") redirect("/podsumowanie");

  let data: ShadowReportData | null = null;
  let loadError: string | null = null;
  try {
    data = await fetchShadowReportData();
  } catch (error) {
    loadError = userFacingErrorText(error, "Nie udało się wczytać raportu. Odśwież stronę za chwilę.");
    logDevPageError("admin/zk-z-maila/page", error);
  }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });

  return (
    <AdminSecondaryShell
      title="ZK z maila: nauka w cieniu"
      description="OnTime czyta maile handlowców z pilotażu, porównuje swoje propozycje z ZK, które wystawili, i uczy się na różnicach. Tu widać, czy jest gotowy na pilot z ekranem."
    >
      {loadError ? <Alert tone="error">{loadError}</Alert> : null}
      {data?.state === "brak_tabel" ? (
        <Alert tone="warning" title="Brak tabel trybu cienia">
          Wgraj migrację 217 w Administracja → Migracje bazy danych, potem odśwież tę stronę.
        </Alert>
      ) : null}
      {data?.state === "ok" ? (
        <ZkMailShadowReport report={buildShadowReport(data.rows, today)} pilots={data.pilots} lastRun={data.lastRun} learned={data.learned} skipped={data.skipped} today={today} />
      ) : null}
    </AdminSecondaryShell>
  );
}
