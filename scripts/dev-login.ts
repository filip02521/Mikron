/**
 * Logowanie na lokalnym dev jako konto testowe, bez pokazywania hasła.
 * Usage: npm run dev:login -- <rola> <adres-dev>
 *   np.  npm run dev:login -- zakupy http://braki.localhost:3000
 * Czyta .env.test-<rola>.local (z bieżącego katalogu albo z głównego checkoutu, bo worktree go nie ma),
 * loguje się przez POST /api/auth/login i wypisuje tylko jednorazowy link /api/auth/dev-login.
 * Link otwórz w przeglądarce w ciągu 5 minut. Hasła nie wypisuje nigdy.
 */
import { execFileSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import http from "http";
import https from "https";
import { dirname, join, resolve } from "path";
import { isLocalDevHost, parseTestAccountEnv } from "../src/lib/auth/dev-login";

const COOKIE_NAME = "ontime_session";

function fail(message: string): never {
  console.error(`dev:login: ${message}`);
  process.exit(1);
}

function envFileFor(role: string): string {
  const name = `.env.test-${role}.local`;
  const dirs = [process.cwd()];
  try {
    const common = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8" }
    ).trim();
    dirs.push(dirname(common));
  } catch {
    // poza repozytorium git — zostaje bieżący katalog
  }
  for (const dir of dirs) {
    const file = join(dir, name);
    if (existsSync(file)) return file;
  }
  fail(`brak pliku ${name} (szukano w: ${[...new Set(dirs.map((d) => resolve(d)))].join(", ")})`);
}

/** POST na lokalny serwer. *.localhost łączy przez 127.0.0.1: `next dev -H 0.0.0.0` nie słucha na ::1. */
function postJson(
  base: URL,
  path: string,
  body: unknown
): Promise<{ status: number; setCookie: string[]; json: Record<string, unknown> }> {
  const payload = JSON.stringify(body);
  const viaLoopback = base.hostname === "localhost" || base.hostname.endsWith(".localhost");
  const client = base.protocol === "https:" ? https : http;
  return new Promise((resolvePromise, reject) => {
    const req = client.request(
      {
        host: viaLoopback ? "127.0.0.1" : base.hostname.replace(/^\[|\]$/g, ""),
        port: base.port || (base.protocol === "https:" ? 443 : 80),
        path,
        method: "POST",
        servername: base.hostname,
        headers: {
          Host: base.host,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            // odpowiedź bez JSON — zostaje pusty obiekt
          }
          const setCookie = res.headers["set-cookie"] ?? [];
          resolvePromise({ status: res.statusCode ?? 0, setCookie, json });
        });
      }
    );
    req.on("error", reject);
    req.end(payload);
  });
}

async function main() {
  const [role, baseArg] = process.argv.slice(2);
  if (!role || !baseArg) {
    fail("użycie: npm run dev:login -- <rola> <adres-dev>, np. npm run dev:login -- zakupy http://braki.localhost:3000");
  }
  if (!/^[a-z0-9-]+$/.test(role)) fail(`nieprawidłowa rola „${role}” (małe litery, cyfry, myślnik)`);

  let base: URL;
  try {
    base = new URL(baseArg);
  } catch {
    fail(`nieprawidłowy adres „${baseArg}”`);
  }
  if (!/^https?:$/.test(base.protocol) || !isLocalDevHost(base.hostname)) {
    fail(`adres musi być lokalny (localhost, 127.0.0.1, ::1 albo *.localhost), jest: ${base.host}`);
  }

  const account = parseTestAccountEnv(readFileSync(envFileFor(role), "utf8"));
  if (!account) fail(`w .env.test-${role}.local brakuje klucza *_EMAIL albo *_PASSWORD`);

  let res: Awaited<ReturnType<typeof postJson>>;
  try {
    res = await postJson(base, "/api/auth/login", account);
  } catch (error) {
    fail(`serwer ${base.origin} nie odpowiada (${(error as Error).message}) — czy dev działa?`);
  }
  if (res.status !== 200 || res.json.ok !== true) {
    fail(`logowanie odrzucone (HTTP ${res.status}): ${String(res.json.error ?? "bez komunikatu")}`);
  }

  const cookie = res.setCookie.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  const token = cookie ? decodeURIComponent(cookie.slice(COOKIE_NAME.length + 1).split(";")[0]) : "";
  if (!token) fail("serwer nie ustawił ciasteczka sesji");

  const redirectTo = String(res.json.redirectTo ?? "/");
  if (redirectTo.startsWith("/ustaw-haslo")) {
    fail(`konto z .env.test-${role}.local wymaga zmiany hasła — ustaw je (np. skryptem seed) i spróbuj ponownie`);
  }

  const link = new URL("/api/auth/dev-login", base.origin);
  link.searchParams.set("token", token);
  link.searchParams.set("next", redirectTo);
  console.log(link.toString());
}

main().catch((error) => fail((error as Error).message));
