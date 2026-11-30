/**
 * Korpus testu wstecznego „ZK z maila” ze skrzynki handlowca (plan, sekcja 12, pilot w cieniu).
 * Pobiera wiadomości z połączonego Gmaila (zgoda tylko do odczytu) jako pliki .eml do <korpus>/eml — folder POZA repo.
 * Niczego nie wysyła ani nie zmienia w skrzynce; uruchamiane tam, gdzie baza ma połączenia Gmaila (serwer produkcji).
 *
 *   npx tsx --env-file=.env.local scripts/zk-mail-corpus-gmail.ts --uzytkownik jan.kowalski@mikran.com [--dni 30] [--szukaj "zamówienie"] [--korpus ~/ontime-zk-korpus]
 *
 * Potem: npx tsx --env-file=.env.local scripts/zk-mail-backtest.ts --korpus <ten sam folder>
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { query } from "../src/lib/db/pool";
import { gmailReadTokenForUser } from "../src/lib/google/gmail-connections";
import { getGmailMessageRaw, listGmailMessages } from "../src/lib/google/gmail";

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main() {
  const email = String(arg("--uzytkownik") ?? "").trim().toLowerCase();
  if (!email) throw new Error("Podaj --uzytkownik <e-mail konta OnTime z połączonym Gmailem>.");
  const days = Math.min(Math.max(Number(arg("--dni") ?? 30) || 30, 1), 120);
  const korpus = resolve((arg("--korpus") ?? join(homedir(), "ontime-zk-korpus")).replace(/^~/, homedir()));
  if (korpus.startsWith(resolve("."))) throw new Error("Korpus musi leżeć poza repo (maile klientów nie mogą trafić do gita).");

  const user = (await query<{ id: string }>("select id from app_users where lower(email) = $1", [email])).rows[0];
  if (!user) throw new Error(`Nie ma konta ${email}.`);
  const conn = await gmailReadTokenForUser(user.id);
  if (!conn.ok) throw new Error(`Gmail konta ${email} nie jest połączony (${conn.reason}).`);

  // Odebrane (bez wysłanych, czatów i spamu); dopisek z --szukaj zawęża, np. do zamówień.
  const q = [`in:inbox newer_than:${days}d`, "-category:promotions", "-category:social", arg("--szukaj") ?? ""].filter(Boolean).join(" ");
  const ids = await listGmailMessages(conn.token, q, 1000);
  const dir = join(korpus, "eml");
  mkdirSync(dir, { recursive: true });
  const prefix = email.split("@")[0]!.replace(/[^a-z0-9]+/g, "-");
  let saved = 0;
  let skipped = 0;
  for (const { id } of ids) {
    const file = join(dir, `${prefix}-${id}.eml`);
    if (existsSync(file)) {
      skipped++;
      continue;
    }
    const raw = await getGmailMessageRaw(conn.token, id);
    if (!raw) continue;
    writeFileSync(file, raw);
    saved++;
  }
  console.log(`Skrzynka ${conn.email}: ${ids.length} wiadomości (${q}); zapisane ${saved}, już były ${skipped} → ${dir}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
