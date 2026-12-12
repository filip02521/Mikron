// DATABASE_URL z .env i .env.local w cwd (ta sama kolejność co scripts/verify-db-env.ts), tylko gdy baza jest na loopbacku.
//   node db-url.mjs port            → port bazy (Mac: cel tunelu ssh -R)
//   node db-url.mjs rewrite <port>  → URL z hostem 127.0.0.1:<port> (serwer: koniec tunelu)
// shortcut: pomija DATABASE_URL z process.env, którą verify-db-env przyjmuje pierwszą; nikt jej dziś nie ustawia w hooku.
import { existsSync, readFileSync } from "fs";

let url;
for (const file of [".env", ".env.local"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.trim().match(/^DATABASE_URL\s*=\s*(.*)$/);
    if (m) url = m[1].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
}
if (!url) process.exit(0);
const u = new URL(url);
if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) process.exit(0);
const [mode, port] = process.argv.slice(2);
if (mode === "port") console.log(u.port || "5432");
if (mode === "rewrite") {
  u.hostname = "127.0.0.1";
  u.port = port;
  console.log(u.href);
}
