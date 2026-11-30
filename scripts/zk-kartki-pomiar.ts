/**
 * Pomiar odczytu zdjęć kartek „ZK z maila” (krok zdjęć, bramka G14 w planie).
 *
 * Zestaw (folder POZA repo): <korpus>/kartki/kartka-NN-<poziom>.jpg + kartka-NN-<poziom>.json z prawdą.
 * Zamówienia są wymyślone; tło kartki z lokalnego generatora, tekst nałożony skryptem (_generator/compose3.py).
 * Odczyt: ta sama ścieżka co ekran — readOrderImage (Gemini) → imageLinesToMailLines.
 * Raport: <korpus>/kartki/raporty/<data>.md i .json.
 *
 * Uruchom (płatne wywołania Gemini, jedno na zdjęcie):
 *   npx tsx --env-file=.env.local scripts/zk-kartki-pomiar.ts [--korpus ~/ontime-zk-korpus] [--plik kartka-01-srednio.jpg] [--dokoncz]
 * --dokoncz bierze z ostatniego raportu zdjęcia odczytane bez błędu i czyta tylko resztę.
 * Darmowy klucz Gemini ma 20 wywołań gemini-2.5-flash na dobę i 5 na minutę: po wyczerpaniu dobowego limitu pomiar staje,
 * a ponowienie co 13 s pilnuje limitu minutowego.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { imageLinesToMailLines, readOrderImage } from "../src/lib/sales/zk-from-mail/image-read";
import type { ParsedMailLine } from "../src/lib/sales/zk-from-mail/parse";

type Truth = { text: string; quantity: number; unit?: string; code?: string; written?: string };
type TruthFile = { level: string; background: string; written: string[]; lines: Truth[] };

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const korpus = (arg("--korpus") ?? join(homedir(), "ontime-zk-korpus")).replace(/^~/, homedir());
const dir = join(korpus, "kartki");
const only = arg("--plik");
const resume = args.includes("--dokoncz");

/** Linie pozycji na kartce = blok między pustymi liniami, który ma tyle linii, ile pozycji w prawdzie. */
export function writtenItemLines(t: TruthFile): string[] {
  const blocks: string[][] = [[]];
  for (const l of t.written) {
    if (l) blocks[blocks.length - 1].push(l);
    else blocks.push([]);
  }
  const block = blocks.find((b) => b.length === t.lines.length) ?? [];
  return block.map((l) => l.replace(/^\s*(?:\d+\.|-)\s*/, ""));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l");
const tokens = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2);

/** Podobieństwo linii: wspólne słowa (także urwane „silikon.” ~ „silikonowa”) do dłuższej z dwóch linii. */
export function lineSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const used = new Set<number>();
  let hit = 0;
  for (const x of ta) {
    const j = tb.findIndex((y, k) => !used.has(k) && (x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)))));
    if (j >= 0) {
      used.add(j);
      hit++;
    }
  }
  return hit / Math.max(ta.length, tb.length);
}

type LineResult = {
  written: string;
  truth: Truth;
  read: string | null;
  quantityOk: boolean;
  codeOk: boolean | null; // null = w prawdzie nie ma kodu
  inventedCode: string | null;
};

export function evaluate(truth: TruthFile, read: ParsedMailLine[]) {
  const written = writtenItemLines(truth);
  const pairs: Array<{ i: number; j: number; s: number }> = [];
  truth.lines.forEach((_, i) => read.forEach((r, j) => pairs.push({ i, j, s: lineSimilarity(written[i] ?? truth.lines[i].text, r.text) })));
  pairs.sort((a, b) => b.s - a.s);
  const ti = new Map<number, number>();
  const rj = new Set<number>();
  for (const p of pairs) {
    if (p.s < 0.4 || ti.has(p.i) || rj.has(p.j)) continue;
    ti.set(p.i, p.j);
    rj.add(p.j);
  }

  const lines: LineResult[] = truth.lines.map((t, i) => {
    const r = ti.has(i) ? read[ti.get(i)!] : null;
    const codes = (r?.codes ?? []).map((c) => c.replace(/\s+/g, ""));
    const codeOk = t.code ? codes.includes(t.code) : null;
    const inventedCode = r ? (codes.find((c) => c !== t.code && /^\d{3,6}$/.test(c)) ?? null) : null;
    return { written: written[i] ?? "", truth: t, read: r?.text ?? null, quantityOk: !!r && r.quantity === t.quantity, codeOk, inventedCode };
  });
  const extra = read.filter((_, j) => !rj.has(j)).map((r) => r.text);
  return { lines, extra };
}

/** Zanik sieci („fetch failed”) to nie wynik odczytu: dwa ponowienia, potem błąd trafia do raportu. */
async function withNetworkRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (const wait of [5000, 20000]) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (/per minute|PerMinute/i.test(msg)) {
        console.log("  limit minutowy: czekam 13 s");
        await new Promise((r) => setTimeout(r, 13000));
        continue;
      }
      if (!/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND/i.test(msg)) throw e;
      console.log(`  sieć: ponowienie za ${wait / 1000} s`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  return fn();
}

type ImageResult = { file: string; level: string; background: string; ms: number; error?: string } & Partial<ReturnType<typeof evaluate>>;

async function main() {
  const files = readdirSync(dir)
    .filter((f) => /^kartka-.*\.jpg$/.test(f) && (!only || f === only))
    .sort();
  if (!files.length) throw new Error(`Brak zdjęć w ${dir}`);
  const done = new Map<string, ImageResult>();
  if (resume) {
    const out = join(dir, "raporty");
    const last = readdirSync(out).filter((f) => f.endsWith(".json")).sort().pop();
    if (last) for (const r of (JSON.parse(readFileSync(join(out, last), "utf8")).results as ImageResult[])) if (!r.error) done.set(r.file, r);
    console.log(`Z raportu ${last ?? "—"}: ${done.size} zdjęć już odczytanych.`);
  }
  const results: ImageResult[] = [];
  let dailyLimit = false;
  for (const f of files) {
    if (done.has(f)) {
      results.push(done.get(f)!);
      continue;
    }
    if (dailyLimit) {
      results.push({ file: f, level: "", background: "", ms: 0, error: "nie czytano: dobowy limit Gemini" });
      continue;
    }
    const truth = JSON.parse(readFileSync(join(dir, f.slice(0, -4) + ".json"), "utf8")) as TruthFile;
    const t0 = Date.now();
    try {
      const raw = await withNetworkRetry(() => readOrderImage(readFileSync(join(dir, f)), "image/jpeg"));
      const read = imageLinesToMailLines(raw, `Zdjęcie: ${f}`);
      results.push({ file: f, level: truth.level, background: truth.background, ms: Date.now() - t0, ...evaluate(truth, read) });
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      dailyLimit = /per day|PerDay/i.test(msg);
      results.push({ file: f, level: truth.level, background: truth.background, ms: Date.now() - t0, error: dailyLimit ? "dobowy limit Gemini (darmowy plan: 20 wywołań)" : msg.slice(0, 300) });
    }
    const r = results[results.length - 1];
    const ok = r.lines?.filter((l) => l.read && l.quantityOk && l.codeOk !== false && !l.inventedCode).length ?? 0;
    console.log(`${f}: ${r.error ? `BŁĄD ${r.error}` : `${ok}/${truth.lines.length} pozycji w pełni dobrze, nadmiarowe ${r.extra?.length ?? 0}`} (${r.ms} ms)`);
  }

  const summary = (level?: string) => {
    const rs = results.filter((r) => !r.error && (!level || r.level === level));
    const ls = rs.flatMap((r) => r.lines ?? []);
    const found = ls.filter((l) => l.read);
    const withCode = ls.filter((l) => l.truth.code);
    return {
      zdjecia: rs.length,
      bledy: results.filter((r) => r.error && (!level || r.level === level)).length,
      pozycje: ls.length,
      odczytane: found.length,
      iloscDobra: found.filter((l) => l.quantityOk).length,
      zKodem: withCode.length,
      kodDobry: withCode.filter((l) => l.codeOk).length,
      kodZmyslony: ls.filter((l) => l.inventedCode).length,
      wPelniDobrze: ls.filter((l) => l.read && l.quantityOk && l.codeOk !== false && !l.inventedCode).length,
      nadmiarowe: rs.reduce((a, r) => a + (r.extra?.length ?? 0), 0),
    };
  };
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const row = (name: string, s: ReturnType<typeof summary>) =>
    `| ${name} | ${s.zdjecia} | ${s.pozycje} | ${s.odczytane} (${pct(s.odczytane, s.pozycje)}) | ${s.iloscDobra} (${pct(s.iloscDobra, s.odczytane)}) | ${s.kodDobry}/${s.zKodem} | ${s.kodZmyslony} | ${s.wPelniDobrze} (${pct(s.wPelniDobrze, s.pozycje)}) | ${s.nadmiarowe} |`;

  const misses = results.flatMap((r) =>
    (r.lines ?? [])
      .filter((l) => !l.read || !l.quantityOk || l.codeOk === false || l.inventedCode)
      .map((l) => `| ${r.file} | ${l.written} | ${l.read ?? "—"} | ${!l.read ? "nie odczytano" : [!l.quantityOk && `ilość (prawda ${l.truth.quantity})`, l.codeOk === false && `kod (prawda ${l.truth.code})`, l.inventedCode && `zmyślony kod ${l.inventedCode}`].filter(Boolean).join(", ")} |`)
  );
  const date = new Date().toISOString().slice(0, 10);
  const md = [
    `# Pomiar odczytu kartek ${date}`,
    "",
    "Pozycja „w pełni dobrze” = odczytana, ilość zgodna, kod zgodny (jeśli był) i żaden kod nie zmyślony.",
    "",
    "| Poziom | Zdjęcia | Pozycje | Odczytane | Ilość dobra (z odczytanych) | Kod dobry | Kod błędny lub zmyślony | W pełni dobrze | Nadmiarowe linie |",
    "|---|---|---|---|---|---|---|---|---|",
    row("średnio", summary("srednio")),
    row("trudno", summary("trudno")),
    row("razem", summary()),
    "",
    `Błędy wywołań: ${results.filter((r) => r.error).map((r) => `${r.file}: ${r.error}`).join("; ") || "brak"}`,
    "",
    "## Pozycje z błędem",
    "",
    "| Zdjęcie | Na kartce | Odczyt | Co nie tak |",
    "|---|---|---|---|",
    ...misses,
    "",
    "## Nadmiarowe linie (odczytane, a nie ma ich w zamówieniu)",
    "",
    ...results.flatMap((r) => (r.extra ?? []).map((e) => `- ${r.file}: ${e}`)),
  ].join("\n");
  const out = join(dir, "raporty");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${date}.md`), md);
  writeFileSync(join(out, `${date}.json`), JSON.stringify({ summary: { srednio: summary("srednio"), trudno: summary("trudno"), razem: summary() }, results }, null, 1));
  console.log(`\n${row("średnio", summary("srednio"))}\n${row("trudno", summary("trudno"))}\n${row("razem", summary())}\nRaport: ${join(out, `${date}.md`)}`);
}

if (process.argv[1]?.endsWith("zk-kartki-pomiar.ts")) void main();
