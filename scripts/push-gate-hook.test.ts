/**
 * Hook .claude/hooks/push-gate.sh, część /pre-deploy: kroki liczy serwer domowy (push-gate-remote.sh),
 * a gdy serwer nie dokończy, bramka liczy lokalnie. Zamiast ssh test woła push-gate-remote.sh
 * bezpośrednio (PUSH_GATE_REMOTE), z katalogiem domowym w tmp — nigdy nie łączy się z serwerem.
 */
import { createHash } from "crypto";
import { execFileSync, spawnSync } from "child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HOOKS = resolve(__dirname, "../.claude/hooks");
const LOCK = '{"lockfileVersion":3}\n';
const VERIFY =
  "node -e \"const fs=require('fs');const u=process.env.DATABASE_URL;" +
  "console.log('env-local=' + fs.existsSync('.env.local') + ' env-work=' + fs.existsSync('.env.work') + ' db=' + (u ? new URL(u).host : 'brak'))\"";

let repo: string;
let home: string;
let sha: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
}

function fakeTsc(dir: string) {
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/tsc"), "#!/bin/sh\necho tsc-ok\n");
  chmodSync(join(dir, "node_modules/.bin/tsc"), 0o755);
}

function commit(testScript: string) {
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({ name: "gate-test", private: true, scripts: { lint: "echo lint-ok", test: testScript, "verify:deploy": VERIFY } }),
  );
  git("add", ".");
  git("commit", "-qm", "kod");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  sha = git("rev-parse", "HEAD");
}

function runPushGate(remote: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, PUSH_GATE_REMOTE: remote, ONTIME_GATE_HOME: home };
  delete env.CLAUDE_CODE_REMOTE;
  delete env.DATABASE_URL;
  return spawnSync("bash", [join(HOOKS, "push-gate.sh")], {
    input: JSON.stringify({ tool_input: { command: "git push -u origin HEAD" }, cwd: repo }),
    encoding: "utf8",
    env,
  });
}

const SERVER = `bash ${join(HOOKS, "push-gate-remote.sh")}`;
const gateFile = (suffix: string) => join(repo, ".git/claude-gate", `${sha}${suffix}`);
const log = () => readFileSync(gateFile(".predeploy.log"), "utf8");

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "push-gate-"));
  home = mkdtempSync(join(tmpdir(), "ontime-gate-home-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  writeFileSync(join(repo, ".gitignore"), "node_modules\n.env*\n");
  writeFileSync(join(repo, "package-lock.json"), LOCK);
  mkdirSync(join(repo, ".claude/hooks"), { recursive: true });
  copyFileSync(join(HOOKS, "db-url.mjs"), join(repo, ".claude/hooks/db-url.mjs"));
  writeFileSync(join(repo, ".env.local"), "DATABASE_URL=postgresql://u:p@127.0.0.1:5433/ontime_dev\n");
  writeFileSync(join(repo, ".env.work"), "SUBIEKT_TOKEN=nie-dla-serwera\n"); // serwer dostaje tylko .env i .env.local
  fakeTsc(repo);
  // Serwer z node_modules już zainstalowanymi dla tego package-lock.json (bez npm ci).
  fakeTsc(join(home, "repo"));
  writeFileSync(join(home, "repo/node_modules/.ontime-gate-lock"), createHash("sha256").update(LOCK).digest("hex") + "\n");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("push-gate.sh — /pre-deploy na serwerze domowy", () => {
  it("liczy kroki na serwerze, z .env.local i bazą przez tunel, potem usuwa .env.local", () => {
    commit(`node -e "console.log('test-ok db-w-tescie=' + (process.env.DATABASE_URL ? 'jest' : 'brak'))"`);
    const r = runPushGate(SERVER);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(existsSync(gateFile(".predeploy"))).toBe(true);
    const text = log();
    expect(text).toContain(`== serwer domowy: ${sha}`);
    for (const out of ["tsc-ok", "lint-ok", "test-ok"]) expect(text).toContain(out);
    expect(text).toMatch(/env-local=true env-work=false db=127\.0\.0\.1:[23]\d{4}/);
    expect(r.stdout).toBe("");
    expect(text).toContain("db-w-tescie=brak"); // tunel tylko dla verify:deploy
    expect(text).not.toContain("liczę lokalnie");
    expect(text.trimEnd().endsWith("== KONIEC ontime-gate")).toBe(true);
    expect(existsSync(join(home, "repo/.env.local"))).toBe(false);
  }, 60_000);

  it("padły krok na serwerze blokuje push bez liczenia lokalnie", () => {
    commit("printf test-padl-bez-konca-linii; exit 1"); // znacznik PADŁ musi trafić w osobną linię
    const r = runPushGate(SERVER);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("(serwer domowy)");
    expect(r.stderr).toContain("- npm test");
    expect(r.stderr).not.toContain("- npm run lint");
    expect(existsSync(gateFile(".predeploy"))).toBe(false);
    expect(log()).not.toContain("liczę lokalnie");
  }, 60_000);

  it("serwer nie odpowiada: liczy lokalnie i przepuszcza zielony commit", () => {
    commit("echo test-ok");
    const r = runPushGate("false");
    expect(r.status).toBe(0);
    expect(existsSync(gateFile(".predeploy"))).toBe(true);
    const text = log();
    expect(text).toContain("== serwer domowy nie dokończył (kod 1) — liczę lokalnie");
    for (const out of ["tsc-ok", "lint-ok", "test-ok", "env-local=true env-work=true db=brak"]) expect(text).toContain(out);
    expect(JSON.parse(r.stdout).systemMessage).toContain("serwer domowy nie dokończył (kod 1), kroki policzone lokalnie");
  }, 60_000);

  it("serwer nie odpowiada, lokalnie pada: blokuje push i mówi, gdzie liczył", () => {
    commit("exit 1");
    const r = runPushGate("false");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("(lokalnie)");
    expect(r.stderr).toContain("- npm test");
    expect(existsSync(gateFile(".predeploy"))).toBe(false);
  }, 60_000);
});

describe("db-url.mjs", () => {
  const dbUrl = (...args: string[]) =>
    execFileSync("node", [join(HOOKS, "db-url.mjs"), ...args], { cwd: repo, encoding: "utf8" }).trim();

  it("podaje port bazy z .env.local i przepisuje URL na koniec tunelu", () => {
    expect(dbUrl("port")).toBe("5433");
    expect(dbUrl("rewrite", "24567")).toBe("postgresql://u:p@127.0.0.1:24567/ontime_dev");
  });

  it("nie tuneluje bazy spoza loopbacku", () => {
    writeFileSync(join(repo, ".env.local"), "DATABASE_URL=postgresql://u:p@db.example.invalid:5432/x\n");
    expect(dbUrl("port")).toBe("");
  });
});
