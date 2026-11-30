import { describe, expect, it } from "vitest";
import { parseCustomerMail } from "./parse";
import type { ZkMailMatch } from "./match";
import { runZkMailShadowCycle, type ShadowCycleDeps, type ShadowZk } from "./shadow-cycle";
import type { ShadowRow } from "./shadow-store";

const DAY = 864e5;
const NOW = Date.parse("2026-11-20T10:00:00Z");
const opt = (towarId: number) => ({ towarId, symbol: `S${towarId}`, nazwa: `Towar ${towarId}` });
const card = { khId: 10, nazwa: "Gabinet Wymyślony", nip: "", miejscowosc: "Łódź", email: "zamowienia@gabinet-przyklad.pl" };

function harness(
  over: { zk?: ShadowZk[]; issuerZk?: ShadowZk[]; issuer?: number; now?: number; mailText?: string; newsletter?: boolean; sureWrong?: boolean; unknownClient?: boolean; learnedZk?: number[]; failFirst?: boolean } = {}
) {
  const rows: Array<ShadowRow & { status: string; result?: unknown; skip_reason?: string | null; touched?: number }> = [];
  const learnedClients: Array<[string, number]> = [];
  const learnedAliases: Array<[number, string, number]> = [];
  const contradicted: Array<[number, string, number]> = [];
  const alerts: unknown[] = [];
  const match = async (): Promise<ZkMailMatch> => ({
    client: over.unknownClient ? { level: "brak", chosen: null, candidates: [], reason: "brak karty" } : { level: "pewne", chosen: card, candidates: [], reason: "adres" },
    lines: [
      over.sureWrong
        ? { text: "DUP-100 2 szt", quantity: 2, level: "pewne", chosen: opt(6), candidates: [], reason: "klient zamawiał to tym tekstem: 2 razy", key: "k:dup-100" }
        : { text: "DUP-100 2 szt", quantity: 2, level: "do_sprawdzenia", chosen: null, candidates: [opt(6), opt(7)], reason: "kilka", key: "k:dup-100" },
      ...(over.unknownClient ? [{ text: "Wosk x 1", quantity: 1, level: "do_sprawdzenia" as const, chosen: null, candidates: [opt(8)], reason: "nazwa", key: "n:wosk" }] : []),
    ],
  });
  const deps: ShadowCycleDeps = {
    now: () => over.now ?? NOW,
    mailboxes: async () => [{ userId: "u1", gmail: "handlowiec@gmail.com", loginEmail: "jan.nowak@mikran.com" }],
    newMails: async () => [
      ...(over.failFirst ? [{ id: "m0", subject: "Zepsuty", receivedAt: "2026-11-18T07:00:00Z", bulk: false }] : []),
      { id: "m1", subject: "Zamówienie", receivedAt: "2026-11-18T09:00:00Z", bulk: false },
      ...(over.newsletter ? [{ id: "m2", subject: "Promocja", receivedAt: "2026-11-18T08:00:00Z", bulk: true }] : []),
    ],
    parseMail: async (_u, meta) => {
      if (meta.id === "m0") throw new Error("Gmail 500");
      const text = over.mailText ?? "Od: zamowienia@gabinet-przyklad.pl\nProszę o:\nDUP-100 2 szt";
      return { parsed: parseCustomerMail(text), text };
    },
    match,
    issuerId: async () => over.issuer ?? 85,
    clientZk: async () => over.zk ?? [],
    issuerZk: async () => over.issuerZk ?? [],
    clientCard: async (khId) => ({ ...card, khId }),
    store: {
      insert: async (r) => {
        rows.push({
          id: `r${rows.length}`, user_id: r.userId, gmail_message_id: r.gmailMessageId, order_date: r.orderDate, sender_email: r.senderEmail,
          order_refs: r.orderRefs, client_kh_id: r.clientKhId, client_level: r.clientLevel, client_candidates: r.clientCandidates, lines: r.lines,
          status: r.status ?? "czeka", skip_reason: r.skipReason ?? null,
        });
      },
      pending: async (limit) => rows.filter((r) => r.status === "czeka").slice(0, limit),
      close: async (id, o) => {
        const r = rows.find((x) => x.id === id)!;
        r.status = o.status;
        r.result = o.result;
        r.skip_reason = o.skipReason ?? null;
      },
      touch: async (id) => {
        const r = rows.find((x) => x.id === id)!;
        r.touched = (r.touched ?? 0) + 1;
      },
      contradictAlias: async (kh, key, tw) => void contradicted.push([kh, key, tw]),
      contradictClient: async (key, kh) => void contradicted.push([kh, key, 0]),
      learnClient: async (key, c) => void learnedClients.push([key, c.khId]),
      learnAliases: async (kh, pairs) => void pairs.forEach((p) => learnedAliases.push([kh, p.key, p.tw.id])),
      zkLearned: async (id) => (over.learnedZk ?? []).includes(id),
      purge: async () => 0,
    },
  };
  deps.alert = (e) => void alerts.push(e);
  return { deps, rows, learnedClients, learnedAliases, contradicted, alerts };
}

const zkDoc = (personelId: number, date = "2026-11-18"): ShadowZk => ({
  kind: "zk", id: 501, number: "ZK 501/11/2026", date, ref: "", personelId, khId: 10,
  lines: [{ towarId: 7, symbol: "S7", nazwa: "Towar 7", qty: 2, service: false }],
});

describe("runZkMailShadowCycle", () => {
  it("analizuje mail bez zapisu treści, paruje z ZK tego samego handlowca i uczy się z pewnej pary", async () => {
    const h = harness({ zk: [zkDoc(85)] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res).toMatchObject({ analyzed: 1, paired: 1, learnedLines: 1, errors: [] });
    expect(h.rows[0]).toMatchObject({ status: "sparowany", sender_email: "zamowienia@gabinet-przyklad.pl" });
    expect(JSON.stringify(h.rows[0]!.lines)).not.toContain("Proszę");
    expect(h.learnedClients).toEqual([["zamowienia@gabinet-przyklad.pl", 10]]);
    expect(h.learnedAliases).toEqual([[10, "k:dup-100", 7]]);
  });

  it("ZK innego handlowca nie jest prawdą — wiersz czeka dalej, bez nauki", async () => {
    const h = harness({ zk: [zkDoc(31)] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.paired).toBe(0);
    expect(h.rows[0]!.status).toBe("czeka");
    expect(h.rows[0]!.touched).toBe(1);
    expect(h.learnedAliases).toEqual([]);
  });

  it("dwa ZK w oknie bez numeru zamówienia — ocena tak, nauka nie", async () => {
    const h = harness({ zk: [zkDoc(85), { ...zkDoc(85, "2026-11-19"), id: 502, number: "ZK 502/11/2026" }] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.paired).toBe(1);
    expect(h.learnedAliases).toEqual([]);
    expect(h.learnedClients).toEqual([]);
  });

  it("po 14 dniach bez ZK zamyka jako bez_zk", async () => {
    const h = harness({ now: NOW + 16 * DAY });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 16 * DAY + 60_000 });
    expect(res.noZk).toBe(1);
    expect(h.rows[0]!.status).toBe("bez_zk");
  });

  it("mail bez pozycji zapisuje tylko pominięcie, bez tematu", async () => {
    const h = harness({ mailText: "Od: zamowienia@gabinet-przyklad.pl\nDzień dobry, proszę o fakturę." });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res).toMatchObject({ analyzed: 0, skipped: 1 });
    expect(h.rows[0]).toMatchObject({ status: "pominiety", skip_reason: "bez pozycji" });
  });

  it("mail, który nie wygląda na zamówienie, nie jest czytany", async () => {
    const h = harness({ zk: [zkDoc(85)], newsletter: true });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res).toMatchObject({ analyzed: 1, skipped: 1 });
    expect(h.rows.find((r) => r.gmail_message_id === "m2")).toMatchObject({ status: "pominiety", skip_reason: "newsletter" });
  });

  it("„Pewne” błędne: skojarzenie dostaje sprzeczność, powiadomienie bez treści, pozycja zapisana do obejrzenia", async () => {
    const h = harness({ zk: [zkDoc(85)], sureWrong: true });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.sureWrong).toBe(1);
    expect(h.contradicted).toEqual([[10, "k:dup-100", 6]]);
    expect(h.alerts).toEqual([{ positions: 1, client: false, codeVersion: expect.any(String) }]);
    const positions = (h.rows[0]!.result as { positions: Array<{ outcome: string; text: string; got: string }> }).positions;
    expect(positions[0]).toMatchObject({ outcome: "pewne_zle", text: "DUP-100 2 szt", got: "S6 Towar 6" });
  });

  it("ZK sprzed dnia maila to poprzednie zamówienie — nie jest prawdą", async () => {
    const h = harness({ zk: [zkDoc(85, "2026-11-17")] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.paired).toBe(0);
    expect(h.rows[0]!.status).toBe("czeka");
  });

  it("stały klient: ZK po oknie 3 dni nie blokuje nauki z jedynego ZK w oknie", async () => {
    const h = harness({ zk: [zkDoc(85), { ...zkDoc(85, "2026-11-25"), id: 777, number: "ZK 777/11/2026" }] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res).toMatchObject({ paired: 1, learnedLines: 1 });
  });

  it("to samo ZK już uczyło (duplikat maila) — ocena tak, drugie potwierdzenie nie", async () => {
    const h = harness({ zk: [zkDoc(85)], learnedZk: [501] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res).toMatchObject({ paired: 1, learnedLines: 0 });
    expect(h.learnedClients).toEqual([]);
    expect(h.rows[0]!.result).toMatchObject({ reusedZk: true, learned: null });
  });

  it("klient nierozpoznany: jedno ZK handlowca z 2 trafionymi towarami — para i nauka adresu", async () => {
    const zk = { ...zkDoc(85), khId: 44, lines: [...zkDoc(85).lines, { towarId: 8, symbol: "S8", nazwa: "Wosk", qty: 1, service: false }] };
    const other = { ...zkDoc(85), id: 600, khId: 45, lines: [{ towarId: 9, symbol: "S9", nazwa: "Inny", qty: 1, service: false }] };
    const h = harness({ unknownClient: true, issuerZk: [other, zk] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.paired).toBe(1);
    expect(h.rows[0]!.result).toMatchObject({ by: "ZK handlowca (klient nierozpoznany)" });
    expect(h.learnedClients).toEqual([["zamowienia@gabinet-przyklad.pl", 44]]);
  });

  it("klient nierozpoznany: ZK z jednym trafieniem albo dwa równie dobre — bez pary", async () => {
    const one = { ...zkDoc(85), khId: 44 };
    expect((await runZkMailShadowCycle(harness({ unknownClient: true, issuerZk: [one] }).deps, { deadline: NOW + 60_000 })).paired).toBe(0);
    const both = (id: number) => ({ ...zkDoc(85), id, khId: id, lines: [...zkDoc(85).lines, { towarId: 8, symbol: "S8", nazwa: "Wosk", qty: 1, service: false }] });
    expect((await runZkMailShadowCycle(harness({ unknownClient: true, issuerZk: [both(1), both(2)] }).deps, { deadline: NOW + 60_000 })).paired).toBe(0);
  });

  it("błąd jednego maila nie zatrzymuje skrzynki", async () => {
    const h = harness({ zk: [zkDoc(85)], failFirst: true });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW + 60_000 });
    expect(res.analyzed).toBe(1);
    expect(res.errors).toEqual(["analiza: Gmail 500"]);
    expect(h.rows.map((r) => r.gmail_message_id)).toEqual(["m1"]);
  });

  it("po terminie nic nie robi", async () => {
    const h = harness({ zk: [zkDoc(85)] });
    const res = await runZkMailShadowCycle(h.deps, { deadline: NOW - 1 });
    expect(res).toMatchObject({ analyzed: 0, paired: 0, timedOut: true });
  });
});
