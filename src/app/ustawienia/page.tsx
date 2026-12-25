import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { NotificationSettingsSection } from "@/components/settings/NotificationSettingsSection";
import { AutoRefreshSettingsSection } from "@/components/settings/AutoRefreshSettingsSection";
import { AppearanceSettingsSection } from "@/components/settings/AppearanceSettingsSection";
import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";
import { GmailSettingsSection } from "@/components/settings/GmailSettingsSection";
import { FirmaSettingsSection } from "@/components/settings/FirmaSettingsSection";
import { SalesOnboardingSettingsSection } from "@/components/settings/SalesOnboardingSettingsSection";
import { canAccessZdEstimate, gmailConnectPurposeFor, isAdmin, isSalesAccount } from "@/lib/auth-roles";
import { fetchFirmaWriterForSettings } from "@/lib/data/firma-writer-setting";
import { firmaTokenHash } from "@/lib/services/firma-auth";
import { getGmailOAuthConfig } from "@/lib/google/gmail";
import { getEmailSignature, getGmailConnection } from "@/lib/google/gmail-connections";
import { shadowGmails } from "@/lib/sales/zk-from-mail/shadow";
import { salesWorkspaceShellClass } from "@/lib/ui/ontime-theme";
import { pageMetadata } from "@/lib/ui/page-metadata";

export const metadata = pageMetadata("Ustawienia", "Zarządzaj powiadomieniami i preferencjami.");

export const dynamic = "force-dynamic";

export default async function UstawieniaPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // Zakupy: wysyłka i odczyt; handlowiec: tylko odczyt (ZK z maila).
  const gmailPurpose = gmailConnectPurposeFor(user.role, user.assignedWorkspaces);
  const showGmail = gmailPurpose != null && getGmailOAuthConfig() != null;
  // Błąd bazy (np. niepełna migracja 172) wyłącza kartę Gmaila, nie całe ustawienia.
  const gmailData = showGmail
    ? await Promise.all([getGmailConnection(user.id), getEmailSignature(user.id)]).catch((e: unknown) => {
        console.error("[ustawienia] gmail", e);
        return null;
      })
    : null;
  const [gmail, signature] = gmailData ?? [null, ""];
  const gmailUnavailable = showGmail && !gmailData;
  const admin = isAdmin(user.role);
  const firma =
    firmaTokenHash() && (admin || canAccessZdEstimate(user.role, user.assignedWorkspaces))
      ? await fetchFirmaWriterForSettings().catch((e: unknown) => {
          console.error("[ustawienia] firma AI", e);
          return undefined;
        })
      : undefined;

  return (
    <div className={salesWorkspaceShellClass}>
      <SettingsWorkspace
        title="Ustawienia"
        description="Zarządzaj powiadomieniami i preferencjami."
      >
        <NotificationSettingsSection role={user.role} />

        <AutoRefreshSettingsSection role={user.role} />

        {showGmail ? <GmailSettingsSection
            connectedEmail={gmail?.email ?? null}
            canReadReplies={gmail?.canReadReplies ?? false}
            signature={signature}
            unavailable={gmailUnavailable}
            purpose={gmailPurpose ?? "send"}
            shadowLearning={Boolean(gmail?.email && shadowGmails().includes(gmail.email.toLowerCase()))}
          /> : null}

        {firma !== undefined ? <FirmaSettingsSection
            mine={firma?.id === user.id}
            otherEmail={firma && firma.id !== user.id ? firma.email : null}
            canTakeOver={admin}
          /> : null}

        <AppearanceSettingsSection uniformBackground={user.uniformBackground} fontScale={user.fontScale} theme={user.theme} />

        {isSalesAccount(user.role) && user.salesPersonId ? <SalesOnboardingSettingsSection /> : null}
      </SettingsWorkspace>
    </div>
  );
}
