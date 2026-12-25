"use server";

// Zapis firmy AI w OnTime: każdy włącza go tylko w swoim imieniu. Cudzy zapis przejmuje albo wyłącza wyłącznie administrator.
import { revalidatePath } from "next/cache";
import { getSessionUserForMutation } from "@/lib/auth";
import { canAccessZdEstimate, isAdmin } from "@/lib/auth-roles";
import { fetchFirmaWriterForSettings, saveFirmaWriterId } from "@/lib/data/firma-writer-setting";

export async function actionSetFirmaWrites(enabled: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await getSessionUserForMutation();
  if (typeof enabled !== "boolean") return { ok: false, message: "Nieprawidłowe ustawienie." };
  const admin = isAdmin(user.role);
  if (!admin && !canAccessZdEstimate(user.role, user.assignedWorkspaces)) return { ok: false, message: "To ustawienie zmienia osoba z zakupów." };
  const current = await fetchFirmaWriterForSettings();
  if (current && current.id !== user.id && !admin) return { ok: false, message: `Zapis jest włączony na koncie: ${current.email}. Zmieni to ta osoba albo administrator.` };
  await saveFirmaWriterId(enabled ? user.id : null);
  revalidatePath("/ustawienia", "page");
  return { ok: true };
}
