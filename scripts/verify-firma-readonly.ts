/**
 * Widoki `/api/firma/*` nie zapisują niczego: każdy przechodzi na połączeniu z `default_transaction_read_only=on`,
 * także gdy funkcja po drodze połyka błąd. Próba kontrolna (zamykanie starych pytań z ekranu tablicy) musi zostać zablokowana.
 *   DATABASE_URL=… npx tsx scripts/verify-firma-readonly.ts [--pokaz]
 */
import pg from "pg";
import { loadScriptEnv } from "./lib/db-client";

loadScriptEnv();
const url = new URL(process.env.DATABASE_URL ?? "");
url.searchParams.set("options", "-c default_transaction_read_only=on");
process.env.DATABASE_URL = url.toString();

const blocked: string[] = [];
const original = pg.Client.prototype.query as (...args: unknown[]) => unknown;
pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
  const text = typeof args[0] === "string" ? args[0] : String((args[0] as { text?: string })?.text ?? "");
  const note = (e: unknown) => {
    if ((e as { code?: string } | null)?.code === "25006") blocked.push(text.slice(0, 120));
  };
  const last = args.at(-1);
  if (typeof last === "function") {
    args[args.length - 1] = (e: unknown, ...rest: unknown[]) => (note(e), last(e, ...rest));
    return original.apply(this, args);
  }
  const result = original.apply(this, args);
  if (result instanceof Promise) result.catch(note);
  return result;
} as typeof pg.Client.prototype.query;

async function main() {
  const { FIRMA_VIEWS, parseFirmaParams } = await import("../src/lib/services/firma-views");
  const { FIRMA_TABLES } = await import("../src/lib/services/firma-data-views");
  const { fetchDepartmentBoardQuestions } = await import("../src/lib/data/department-board");
  const { getPool } = await import("../src/lib/db/pool");
  let failed = false;
  for (const [name, view] of Object.entries(FIRMA_VIEWS)) {
    const searches = ["", "dostawca=a", "q=a&limit=3"];
    if (name === "plik") searches.push("id=00000000-0000-4000-8000-000000000000");
    if (name === "dane") searches.push(...Object.keys(FIRMA_TABLES).map((t) => `tabela=${t}&dostawca=a&q=a&limit=2`));
    for (const search of searches) {
      blocked.length = 0;
      try {
        const out = JSON.stringify(await view(parseFirmaParams(new URLSearchParams(search))), null, process.argv.includes("--pokaz") ? 1 : 0);
        console.log(blocked.length ? "ZAPIS" : "ok", name, search || "(bez filtra)", out.length, "znaków", ...blocked);
        if (process.argv.includes("--pokaz") && !search) console.log(out);
        failed ||= blocked.length > 0;
      } catch (e) {
        failed = true;
        console.log("BŁĄD", name, search, e instanceof Error ? e.message : e);
      }
    }
  }
  blocked.length = 0;
  await fetchDepartmentBoardQuestions().catch(() => null);
  console.log(blocked.length ? "ok próba kontrolna: zapis ekranu tablicy zablokowany" : "BŁĄD: próba kontrolna nie wykryła zapisu");
  await getPool().end();
  if (failed || !blocked.length) process.exit(1);
}

void main();
