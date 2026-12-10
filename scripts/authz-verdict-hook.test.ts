/**
 * Hook .claude/hooks/authz-verdict.sh (SubagentStop authz-reviewer) i push-gate.sh:
 * znacznik <sha>.authz powstaje tylko z czystego werdyktu, a bramka push go przyjmuje.
 */
import { execFileSync, spawnSync } from "child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HOOKS = resolve(__dirname, "../.claude/hooks");
const ACTION = "src/app/actions/przyklad.ts";

let repo: string;
let sha: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
}

function gateDir(): string {
  return join(repo, ".git", "claude-gate");
}

function runVerdict(message: string, agentType = "authz-reviewer", extra: Record<string, string> = {}) {
  return spawnSync("bash", [join(HOOKS, "authz-verdict.sh")], {
    input: JSON.stringify({
      hook_event_name: "SubagentStop",
      agent_type: agentType,
      cwd: repo,
      last_assistant_message: message,
      ...extra,
    }),
    encoding: "utf8",
  });
}

function cleanReport(files = [ACTION], verdictSha = sha): string {
  return `Brak znalezisk. Przejrzane pliki:\n${files.map((f) => `- ${f}`).join("\n")}\n\nWERDYKT: BRAK PROBLEMÓW ${verdictSha}\n`;
}

function hasMarker(): boolean {
  return existsSync(join(gateDir(), `${sha}.authz`));
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "authz-verdict-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  mkdirSync(join(repo, "src/app/actions"), { recursive: true });
  writeFileSync(join(repo, ACTION), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "baza");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  appendFileSync(join(repo, ACTION), "export const b = 2;\n");
  git("commit", "-qam", "zmiana w akcji");
  sha = git("rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("authz-verdict.sh", () => {
  it("zapisuje znacznik przy czystym werdykcie dla HEAD", () => {
    const r = runVerdict(cleanReport());
    expect(r.status).toBe(0);
    expect(hasMarker()).toBe(true);
  });

  it("nie zapisuje znacznika, gdy raport ma znaleziska", () => {
    const r = runVerdict(`[WYSOKIE] ${ACTION}:2 — brak strażnika — dodaj requireAdmin\n${cleanReport()}`);
    expect(r.status).toBe(0);
    expect(hasMarker()).toBe(false);
    expect(readFileSync(join(gateDir(), `${sha}.authz-odmowa`), "utf8")).toContain("znaleziska");
  });

  it("nie zapisuje znacznika bez linii werdyktu na końcu", () => {
    runVerdict(`Brak znalezisk w ${ACTION}.`);
    expect(hasMarker()).toBe(false);
  });

  it("nie zapisuje znacznika, gdy werdykt mówi o problemach", () => {
    runVerdict(`${ACTION}\nWERDYKT: PROBLEMY ${sha}`);
    expect(hasMarker()).toBe(false);
  });

  it("nie zapisuje znacznika, gdy SHA werdyktu to nie HEAD", () => {
    runVerdict(cleanReport([ACTION], git("rev-parse", "HEAD~1")));
    expect(hasMarker()).toBe(false);
  });

  it("nie zapisuje znacznika przy niezacommitowanych zmianach w akcjach", () => {
    appendFileSync(join(repo, ACTION), "export const c = 3;\n");
    runVerdict(cleanReport());
    expect(hasMarker()).toBe(false);
  });

  it("nie zapisuje znacznika, gdy raport pomija zmieniony plik", () => {
    writeFileSync(join(repo, "src/app/actions/drugi.ts"), "export const d = 4;\n");
    git("add", ".");
    git("commit", "-qm", "drugi plik");
    sha = git("rev-parse", "HEAD");
    runVerdict(cleanReport([ACTION]));
    expect(hasMarker()).toBe(false);
    expect(readFileSync(join(gateDir(), `${sha}.authz-odmowa`), "utf8")).toContain("drugi.ts");
  });

  describe("podagent w tle (raport przez SubagentHandback, last_assistant_message puste)", () => {
    // Kształt jak w prawdziwym transkrypcie podagenta z aplikacji desktopowej.
    function transcriptWith(report: string): string {
      const file = join(repo, "agent.jsonl");
      const lines = [
        { type: "assistant", message: { content: [{ type: "text", text: "Sprawdzam diff." }] } },
        { type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } },
        { type: "assistant", message: { content: [{ type: "thinking", thinking: "..." }] } },
        {
          type: "assistant",
          message: { content: [{ type: "tool_use", name: "SubagentHandback", input: { message: report } }] },
        },
        { type: "user", message: { content: [{ type: "tool_result", content: "delivered" }] } },
      ];
      writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      return file;
    }

    it("bierze raport z transkryptu i zapisuje znacznik", () => {
      runVerdict("", "authz-reviewer", { agent_transcript_path: transcriptWith(cleanReport()) });
      expect(hasMarker()).toBe(true);
    });

    it("z transkryptu też odrzuca raport ze znaleziskami", () => {
      const report = `[ŚREDNIE] ${ACTION}:2 — IDOR — sprawdź właściciela\n${cleanReport()}`;
      runVerdict("", "authz-reviewer", { agent_transcript_path: transcriptWith(report) });
      expect(hasMarker()).toBe(false);
    });

    it("bez transkryptu nie zapisuje znacznika", () => {
      runVerdict("", "authz-reviewer", { agent_transcript_path: join(repo, "brak.jsonl") });
      expect(hasMarker()).toBe(false);
    });
  });

  it("ignoruje innych agentów", () => {
    runVerdict(cleanReport(), "Explore");
    expect(hasMarker()).toBe(false);
  });
});

describe("push-gate.sh", () => {
  function runPushGate() {
    return spawnSync("bash", [join(HOOKS, "push-gate.sh")], {
      input: JSON.stringify({ tool_input: { command: "git push -u origin HEAD" }, cwd: repo }),
      encoding: "utf8",
    });
  }

  it("blokuje push bez przeglądu i nie każe agentowi dotykać znacznika", () => {
    const r = runPushGate();
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("authz-reviewer");
    expect(r.stderr).not.toMatch(/\btouch\b/);
  });

  it("przepuszcza push po czystym werdykcie", () => {
    runVerdict(cleanReport());
    // Kroki /pre-deploy (tsc, lint, test) to osobna część bramki — tu tylko część authz.
    mkdirSync(gateDir(), { recursive: true });
    writeFileSync(join(gateDir(), `${sha}.predeploy`), "");
    const r = runPushGate();
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
