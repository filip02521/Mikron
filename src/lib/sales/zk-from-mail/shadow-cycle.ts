/**
 * Tryb cienia — jeden przebieg (docs/plans/zk-z-maila-gmail.md, sekcja 13). Jedzie na czasie, który zostaje po
 * `zd-eta-sync`. Zależności wstrzykiwane (test: shadow-cycle.test.ts, na żywo: shadow-live.ts).
 *
 * 1. Analiza: nowe maile z 2 dni ze skrzynek pilotażowych, wszystkie poza newsletterami — parser sam odrzuca maile
 *    bez pozycji (filtr po temacie gubił 1 z 27 zamówień korpusu: literówka w temacie). Ten sam kod co ekran.
 *    Zapis bez treści maila. Błąd jednego maila nie zatrzymuje skrzynki (mail wraca w następnym przebiegu).
 * 2. Parowanie: ZK wystawione przez tego samego handlowca (dok_PersonelId) na kartę z analizy, od dnia maila
 *    do 14 dni po (wcześniejsze ZK tego klienta to poprzednie zamówienie). Klient nierozpoznany: jedno ZK handlowca
 *    z 3 dni po mailu, w którym są co najmniej 2 towary z propozycji. Po terminie bez ZK: „bez_zk”.
 * 3. Nauka tylko z pewnych par: jedno zamówienie (nr zamówienia albo jedno ZK w oknie), ZK zamiast FS,
 *    co najmniej jedna pozycja zgodna, a to ZK nie uczyło już wcześniej (duplikaty maili i odpowiedzi w wątku
 *    nie dają drugiego potwierdzenia z tego samego zamówienia).
 */

import { analyzeVersion } from "./analyze";
import { clientOutcome, forwardedDates, orderDate, orderRefs, pickTruthDocs, scoreMail, type TruthDoc } from "./backtest";
import type { ZkClientOption, ZkMailMatch } from "./match";
import type { ParsedMail } from "./parse";
import { pairShadowLines, shadowSenderKey, shadowToMatched, toShadowLines, type ShadowLine, type ShadowPair } from "./shadow";
import type { ShadowRow } from "./shadow-store";

/** Ile dni po mailu czekamy na ZK handlowca. */
export const ZK_SHADOW_PAIR_DAYS = 14;
/** Limit maili analizowanych na skrzynkę w jednym przebiegu (reszta w następnym). */
export const ZK_SHADOW_MAILS_PER_BOX = 40;
/** Klient nierozpoznany: ZK handlowca z tylu dni po mailu, minimum trafionych towarów. */
export const ZK_SHADOW_ISSUER_DAYS = 3;
export const ZK_SHADOW_ISSUER_MIN_HITS = 2;
export const ZK_SHADOW_PAIR_BATCH = 30;

export type ShadowMailMeta = { id: string; subject: string; receivedAt: string; bulk: boolean };
export type ShadowZk = TruthDoc & { personelId: number; khId: number };

export type ShadowCycleDeps = {
  now(): number;
  mailboxes(): Promise<Array<{ userId: string; gmail: string; loginEmail: string }>>;
  /** Analiza nowych maili skrzynki: lista z 2 dni, bez już zapisanych. */
  newMails(userId: string, limit: number): Promise<ShadowMailMeta[] | null>;
  /** Treść + PDF-y wybranego maila przetworzone parserem (null = maila już nie ma). */
  parseMail(userId: string, meta: ShadowMailMeta): Promise<{ parsed: ParsedMail; text: string } | null>;
  match(parsed: ParsedMail): Promise<ZkMailMatch>;
  issuerId(loginEmail: string): Promise<number | null>;
  clientZk(khId: number, from: string, to: string): Promise<ShadowZk[]>;
  /** Wszystkie ZK handlowca z okna (klient nierozpoznany) — z pozycjami. */
  issuerZk(personelId: number, from: string, to: string): Promise<ShadowZk[]>;
  clientCard(khId: number): Promise<ZkClientOption | null>;
  store: {
    insert(row: Parameters<typeof import("./shadow-store").insertShadow>[0]): Promise<void>;
    pending(limit: number): Promise<ShadowRow[]>;
    close(id: string, outcome: Parameters<typeof import("./shadow-store").closeShadow>[1]): Promise<void>;
    touch(id: string): Promise<void>;
    learnClient(senderKey: string, card: ZkClientOption): Promise<void>;
    learnAliases(khId: number, pairs: ShadowPair[]): Promise<void>;
    /** To ZK już raz uczyło (inny mail sparowany z nim z nauką). */
    zkLearned(zkDokId: number): Promise<boolean>;
    /**
     * „Pewne” błędne: nauczone skojarzenie / karta dostaje sprzeczność i traci pewność.
     * Gdy pewność nie była z nauki, nie ma takiego wiersza i nic się nie zmienia.
     */
    contradictAlias(khId: number, key: string, towarId: number): Promise<void>;
    contradictClient(senderKey: string, khId: number): Promise<void>;
    purge(): Promise<number>;
  };
  /** Powiadomienie o „Pewne” błędnym (na żywo: zdarzenie PostHog, bez treści maila). */
  alert?(event: { positions: number; client: boolean; codeVersion: string }): void;
};

export type ShadowCycleResult = { analyzed: number; skipped: number; paired: number; noZk: number; learnedLines: number; sureWrong: number; purged: number; timedOut: boolean; errors: string[] };

const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);

export async function runZkMailShadowCycle(deps: ShadowCycleDeps, opts: { deadline: number }): Promise<ShadowCycleResult> {
  const out: ShadowCycleResult = { analyzed: 0, skipped: 0, paired: 0, noZk: 0, learnedLines: 0, sureWrong: 0, purged: 0, timedOut: false, errors: [] };
  const late = () => {
    if (deps.now() < opts.deadline) return false;
    out.timedOut = true;
    return true;
  };
  out.purged = await deps.store.purge();
  const boxes = await deps.mailboxes();
  const loginOf = new Map(boxes.map((b) => [b.userId, b.loginEmail]));

  // 1. Analiza.
  for (const box of boxes) {
    if (late()) break;
    let mails: ShadowMailMeta[] = [];
    try {
      mails = (await deps.newMails(box.userId, ZK_SHADOW_MAILS_PER_BOX)) ?? [];
    } catch (e) {
      out.errors.push(`skrzynka: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
    for (const meta of mails) {
      if (late()) break;
      try {
        const skip = (reason: string) => {
          out.skipped++;
          return deps.store.insert({
            userId: box.userId, gmailMessageId: meta.id, receivedAt: meta.receivedAt, orderDate: meta.receivedAt.slice(0, 10),
            senderEmail: null, subject: "", orderRefs: [], codeVersion: analyzeVersion, clientKhId: null, clientLevel: "brak",
            clientCandidates: [], lines: [], status: "pominiety", skipReason: reason,
          });
        };
        if (meta.bulk) {
          await skip("newsletter");
          continue;
        }
        const read = await deps.parseMail(box.userId, meta);
        if (!read) {
          await skip("maila nie ma");
          continue;
        }
        if (!read.parsed.lines.length) {
          await skip("bez pozycji");
          continue;
        }
        const match = await deps.match(read.parsed);
        const lines: ShadowLine[] = toShadowLines(match.lines);
        await deps.store.insert({
          userId: box.userId,
          gmailMessageId: meta.id,
          receivedAt: meta.receivedAt,
          orderDate: orderDate({ sentDate: meta.receivedAt.slice(0, 10), forwarded: forwardedDates(read.text), photoDates: [] }),
          senderEmail: read.parsed.senderEmail,
          subject: meta.subject,
          orderRefs: orderRefs(meta.subject, read.text),
          codeVersion: analyzeVersion,
          clientKhId: match.client.level === "pewne" ? (match.client.chosen?.khId ?? null) : null,
          clientLevel: match.client.level,
          clientCandidates: match.client.candidates.map((c) => c.khId),
          lines,
        });
        out.analyzed++;
      } catch (e) {
        out.errors.push(`analiza: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      }
    }
  }

  // 2–3. Parowanie i nauka.
  const today = new Date(deps.now()).toISOString().slice(0, 10);
  const issuers = new Map<string, number | null>();
  for (const row of await deps.store.pending(ZK_SHADOW_PAIR_BATCH)) {
    if (late()) break;
    try {
      const login = loginOf.get(row.user_id);
      if (!login) {
        await deps.store.close(row.id, { status: "pominiety", skipReason: "skrzynka poza pilotem" });
        continue;
      }
      if (!issuers.has(login)) issuers.set(login, await deps.issuerId(login));
      const issuer = issuers.get(login);
      if (issuer == null) {
        await deps.store.close(row.id, { status: "pominiety", skipReason: "brak użytkownika Subiekta dla konta" });
        continue;
      }
      const khs = [...new Set([row.client_kh_id, ...row.client_candidates].filter((k): k is number => k != null))].slice(0, 3);
      // ZK sprzed dnia maila to poprzednie zamówienie; numer zamówienia szukamy 14 dni, „najbliższe ZK” tylko 3 dni.
      const from = row.order_date;
      const near = addDays(row.order_date, ZK_SHADOW_ISSUER_DAYS);
      const to = addDays(row.order_date, row.order_refs.length ? ZK_SHADOW_PAIR_DAYS : ZK_SHADOW_ISSUER_DAYS);
      const docs: ShadowZk[] = [];
      for (const kh of khs) docs.push(...(await deps.clientZk(kh, from, to)).filter((d) => d.personelId === issuer && d.date >= from));
      let pick = pickTruthDocs(docs, { refs: row.order_refs, mailDate: row.order_date, window: { from, to: near } });
      let viaIssuer = false;
      if (pick.by === "brak" && !khs.length) {
        // Klient nierozpoznany: jedno ZK handlowca z 3 dni, w którym jest najwięcej towarów z propozycji (min. 2).
        const options = row.lines.filter((l) => !l.fromImage).map((l) => new Set([...(l.chosen ? [l.chosen] : []), ...l.candidates].map((o) => o.towarId)));
        const scored = (await deps.issuerZk(issuer, from, near))
          .map((d) => ({ d, hits: options.filter((o) => d.lines.some((x) => o.has(x.towarId))).length }))
          .sort((a, b) => b.hits - a.hits);
        const [best, second] = scored;
        if (best && best.hits >= ZK_SHADOW_ISSUER_MIN_HITS && best.hits * 2 >= options.length && (!second || second.hits < best.hits)) {
          pick = { docs: [best.d], primary: [best.d], by: "ZK z okna" };
          viaIssuer = true;
        }
      }
      if (pick.by === "brak") {
        if (today > to) {
          await deps.store.close(row.id, { status: "bez_zk" });
          out.noZk++;
        } else await deps.store.touch(row.id);
        continue;
      }
      const primary = pick.primary as ShadowZk[];
      const truthKh = primary[0]!.khId;
      const score = scoreMail(shadowToMatched(row.lines), pick.docs, pick.primary);
      const client = clientOutcome({ chosenKh: row.client_kh_id, candidateKh: row.client_candidates }, truthKh);
      const agreed = score.positions.filter((p) => p.outcome === "pewne_ok" || p.outcome === "pierwszy_ok" || p.outcome === "w_piatce").length;
      const oneOrder = pick.by === "nr zamówienia" || (pick.by === "ZK z okna" && pick.docs.length === 1);
      const reused = await deps.store.zkLearned(primary[0]!.id);
      const sure = oneOrder && primary.every((d) => d.kind === "zk") && agreed > 0 && !reused;
      let pairs: ShadowPair[] = [];
      if (sure) {
        const senderKey = shadowSenderKey(row.sender_email);
        const card = senderKey ? await deps.clientCard(truthKh) : null;
        if (senderKey && card) await deps.store.learnClient(senderKey, card);
        pairs = pairShadowLines(row.lines, pick.docs.flatMap((d) => d.lines));
        if (pairs.length) await deps.store.learnAliases(truthKh, pairs);
        out.learnedLines += pairs.length;
      }
      // „Pewne” błędne: źródło pewności z nauki traci ją od razu, a Filip dostaje powiadomienie.
      const sureWrong = score.positions.map((p, i) => ({ p, line: row.lines[i] })).filter((x) => x.p.outcome === "pewne_zle");
      const learnKh = row.client_kh_id ?? truthKh;
      for (const { line } of sureWrong) if (line?.key && line.chosen) await deps.store.contradictAlias(learnKh, line.key, line.chosen.towarId);
      const senderKey = shadowSenderKey(row.sender_email);
      if (client === "pewny_zly" && senderKey && row.client_kh_id != null) await deps.store.contradictClient(senderKey, row.client_kh_id);
      if (sureWrong.length || client === "pewny_zly") {
        out.sureWrong++;
        deps.alert?.({ positions: sureWrong.length, client: client === "pewny_zly", codeVersion: row.code_version ?? "" });
      }
      await deps.store.close(row.id, {
        status: "sparowany",
        zkDokId: primary[0]!.id,
        zkNumber: primary.map((d) => d.number).join(", ").slice(0, 200),
        truthKhId: truthKh,
        result: {
          by: viaIssuer ? "ZK handlowca (klient nierozpoznany)" : pick.by,
          ...(reused ? { reusedZk: true } : {}),
          client,
          learned: sure ? pairs.length : null,
          truthCount: score.truthCount,
          truthCovered: score.truthCovered,
          clicks: score.clicks,
          // Tekst pozycji i propozycja OnTime — do listy „Pewne” błędnych i przyczyn na ekranie raportu.
          positions: score.positions.map((p) => ({
            outcome: p.outcome,
            qtyOk: p.qtyOk,
            level: p.level,
            clicks: p.clicks,
            text: p.text.slice(0, 160),
            got: p.got.slice(0, 160),
            reason: p.reason.slice(0, 160),
          })),
        },
      });
      out.paired++;
    } catch (e) {
      out.errors.push(`parowanie: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }
  return out;
}
