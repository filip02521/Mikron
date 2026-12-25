import { createAdminClient } from "@/lib/supabase/admin";

/** Wpis w `app_settings`: `{ userId }` osoby, w której imieniu zapisuje firma AI. Brak wpisu = zapis wyłączony. */
const FIRMA_WRITER_SETTING_KEY = "firma_ai_writer";

export async function fetchFirmaWriterId(): Promise<string | null> {
  const { data, error } = await createAdminClient().from("app_settings").select("value").eq("key", FIRMA_WRITER_SETTING_KEY).maybeSingle();
  // Błąd bazy to nie „wyłączone”: przy zapisie ma wrócić jako awaria, a nie jako decyzja człowieka.
  if (error) throw new Error(error.message);
  const userId = (data?.value as { userId?: unknown } | null | undefined)?.userId;
  return typeof userId === "string" && userId ? userId : null;
}

/** Kto ma teraz włączony zapis; null = nikt. */
export async function fetchFirmaWriterForSettings(): Promise<{ id: string; email: string } | null> {
  const id = await fetchFirmaWriterId();
  if (!id) return null;
  const { data, error } = await createAdminClient().from("profiles").select("email").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { email: string | null } | null;
  // Konto usunięte: wpis nic nie znaczy, więc każdy uprawniony może włączyć zapis od nowa.
  return row ? { id, email: row.email ?? "bez adresu" } : null;
}

export async function saveFirmaWriterId(userId: string | null): Promise<void> {
  const { error } = await createAdminClient().from("app_settings").upsert({ key: FIRMA_WRITER_SETTING_KEY, value: { userId } });
  if (error) throw new Error(error.message);
}
