import { cache } from "react";
import { actingUserId } from "@/lib/auth/acting-user";
import { fetchOwnProfileForSession, fetchProfileByUserId, type ProfileRow } from "@/lib/auth/profile";
import { assertPasswordChangeCompleted } from "@/lib/auth/must-change-password-guard";
import {
  assertAdminNotInReadOnlyPanelPreview,
  assertAdminPanelAllowsOperationsMutations,
  assertAdminPanelAllowsTeethPanelMutations,
  assertAdminPanelAllowsWarehouseMutations,
} from "@/lib/auth/guard-admin-panel-preview";
import {
  canAccessOperations,
  canAccessTeethPanel,
  canAccessServicePanel,
  isSerwis,
  canAccessWarehouse,
  canAccessZdEstimate,
  canManageSalesTeam,
  canManageSuppliers,
  isAdmin,
  isSalesAccount,
} from "@/lib/auth-roles";
import type { UserRole, Workspace } from "@/types/database";

type AuthIntent = "read" | "mutate";

import type { FontScale } from "./auth/profile";
import type { ThemePreference } from "@/lib/auth/theme";

/** Stały komunikat — klasyfikowany jako session → redirect na /login. */
export const SESSION_REQUIRED_ERROR = "Brak sesji - zaloguj się ponownie.";

export interface SessionUser {
  id: string;
  email: string;
  role: UserRole;
  salesPersonId: string | null;
  mustChangePassword: boolean;
  salesOnboardingCompletedAt: string | null;
  assignedWorkspaces: Workspace[];
  uniformBackground: boolean;
  fontScale: FontScale;
  theme: ThemePreference;
}

const toSessionUser = (profile: ProfileRow & { id: string }): SessionUser => {
  return {
    id: profile.id,
    email: profile.email ?? "",
    role: profile.role,
    salesPersonId: profile.sales_person_id,
    mustChangePassword: profile.must_change_password,
    salesOnboardingCompletedAt: profile.sales_onboarding_completed_at,
    assignedWorkspaces: profile.assigned_workspaces,
    uniformBackground: profile.uniform_background,
    fontScale: profile.font_scale,
    theme: profile.theme,
  };
};

const loadSessionUser = cache(async (): Promise<SessionUser | null> => {
  const profile = await fetchOwnProfileForSession();
  return profile && toSessionUser(profile);
});

/**
 * Sesja bieżącego żądania — React cache() deduplikuje layout + page w jednym renderze RSC.
 * Zakres = jedno żądanie. Nie czytaj sesji ponownie po zmianie profilu w tym samym żądaniu
 * (wynik może być sprzed zmiany) — użyj wartości zwróconej przez mutację.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const acting = actingUserId();
  if (!acting) return loadSessionUser();
  const profile = await fetchProfileByUserId(acting);
  return profile && toSessionUser({ ...profile, id: acting });
}

async function requireLoggedInUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new Error(SESSION_REQUIRED_ERROR);
  }
  return user;
}

export async function requireSalesTeamManagement(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canManageSalesTeam(user.role)) {
    throw new Error("Brak uprawnień do zarządzania zespołem handlowców");
  }
  if (intent === "mutate") {
    await assertAdminNotInReadOnlyPanelPreview(user);
  }
  return user;
}

export async function requireSalesAccount(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!isSalesAccount(user.role)) {
    throw new Error("Brak uprawnień handlowca");
  }
  if (intent === "mutate") {
    await assertAdminNotInReadOnlyPanelPreview(user);
  }
  return user;
}

export async function requireSalesAccountOrTeamManagement(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!isSalesAccount(user.role) && !canManageSalesTeam(user.role)) {
    throw new Error("Brak uprawnień");
  }
  if (intent === "mutate") {
    await assertAdminNotInReadOnlyPanelPreview(user);
  }
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!isAdmin(user.role)) {
    throw new Error("Brak uprawnień administratora");
  }
  return user;
}

/** Administracja z mutacją — blokada w trybie podglądu innego panelu. */
export async function requireAdminForMutation(): Promise<SessionUser> {
  const user = await requireAdmin();
  await assertAdminNotInReadOnlyPanelPreview(user);
  return user;
}

export async function requireAdminOrSalesTeamManagement(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!isAdmin(user.role) && !canManageSalesTeam(user.role)) {
    throw new Error("Brak uprawnień");
  }
  if (intent === "mutate") {
    await assertAdminNotInReadOnlyPanelPreview(user);
  }
  return user;
}

/** Operacje: panel dzienny, kolejka, harmonogramy (admin + zakupy). */
export async function requireOperations(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canAccessOperations(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień do operacji zakupowych");
  }
  if (intent === "mutate") {
    await assertAdminPanelAllowsOperationsMutations(user);
  }
  return user;
}

/**
 * Kreator ZD / Przygotuj ZD — operacje dostaw (admin + zakupy + obszar dostawy).
 * Mutacje dozwolone w cookie panelu `admin` lub `zakupy` (jak pozostałe operacje).
 * Nazwa historyczna — wcześniej tylko admin; CodeQL i akcje nadal wołają ten helper.
 */
export async function requireZdEstimateAdmin(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canAccessZdEstimate(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień do kreatora ZD");
  }
  if (intent === "mutate") {
    await assertAdminPanelAllowsOperationsMutations(user);
  }
  return user;
}

/** Magazyn: przyjęcie towaru, dziennik dostaw (admin + zakupy + magazyn). */
export async function requireWarehouse(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canAccessWarehouse(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień magazynu");
  }
  if (intent === "mutate") {
    await assertAdminPanelAllowsWarehouseMutations(user);
  }
  return user;
}

/** Panel serwisu: konto serwisanta; admin czyta, zapis tylko z kontekstu Admin (podgląd „Serwis” to odczyt). */
export async function requireServicePanel(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canAccessServicePanel(user.role)) {
    throw new Error("Brak uprawnień do panelu serwisu");
  }
  if (intent === "mutate") {
    await assertAdminNotInReadOnlyPanelPreview(user);
  }
  return user;
}

/** Panel zębów: oznaczanie zamówionych, edycja próśb, przyjęcie dostaw (admin + zakupy_zeby). */
export async function requireTeethPanel(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canAccessTeethPanel(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień do panelu zębów");
  }
  if (intent === "mutate") {
    await assertAdminPanelAllowsTeethPanelMutations(user);
  }
  return user;
}

/** Przyjęcie towaru — magazyn (zwykły) lub panel zębów (pozycje is_teeth). */
export async function requireReceiveMutateForOrders(
  orderIds: string[],
  intent: AuthIntent = "mutate"
): Promise<SessionUser> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (!ids.length) {
    throw new Error("Brak pozycji do przyjęcia");
  }

  const { createAdminClient } = await import("@/lib/supabase/admin");
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("individual_orders")
    .select("id, is_teeth")
    .in("id", ids);

  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("Nie znaleziono zamówień");

  const teeth = data.filter((row) => row.is_teeth === true);
  const regular = data.filter((row) => row.is_teeth !== true);
  if (teeth.length && regular.length) {
    throw new Error(
      "Nie można mieszać zębów z innym towarem w jednej operacji przyjęcia"
    );
  }

  if (teeth.length) {
    return requireTeethPanel(intent);
  }
  return requireWarehouse(intent);
}

/** Wysyłka zaplanowanych powiadomień po przyjęciu (magazyn lub panel zębów). */
export async function requireReceiveNotificationFlush(): Promise<{
  user: SessionUser;
  scope: "warehouse" | "teeth" | "all";
}> {
  const user = await requireLoggedInUser();
  assertPasswordChangeCompleted(user);

  const canWarehouse = canAccessWarehouse(user.role, user.assignedWorkspaces);
  const canTeeth = canAccessTeethPanel(user.role, user.assignedWorkspaces);
  if (!canWarehouse && !canTeeth) {
    throw new Error("Brak uprawnień do powiadomień o przyjęciu");
  }
  // Admin w podglądzie panelu (np. „Podgląd: Zęby”) — zawężamy zakres do tego,
  // co wolno mutować w tym kontekście, zamiast odrzucać cały bezpiecznik.
  const allowed = async (assert: () => Promise<void>) =>
    assert().then(
      () => true,
      () => false,
    );
  const warehouse =
    canWarehouse && (await allowed(() => assertAdminPanelAllowsWarehouseMutations(user)));
  const teeth =
    canTeeth && (await allowed(() => assertAdminPanelAllowsOperationsMutations(user)));
  if (!warehouse && !teeth) {
    // Ten sam komunikat co pozostałe blokady podglądu.
    await assertAdminPanelAllowsOperationsMutations(user);
    await assertAdminPanelAllowsWarehouseMutations(user);
  }

  const scope = warehouse && teeth ? "all" : warehouse ? "warehouse" : "teeth";
  return { user, scope };
}

/** Zarządzanie dostawcami i urlopami (admin + zakupy). */
export async function requireSupplierManagement(
  intent: AuthIntent = "read"
): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (!canManageSuppliers(user.role, user.assignedWorkspaces)) {
    throw new Error("Brak uprawnień do zarządzania dostawcami");
  }
  if (intent === "mutate") {
    await assertAdminPanelAllowsOperationsMutations(user);
  }
  return user;
}

/** Sesja wymagana do mutacji (z blokadą podglądu panelu admina). */
export async function getSessionUserForMutation(): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  assertPasswordChangeCompleted(user);
  await assertAdminPanelAllowsOperationsMutations(user);
  return user;
}

/** Podpowiedzi Subiekt przy składaniu / edycji próśb (handlowiec, zakupy, admin). */
export async function requireSubiektLookup(): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (
    !isSalesAccount(user.role) &&
    !canAccessOperations(user.role, user.assignedWorkspaces) &&
    !canAccessTeethPanel(user.role, user.assignedWorkspaces) &&
    !canAccessWarehouse(user.role, user.assignedWorkspaces)
  ) {
    throw new Error("Brak uprawnień do podpowiedzi Subiekt");
  }
  return user;
}

/**
 * Tylko podpowiedzi klientów i towarów z Subiekta. Serwisant wybiera je przy wydaniu zamiennika,
 * ale nie dostaje reszty odczytów zakupowych z {@link requireSubiektLookup} (dostawcy, terminy ZD, NIP-y).
 */
export async function requireSubiektSuggestLookup(): Promise<SessionUser> {
  const user = await requireLoggedInUser();
  if (isSerwis(user.role)) return user;
  return requireSubiektLookup();
}
