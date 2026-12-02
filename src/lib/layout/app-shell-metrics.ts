import { resolvePreviewSalesPerson } from "@/lib/auth/resolve-preview-sales-person";
import {
  shouldApplyAdminSalesPreviewHeader,
  type AdminPanelContext,
} from "@/lib/auth/admin-panel-context";
import type { SessionUser } from "@/lib/auth";
import { resolveSalesPersonForUser } from "@/lib/auth/sales-person";
import {
  canAccessOperations,
  canAccessServicePanel,
  canAccessTeethPanel,
  canAccessWarehouse,
  isAdmin,
  isSalesAccount,
} from "@/lib/auth-roles";
import { canAccessOperationsNotepad, departmentsForRole } from "@/lib/operations/notepad-department";
import {
  countDeliveryQueue,
  countInformacjaQueue,
} from "@/lib/data/queries";
import { fetchOperationsDailyPanelMetrics } from "@/lib/orders/operations-daily-panel-version";
import { fetchSalesShellMetrics } from "@/lib/orders/sales-shell-metrics";
import {
  fetchPinnedActiveAnnouncements,
} from "@/lib/data/department-board";
import { countOpenSalesBugReports } from "@/lib/data/sales-bug-reports";
import { countPendingSurveysForSales } from "@/lib/data/sales-surveys";
import type { ProcurementWorkspace } from "@/lib/auth/procurement-workspace";
import type { UserRole, Workspace } from "@/types/database";
import {
  EMPTY_APP_SHELL_METRICS,
  type AppShellMetrics,
} from "@/lib/layout/app-shell-metrics-types";
import { resolveUserAssignmentLabel } from "@/lib/layout/user-assignment-label";

export type AppShellMetricsInput = {
  realRole: UserRole | null;
  role: UserRole | null;
  session: SessionUser;
  panelContext: AdminPanelContext | null;
  adminPanelPreview: AdminPanelContext | null;
  showSalesOnboarding: boolean;
  previewHeaderId: string | null;
  procurementWorkspace?: ProcurementWorkspace | null;
  workspaces?: Workspace[];
};

export async function fetchAppShellMetrics(
  input: AppShellMetricsInput
): Promise<AppShellMetrics> {
  const {
    realRole,
    role,
    session,
    panelContext,
    adminPanelPreview,
    showSalesOnboarding,
    previewHeaderId,
    procurementWorkspace = null,
    workspaces = [],
  } = input;

  const showOperationsBadges =
    Boolean(role && canAccessOperations(role, workspaces)) &&
    (procurementWorkspace === "dostawy" ||
      (procurementWorkspace == null && role !== "zakupy_zeby"));
  const showTeethBadges =
    Boolean(role && canAccessTeethPanel(role, workspaces)) &&
    (procurementWorkspace === "zeby" ||
      (procurementWorkspace == null && role === "zakupy_zeby"));

  let navBadges = { ...EMPTY_APP_SHELL_METRICS.navBadges };
  let salesActivityVersion: string | null = null;
  let operationsDailyPanelVersion: string | null = null;
  let teethPanelVersion: string | null = null;
  let salesPersonName: string | null = null;
  let headerSalesPersonId: string | null = null;
  let salesBoardAttention = null as AppShellMetrics["salesBoardAttention"];
  let salesInboxSnapshot = null as AppShellMetrics["salesInboxSnapshot"];
  let operationsPinnedAnnouncements = EMPTY_APP_SHELL_METRICS.operationsPinnedAnnouncements;

  if (showOperationsBadges) {
    try {
      const mailRole = role === "admin" || role === "zakupy";
      const [metrics, pinnedAnnouncements, supplierMail, customsDhl, rolReports] = await Promise.all([
        fetchOperationsDailyPanelMetrics(),
        fetchPinnedActiveAnnouncements().catch(() => []),
        mailRole ? import("@/lib/supplier-mail/data").then((m) => m.countSupplierMailNeedsAction(session.id)) : undefined,
        mailRole
          ? Promise.all([
              import("@/lib/customs/dhl-data").then((m) => m.countDhlShipmentsNeedingReply()),
              import("@/lib/supplier-mail/data").then((m) => m.countCustomsMailNeedsAction()),
            ]).then(([dhl, agencies]) => dhl + agencies)
          : undefined,
        mailRole
          ? Promise.all([import("@/lib/rol/data"), import("@/lib/time/warsaw")])
              .then(([rol, t]) => rol.countRolNeedsAction(t.warsawNowParts().dateKey))
              .catch(() => undefined)
          : undefined,
      ]);
      navBadges = {
        ...navBadges,
        weryfikacja: metrics.verificationCount,
        nowe: metrics.navBadge,
        departmentBoardQuestions: metrics.openBoardQuestionsCount,
        ...(mailRole ? { supplierMail, customsDhl, rolReports } : {}),
      };
      operationsDailyPanelVersion = metrics.version;
      operationsPinnedAnnouncements = pinnedAnnouncements;
    } catch {
      /* badge opcjonalny */
    }
  }

  let serviceHelpdesk: AppShellMetrics["serviceHelpdesk"] = null;
  if (role && canAccessServicePanel(role)) {
    try {
      const [{ countOverdueLoaners }, { warsawNowParts }] = await Promise.all([
        import("@/lib/data/service-loaners"),
        import("@/lib/time/warsaw"),
      ]);
      navBadges = { ...navBadges, serviceOverdueLoaners: await countOverdueLoaners(warsawNowParts().dateKey) };
    } catch {
      /* badge opcjonalny */
    }
    try {
      const { getMikranConnection } = await import("@/lib/mikran-shop/connection");
      const c = await getMikranConnection();
      serviceHelpdesk = c ? { connectedAt: c.connectedAt, connectedByEmail: c.connectedByEmail } : null;
    } catch {
      /* brak migracji 214 — pas serwisu nie pokaże stanu połączenia */
    }
  }

  if (showTeethBadges) {
    try {
      const { countTeethQueue, countTeethVerificationQueue, fetchTeethQueueVersion } = await import("@/lib/data/teeth-queue");
      const { fetchTeethWarehouseStatus } = await import("@/lib/data/teeth-warehouse-status");
      const [teethCount, teethVerificationCount, teethVersion, warehouseStatus, openBoardQuestionsCount] =
        await Promise.all([
          countTeethQueue(),
          countTeethVerificationQueue(),
          fetchTeethQueueVersion(),
          fetchTeethWarehouseStatus().catch(() => null),
          import("@/lib/data/department-board").then((m) =>
            m.countOpenDepartmentBoardQuestions().catch(() => 0)
          ),
        ]);
      navBadges = {
        ...navBadges,
        teethQueue: teethCount,
        teethVerification: teethVerificationCount,
        teethReceivePending: warehouseStatus?.summary.activeCount ?? 0,
        departmentBoardQuestions: openBoardQuestionsCount,
      };
      teethPanelVersion = teethVersion;
    } catch {
      /* badge opcjonalny */
    }
  }

  if (role && canAccessWarehouse(role, workspaces)) {
    try {
      const [realizacjaCount, informacjaCount] = await Promise.all([
        countDeliveryQueue(),
        countInformacjaQueue().catch(() => 0),
      ]);
      navBadges = {
        ...navBadges,
        realizacja: realizacjaCount + informacjaCount,
      };
    } catch {
      /* badge opcjonalny */
    }
  }

  if (realRole && isAdmin(realRole)) {
    try {
      const previewId = shouldApplyAdminSalesPreviewHeader(panelContext, previewHeaderId)
        ? previewHeaderId
        : null;
      if (previewId) {
        const preview = await resolvePreviewSalesPerson(previewId, session);
        if (preview) {
          salesPersonName = preview.name;
          headerSalesPersonId = preview.id;
          const metrics = await fetchSalesShellMetrics(preview.id, null);
          salesActivityVersion = metrics.activityVersion;
          navBadges = {
            ...navBadges,
            salesMoje: metrics.dayStartNavCount,
            salesZkDue: metrics.zkNavBadge,
            salesNotesDue: metrics.notesNavBadge,
            salesTablica: 0,
          };
        }
      } else if (!adminPanelPreview) {
        const own = await resolveSalesPersonForUser(session);
        if (own) {
          salesPersonName = own.name;
          headerSalesPersonId = own.id;
        }
      }
    } catch {
      /* opcjonalny podgląd */
    }
  }

  if (
    role &&
    isSalesAccount(role) &&
    !salesPersonName &&
    !adminPanelPreview
  ) {
    try {
      const salesPerson = await resolveSalesPersonForUser(session);
      if (salesPerson) {
        salesPersonName = salesPerson.name;
        headerSalesPersonId = salesPerson.id;
        if (showSalesOnboarding) {
          navBadges = {
            ...navBadges,
            salesMoje: 0,
            salesZkDue: 0,
            salesNotesDue: 0,
            salesTablica: 0,
          };
        } else {
          const [metrics, pendingSurveys] = await Promise.all([
            fetchSalesShellMetrics(salesPerson.id, session.id),
            countPendingSurveysForSales({ salesPersonId: salesPerson.id, profileId: session.id }).catch(() => 0),
          ]);
          salesActivityVersion = metrics.activityVersion;
          salesBoardAttention = metrics.boardAttention;
          salesInboxSnapshot = metrics.inboxSnapshot;
          navBadges = {
            ...navBadges,
            salesMoje: metrics.dayStartNavCount,
            salesZkDue: metrics.zkNavBadge,
            salesNotesDue: metrics.notesNavBadge,
            salesTablica: metrics.boardNavBadge,
            salesSurveys: pendingSurveys,
          };
        }
      }
    } catch {
      salesActivityVersion = null;
    }
  }

  if (role && session.id && canAccessOperationsNotepad(role, workspaces)) {
    try {
      const { countOperationsNotepadBadge } = await import("@/lib/data/operations-notepad");
      const count = await countOperationsNotepadBadge(
        session.id,
        departmentsForRole(role, workspaces)
      );
      navBadges = { ...navBadges, operationsNotatki: count };
    } catch {
      /* empty */
    }
  }

  if (realRole && isAdmin(realRole)) {
    try {
      const openReports = await countOpenSalesBugReports();
      navBadges = { ...navBadges, adminBugReports: openReports };
    } catch {
      /* empty */
    }
  }

  let userAssignmentLabel: string | null = null;
  try {
    userAssignmentLabel = await resolveUserAssignmentLabel({
      role: realRole ?? role,
      session,
      salesPersonId: headerSalesPersonId,
    });
  } catch {
    /* opcjonalny opis konta */
  }

  return {
    navBadges,
    salesActivityVersion,
    operationsDailyPanelVersion,
    teethPanelVersion,
    salesPersonName,
    userAssignmentLabel,
    salesBoardAttention,
    salesInboxSnapshot,
    operationsPinnedAnnouncements,
    serviceHelpdesk,
    ready: true,
  };
}
