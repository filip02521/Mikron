/**
 * Test wsteczny „ZK z maila” (docs/plans/zk-z-maila-gmail.md, sekcja 12).
 *
 * Korpus (folder POZA repo — maile klientów nie trafiają do gita):
 *   <korpus>/eml/*.eml   — pojedyncze wiadomości (Gmail „Pobierz wiadomość”, scripts/zk-mail-corpus-gmail.ts),
 *   <korpus>/mbox/*.mbox — eksport etykiety z Google Takeout.
 * Prawda: ZK/FS klienta z Subiekta (SUBIEKT_API_BASE_URL, tylko GET). Analiza: ta sama funkcja co ekran (parseMailWithDocuments + matchZkMail).
 * Raport: <korpus>/raporty/<data>.md i .json.
 *
 * Uruchom:
 *   npx tsx --env-file=.env.local scripts/zk-mail-backtest.ts [--korpus ~/ontime-zk-korpus] [--zdjecia] [--czesc strojenie|kontrola] [--plik nazwa.eml]
 * --zdjecia czyta zdjęcia z załączników przez Gemini (GOOGLE_AI_API_KEY, płatne wywołania).
 * --nauka symuluje tryb cienia: maile w kolejności dat, po ocenie każdego nauka (w pamięci) jak w cyklu cienia,
 *   następne maile dopasowuje już z nauką. Porównaj z przebiegiem bez --nauka (sekcja 13 planu).
 * --nauka --powtorz: kontrola pozytywna — te same maile drugi raz po nauce, raport tylko z drugiego przebiegu
 *   (górna granica tego, co nauka może dać na powtarzających się zamówieniach; nie jest to wynik).
 * <korpus>/etykiety.json (opcjonalnie): { "<id maila z raportu>": { "pomin": "powód", "khId": 123, "dokumenty": ["ZK 12/M/11/2026"] } }.
 * Id maila: nazwa pliku .eml albo „mbox:<Message-ID>”.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import PostalMime from "postal-mime";
import { parseMailWithDocuments } from "../src/lib/sales/zk-from-mail/analyze";
import { matchZkMail, type ZkMatchDeps } from "../src/lib/sales/zk-from-mail/match";
import { mailTextForAnalysis } from "../src/lib/sales/zk-from-mail/inbox";
import { pdfOrderText } from "../src/lib/sales/zk-from-mail/pdf-text";
import { imageLinesToMailLines, readOrderImage } from "../src/lib/sales/zk-from-mail/image-read";
import { zkAttachmentKind, zkAttachmentSource, zkVisibleAttachments } from "../src/lib/sales/zk-from-mail/attachments";
import {
  backtestMarkdown,
  backtestSplit,
  backtestTotals,
  clientOutcome,
  forwardedDates,
  orderDate,
  orderRefs,
  photoDateFromFilename,
  pickTruthDocs,
  scoreMail,
  type BacktestMailResult,
  type TruthDoc,
} from "../src/lib/sales/zk-from-mail/backtest";
import type { SubiektProduct } from "../src/lib/subiekt/types";
import { pairShadowLines, shadowSenderKey, toShadowLines, type LearnedClient, type LearnedProduct } from "../src/lib/sales/zk-from-mail/shadow";

type Label = { pomin?: string; khId?: number; dokumenty?: string[] };

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}
const korpus = resolve((arg("--korpus") ?? join(homedir(), "ontime-zk-korpus")).replace(/^~/, homedir()));
const withImages = process.argv.includes("--zdjecia");
const onlySplit = arg("--czesc");
const onlyFile = arg("--plik");
const withLearning = process.argv.includes("--nauka");
const repeatPass = withLearning && process.argv.includes("--powtorz");
if (korpus.startsWith(resolve("."))) throw new Error("Korpus musi leżeć poza repo (maile klientów nie mogą trafić do gita).");
const base = String(process.env.SUBIEKT_API_BASE_URL ?? "").replace(/\/$/, "");
if (!base) throw new Error("Brak SUBIEKT_API_BASE_URL (uruchom z --env-file=.env.local).");

/** Subiekt wyłącznie do odczytu: wrapper przyjmuje tylko ścieżkę i zawsze robi GET. */
async function subiektGet<T>(path: string): Promise<T> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(base + path, { method: "GET", signal: AbortSignal.timeout(25000) });
      if (r.ok) return (await r.json()) as T;
    } catch {
      /* ponów */
    }
  }
  throw new Error(`Subiekt nie odpowiada: ${path}`);
}
const list = <T>(path: string, params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") q.set(k, String(v));
  return subiektGet<{ data?: T[] }>(`${path}?${q}`).then((x) => x.data ?? []);
};

/**
 * Data ostatniej FS/ZK klienta z roku przed mailem — jak w aplikacji, ale względem daty maila (nie dzisiaj),
 * żeby test nie widział dokumentów powstałych po zamówieniu (w tym samego ZK z tego maila).
 */
let activityUntil = new Date().toISOString().slice(0, 10);
async function clientLastDocDate(khId: number): Promise<string | null> {
  const dates: string[] = [];
  for (const kind of ["fs", "zk"]) {
    const rows = await list<Record<string, unknown>>(`/documents/${kind}`, { kh_id: khId, dataOd: addDays(activityUntil, -365), dataDo: addDays(activityUntil, -1), page: 1, pageSize: 20 });
    for (const d of rows) if ([d.dok_OdbiorcaId, d.dok_PlatnikId].map(Number).includes(khId)) dates.push(String(d.dok_DataWyst ?? "").slice(0, 10));
  }
  return dates.filter(Boolean).sort().at(-1) ?? null;
}

/** Nauka w pamięci — te same reguły liczników co tabele cienia (shadow-store.ts). */
const memClients = new Map<string, Map<number, LearnedClient>>();
const memAliases = new Map<string, Map<number, LearnedProduct>>();
function memLearn<T extends { confirmations: number; contradictions: number }>(store: Map<string, Map<number, T>>, key: string, id: number, make: () => T) {
  const m = store.get(key) ?? new Map<number, T>();
  store.set(key, m);
  const row = m.get(id) ?? make();
  row.confirmations++;
  m.set(id, row);
  for (const [other, r] of m) if (other !== id) r.contradictions++;
}
const memBest = <T extends { confirmations: number; contradictions: number }>(m: Map<number, T> | undefined) =>
  [...(m?.values() ?? [])].sort((a, b) => b.confirmations - a.confirmations || a.contradictions - b.contradictions);
let learnedEvents = 0;
/** Ile razy dopasowanie zapytało o naukę i ile razy ją znalazło (adres → karta, linia → towar). */
const learnedUse = { clientAsked: 0, clientHit: 0, lineAsked: 0, lineHit: 0 };

const deps: ZkMatchDeps = {
  searchProducts: (p) => list<SubiektProduct>("/products", { symbol: p.symbol, search: p.search, pageSize: p.pageSize }),
  searchClients: (p) => list("/kontrahenci/odbiorcy", { search: p.search, pageSize: p.pageSize }),
  clientLastDocDate,
  ...(withLearning
    ? {
        learnedClients: async (senderKey: string) => {
          learnedUse.clientAsked++;
          const rows = memBest(memClients.get(senderKey));
          if (rows.length) learnedUse.clientHit++;
          return rows;
        },
        learnedAlias: async (khId: number, key: string) => {
          learnedUse.lineAsked++;
          const [best, second] = memBest(memAliases.get(`${khId}|${key}`));
          if (best) learnedUse.lineHit++;
          return best ? { ...best, contradictions: best.contradictions + (second?.confirmations ?? 0) } : null;
        },
      }
    : {}),
};

const productCache = new Map<number, SubiektProduct | null>();
async function product(id: number): Promise<SubiektProduct | null> {
  if (!productCache.has(id)) {
    const x = await subiektGet<{ data?: SubiektProduct } & SubiektProduct>(`/products/${id}`).catch(() => null);
    productCache.set(id, x ? ((x.data ?? x) as SubiektProduct) : null);
  }
  return productCache.get(id) ?? null;
}

const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);

/** ZK i FS klienta od 3 dni przed mailem do 10 dni po ostatniej dacie z wątku (wybór dokumentu prawdy: pickTruthDocs). */
async function clientDocs(khId: number, mailDate: string, lastDate: string): Promise<TruthDoc[]> {
  const out: TruthDoc[] = [];
  for (const kind of ["zk", "fs"] as const) {
    const rows = await list<Record<string, unknown>>(`/documents/${kind}`, { kh_id: khId, dataOd: addDays(mailDate, -3), dataDo: addDays(lastDate, 10), page: 1, pageSize: 50 });
    for (const d of rows) {
      if (![d.dok_OdbiorcaId, d.dok_PlatnikId].map(Number).includes(khId)) continue;
      const full = await subiektGet<Record<string, unknown>>(`/documents/${kind}/${d.dok_Id}`);
      const doc = (full.data ?? full) as Record<string, unknown>;
      const lines = [];
      for (const l of (doc.dok_Pozycja ?? []) as Array<Record<string, unknown>>) {
        const id = Number(l.ob_TowId ?? l.tw_Id);
        const p = await product(id);
        const symbol = String(l.tw_Symbol ?? p?.tw_Symbol ?? "");
        lines.push({
          towarId: id,
          symbol,
          nazwa: String(l.tw_Nazwa ?? p?.tw_Nazwa ?? ""),
          qty: Number(l.ob_Ilosc ?? 0),
          // Usługi (pakowanie, transport) nie są pozycjami z maila.
          service: Number(p?.tw_Rodzaj) === 2 || /^koszty\//i.test(symbol),
        });
      }
      out.push({
        kind,
        id: Number(d.dok_Id),
        number: String(d.dok_NrPelny ?? ""),
        date: String(d.dok_DataWyst ?? "").slice(0, 10),
        ref: `${doc.dok_NrPelnyOryg ?? ""} ${doc.dok_Uwagi ?? ""}`,
        lines,
      });
    }
  }
  return out;
}

const htmlToText = (html: string) =>
  html
    .replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

async function uprightJpeg(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const sharp = (await import("sharp")).default;
    return new Uint8Array(await sharp(data).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer());
  } catch {
    return null;
  }
}

type CorpusMail = { id: string; raw: Buffer };

/** Wiadomości z pliku mbox (Takeout): granica to linia „From …” na początku; „>From” w treści odwracamy (mboxrd). */
function splitMbox(buf: Buffer): Buffer[] {
  const text = buf.toString("latin1");
  return text
    .split(/\r?\n(?=From \S+ )/)
    .map((chunk) => chunk.replace(/^From \S+ [^\n]*\n/, "").replace(/^>(>*From )/gm, "$1"))
    .filter((m) => /\n\r?\n/.test(m))
    .map((m) => Buffer.from(m, "latin1"));
}

function corpusMails(): CorpusMail[] {
  const out: CorpusMail[] = [];
  const emlDir = join(korpus, "eml");
  if (existsSync(emlDir)) for (const f of readdirSync(emlDir).filter((x) => x.toLowerCase().endsWith(".eml")).sort()) out.push({ id: f, raw: readFileSync(join(emlDir, f)) });
  const mboxDir = join(korpus, "mbox");
  if (existsSync(mboxDir))
    for (const f of readdirSync(mboxDir).filter((x) => x.toLowerCase().endsWith(".mbox")).sort())
      splitMbox(readFileSync(join(mboxDir, f))).forEach((raw, i) => {
        const mid = /^message-id:\s*<?([^>\r\n]+)>?/im.exec(raw.toString("latin1").slice(0, 20000))?.[1]?.trim();
        out.push({ id: `mbox:${mid ?? `${f}#${i}`}`, raw });
      });
  return out;
}

async function runMail(mail: CorpusMail, label: Label): Promise<BacktestMailResult> {
  const file = mail.id;
  const split = backtestSplit(file);
  const email = await PostalMime.parse(mail.raw);
  const subject = email.subject ?? "";
  const from = email.from && "address" in email.from && email.from.address ? `${email.from.name ?? ""} <${email.from.address}>` : "";
  const sentDate = (email.date ? new Date(email.date) : new Date()).toISOString().slice(0, 10);
  const result: BacktestMailResult = { file, split, subject, client: null, truthBy: "brak", truthDocs: [], skipped: null, score: null };
  if (label.pomin) return { ...result, skipped: label.pomin };

  const body = email.text ?? (email.html ? htmlToText(email.html) : "");
  // Przekazany mail: najnowsza data z nagłówków wątku; zdjęcie z WhatsApp: data z nazwy pliku (nagłówków brak).
  const photoDates = email.attachments.map((a) => photoDateFromFilename(a.filename ?? "")).filter((d): d is string => Boolean(d));
  const mailDate = orderDate({ sentDate, forwarded: forwardedDates(body), photoDates });
  // Zdjęcia z WhatsApp (klient eksportowy) trafiały na ZK nawet 20 dni później (test 20.11: 30.09 → 20.10) — okno 30 dni.
  const lastDate = photoDates.length && !forwardedDates(body).length ? addDays(mailDate, 23) : mailDate;
  const text = mailTextForAnalysis({ from, subject, body });
  const atts = zkVisibleAttachments(
    email.attachments.map((a, i) => {
      const content = typeof a.content === "string" ? Buffer.from(a.content, a.encoding === "base64" ? "base64" : "utf8") : Buffer.from(a.content as ArrayBuffer);
      return { filename: a.filename ?? `zalacznik-${i}`, attachmentId: String(i), size: content.byteLength, mimeType: a.mimeType, inline: Boolean(a.contentId) && a.disposition !== "attachment", content };
    })
  );
  const documents = [];
  for (const a of atts.filter((x) => x.kind === "pdf")) {
    const t = await pdfOrderText(new Uint8Array(a.content));
    if (t) documents.push({ label: zkAttachmentSource("pdf", a.filename), text: t });
  }
  const parsed = parseMailWithDocuments(text, email.html ?? null, documents);
  if (withImages) {
    for (const a of atts.filter((x) => zkAttachmentKind(x) === "image")) {
      const img = await uprightJpeg(new Uint8Array(a.content));
      if (!img) continue;
      // Odczyt AI zapamiętany w korpusie: kolejne pomiary bez płatnych wywołań i bez losowości odpowiedzi AI.
      const cacheDir = join(korpus, "cache", "zdjecia");
      const cacheFile = join(cacheDir, `${createHash("sha1").update(a.content).digest("hex")}.json`);
      let read: Awaited<ReturnType<typeof readOrderImage>>;
      if (existsSync(cacheFile)) read = JSON.parse(readFileSync(cacheFile, "utf8"));
      else {
        try {
          read = await readOrderImage(img, "image/jpeg");
          mkdirSync(cacheDir, { recursive: true });
          writeFileSync(cacheFile, JSON.stringify(read));
        } catch (e) {
          console.warn(`  zdjęcie ${a.filename}: ${e instanceof Error ? e.message.slice(0, 160) : e}`);
          throw new Error(`odczyt zdjęcia ${a.filename} nie powiódł się (AI) — pomiar tego maila niepełny`);
        }
      }
      parsed.lines.push(...imageLinesToMailLines(read, zkAttachmentSource("image", a.filename)));
    }
  }
  const imagesSkipped = !withImages && atts.some((a) => a.kind === "image");
  parsed.lines = parsed.lines.slice(0, 80);
  activityUntil = mailDate;
  const match = await matchZkMail(parsed, deps);
  const auto = { chosenKh: match.client.chosen?.khId ?? null, candidateKh: match.client.candidates.map((c) => c.khId) };
  // Prawda o kliencie: karta z etykiety; bez etykiety — karta wybrana przez OnTime, jeśli jej ZK potwierdzi towary z maila (niżej).
  const check = (truthKh: number | null) => ({ outcome: clientOutcome(auto, truthKh), reason: match.client.reason });
  const khId = label.khId ?? match.client.chosen?.khId ?? null;
  const clientName = match.client.chosen?.nazwa ?? (label.khId ? `kh ${label.khId}` : null);
  if (!khId) return { ...result, clientCheck: check(null), skipped: `klient nierozpoznany (${match.client.reason}) — dodaj khId w etykiety.json` };

  const docs = await clientDocs(khId, mailDate, lastDate);
  const truth = label.dokumenty?.length
    ? { docs: docs.filter((d) => label.dokumenty!.includes(d.number)), primary: docs.filter((d) => label.dokumenty!.includes(d.number)), by: "etykieta" }
    : pickTruthDocs(docs, { refs: orderRefs(subject, body), mailDate, lastDate });
  const base = { ...result, clientCheck: check(label.khId ?? null), client: clientName, truthBy: truth.by, truthDocs: truth.primary.map((d) => d.number).concat(truth.docs.length > truth.primary.length ? [`+${truth.docs.length - truth.primary.length} ZK z okna`] : []) };
  if (!truth.docs.length) return { ...base, skipped: "brak ZK/FS klienta w oknie od dnia przed mailem do 7 dni po" };
  if (!match.lines.length) return { ...base, skipped: imagesSkipped ? "pozycje tylko na zdjęciu (uruchom z --zdjecia)" : "analiza nie znalazła pozycji (zero pozycji z maila)" };
  const score = scoreMail(match.lines, truth.docs, truth.primary);
  const confirmed = !label.khId && score.positions.some((p) => ["pewne_ok", "pierwszy_ok", "w_piatce"].includes(p.outcome));
  // Nauka po ocenie (bez podglądania): te same warunki co cykl cienia — jedno zamówienie, ZK, co najmniej jedna zgodna pozycja.
  const oneOrder = truth.by === "nr zamówienia" || truth.by === "etykieta" || (truth.by === "ZK z okna" && truth.docs.length === 1);
  if (withLearning && oneOrder && truth.primary.every((d) => d.kind === "zk") && score.positions.some((p) => ["pewne_ok", "pierwszy_ok", "w_piatce"].includes(p.outcome))) {
    const senderKey = shadowSenderKey(parsed.senderEmail);
    if (senderKey) memLearn(memClients, senderKey, khId, () => ({ confirmations: 0, contradictions: 0, option: { khId, nazwa: clientName ?? `kh ${khId}`, nip: "", miejscowosc: "", email: senderKey } }));
    for (const p of pairShadowLines(toShadowLines(match.lines), truth.docs.flatMap((d) => d.lines))) {
      memLearn(memAliases, `${khId}|${p.key}`, p.tw.id, () => ({ confirmations: 0, contradictions: 0, option: { towarId: p.tw.id, symbol: p.tw.symbol, nazwa: p.tw.nazwa } }));
      learnedEvents++;
    }
  }
  return { ...base, ...(confirmed ? { clientCheck: check(khId) } : {}), score };
}

async function main() {
  const labelsPath = join(korpus, "etykiety.json");
  const labels: Record<string, Label> = existsSync(labelsPath) ? JSON.parse(readFileSync(labelsPath, "utf8")) : {};
  const mails = corpusMails()
    .filter((m) => !onlyFile || m.id === onlyFile)
    .filter((m) => !onlySplit || backtestSplit(m.id) === onlySplit);
  // Nauka zależy od kolejności: maile tak, jak przychodziły (data wysłania).
  if (withLearning) {
    const dates = new Map<string, string>();
    for (const m of mails) dates.set(m.id, (await PostalMime.parse(m.raw)).date ?? "");
    mails.sort((a, b) => new Date(dates.get(a.id) || 0).getTime() - new Date(dates.get(b.id) || 0).getTime());
  }
  if (!mails.length) throw new Error(`Korpus ${korpus} jest pusty — włóż pliki do ${join(korpus, "eml")} albo ${join(korpus, "mbox")}.`);
  const results: BacktestMailResult[] = [];
  const runList = repeatPass ? [...mails, ...mails] : mails;
  for (const [i, m] of runList.entries()) {
    if (repeatPass && i === mails.length) results.length = 0;
    const f = m.id;
    process.stdout.write(`${f} … `);
    try {
      const r = await runMail(m, labels[f] ?? {});
      results.push(r);
      const o = r.score ? backtestTotals([r]).byOutcome : null;
      console.log(r.skipped ? `pominięty: ${r.skipped}` : `${r.truthDocs.join(", ")} (${r.truthBy}) · pewne ${o!.pewne_ok}/${o!.pewne_ok + o!.pewne_zle}, pierwszy ${o!.pierwszy_ok}, piątka ${o!.w_piatce}, poza ${o!.poza_propozycjami + o!.brak}`);
    } catch (e) {
      console.log(`błąd: ${e instanceof Error ? e.message : e}`);
      results.push({ file: f, split: backtestSplit(f), subject: "", client: null, truthBy: "brak", truthDocs: [], skipped: `błąd: ${e instanceof Error ? e.message : e}`, score: null });
    }
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  mkdirSync(join(korpus, "raporty"), { recursive: true });
  const md = backtestMarkdown(results, { date: withLearning ? `${stamp} (z nauką: ${learnedEvents} par; użyta: klient ${learnedUse.clientHit}/${learnedUse.clientAsked}, pozycje ${learnedUse.lineHit}/${learnedUse.lineAsked})` : stamp, images: withImages });
  const name = repeatPass ? `${stamp}-nauka-powtorka` : withLearning ? `${stamp}-nauka` : stamp;
  writeFileSync(join(korpus, "raporty", `${name}.md`), md);
  writeFileSync(join(korpus, "raporty", `${name}.json`), JSON.stringify(results, null, 2));
  console.log(`\n${md.split("\n").slice(0, 14).join("\n")}\n\nRaport: ${join(korpus, "raporty", `${name}.md`)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
