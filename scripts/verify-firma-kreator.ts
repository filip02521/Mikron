/**
 * Zamówienie firmy AI = Kreator ZD: na pustej bazie testowej i sztucznym Subiekcie (dane wymyślone) porównuje pozycja po pozycji
 * odczyt `/api/firma/kreator` z tym, co wysłałby ekran Kreatora, i z nocną analizą, a potem przechodzi zapis: kontrola, ZD, oznaczenia.
 *   DATABASE_URL=…/<baza_test> npx tsx scripts/verify-firma-kreator.ts
 * Baza musi mieć nazwę kończącą się na „_test”: skrypt czyści w niej dostawców i prośby.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import pg from "pg";

if (!/\/[\w-]+_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL musi wskazywać bazę …_test");
const PORT = Number(process.env.SUBIEKT_ORDERS_TEST_PORT ?? 5082);
process.env.SUBIEKT_API_BASE_URL = process.env.SUBIEKT_API_ORDERS_BASE_URL = `http://127.0.0.1:${PORT}`;
process.env.SUBIEKT_API_KEY ??= "test";

// Poza żądaniem Next nie ma `after` ani odświeżania stron; reszta drogi jest prawdziwa.
const load = createRequire(__filename);
const later: Array<Promise<unknown>> = [];
Object.assign(load("next/server"), { after: (run: () => Promise<unknown>) => void later.push(run()) });
Object.assign(load("next/cache"), { revalidatePath: () => undefined });

const GRUPA = 77;
const KH = 9001;
const DAY = 86_400_000;
const key = (d: number) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);

/** Towar: sprzedaż w 30 dni, stan, rezerwacje, otwarte ZD (jednostki dokumentu). */
type P = { tw: number; s: string; sales: number; stan: number; rez?: number; zd?: number; nazwa?: string };
const T = {
  karton: 1, paleta: 2, sztuki: 3, paczka: 4, luz: 5, zestaw: 6, czesc: 7, komplet: 8, wKomplecie: 9, zbiorczy: 10, zb1: 11, zb2: 12, osobny: 13, wOsobnym: 14,
  naProsbe: 15, naProsbeBez: 16, wykluczony: 17, minimum: 18, wycofany: 19, rezerwacja: 20, wDrodze: 21, pelny: 22, outlet: 23,
} as const;
const products: P[] = [
  { tw: T.karton, s: "KARTON-20", sales: 50, stan: 10 },
  { tw: T.paleta, s: "PALETA-10", sales: 900, stan: 0 },
  { tw: T.sztuki, s: "SZTUKI-12", sales: 30, stan: 3 },
  { tw: T.paczka, s: "PACZKA-100", sales: 2, stan: 1 },
  { tw: T.luz, s: "LUZ", sales: 150, stan: 20 },
  { tw: T.zestaw, s: "ZESTAW-A", sales: 10, stan: 0 },
  { tw: T.czesc, s: "CZESC-A", sales: 5, stan: 8 },
  { tw: T.komplet, s: "KOMPLET-B", sales: 12, stan: 2 },
  { tw: T.wKomplecie, s: "CZESC-B", sales: 9, stan: 0 },
  { tw: T.zbiorczy, s: "ZBIORCZY-C", sales: 0, stan: 0 },
  { tw: T.zb1, s: "CZESC-C1", sales: 24, stan: 0 },
  { tw: T.zb2, s: "CZESC-C2", sales: 12, stan: 0 },
  { tw: T.osobny, s: "OSOBNY-D", sales: 8, stan: 0 },
  { tw: T.wOsobnym, s: "CZESC-D", sales: 6, stan: 0 },
  { tw: T.naProsbe, s: "PROSBA-E", sales: 20, stan: 0 },
  { tw: T.naProsbeBez, s: "PROSBA-F", sales: 20, stan: 0 },
  { tw: T.wykluczony, s: "WYKL-G", sales: 20, stan: 0 },
  { tw: T.minimum, s: "MINIMUM-H", sales: 10, stan: 20 },
  { tw: T.wycofany, s: "CZESCIOWA-I", sales: 0, stan: 0 },
  { tw: T.rezerwacja, s: "REZERWACJA-J", sales: 10, stan: 12, rez: 5 },
  { tw: T.wDrodze, s: "WDRODZE-10", sales: 100, stan: 0, zd: 4 },
  { tw: T.pelny, s: "PELNY-K", sales: 10, stan: 100 },
  { tw: T.outlet, s: "OUTLET-L", sales: 30, stan: 0, nazwa: "Uchwyt OUTLET" },
];
const name = (p: P) => p.nazwa ?? `Towar ${p.s}`;

const zdDocs: Array<{ dok_Id: number; dok_NrPelny: string; dok_Uwagi: string; dok_Status: number; dok_OdbiorcaId: number; dok_DataWyst: string; dok_Pozycja: unknown[] }> = [];
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const send = (body: unknown, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/orders/zd/estimate") {
    const days = Number(url.searchParams.get("dniZapasu") ?? 30);
    const [od, doo] = [url.searchParams.get("dataOd")!, url.searchParams.get("dataDo")!];
    const window = Math.round((Date.parse(doo) - Date.parse(od)) / DAY) + 1;
    const only = Number(url.searchParams.get("towarId") ?? 0);
    const pozycje = products.filter((p) => !only || p.tw === only).map((p) => {
      const sales = Math.round((p.sales * window) / 30);
      const dostepne = p.stan - (p.rez ?? 0);
      return { tw_Id: p.tw, tw_Symbol: p.s, tw_Nazwa: name(p), tw_IdGrupa: GRUPA, grt_Nazwa: "Grupa testowa", tw_Stan: p.stan, tw_StanRez: p.rez ?? 0, dostepne, sprzedazOkres: sales, wzNiepowiazaneOkres: 0, sprzedazDziennie: sales / window, celZapasu: (sales / window) * days, otwarteZkBezRez: 0, otwarteZkZarezerwowane: p.rez ?? 0, otwarteZd: p.zd ?? 0, doZamowienia: 0 };
    });
    return send({ data: { parametry: { dataOd: od, dataDo: doo, dniOkresu: window, dniZapasu: days, grupaId: GRUPA, tylkoBraki: false }, pozycje }, pagination: { page: 1, pageSize: 500, totalCount: pozycje.length, totalPages: 1 } });
  }
  if (url.pathname === "/orders/zd/estimate/zk") {
    const tw = Number(url.searchParams.get("towarId"));
    const pozycje = tw === T.rezerwacja ? [{ dok_Id: 500, dok_NrPelny: "ZK 5/M/01/2026", dok_Status: 7, dok_OdbiorcaId: 700, ob_Ilosc: 5, bezRezerwacji: false }] : [];
    return send({ data: { podsumowanie: {}, pozycje }, pagination: { page: 1, pageSize: 200, totalCount: pozycje.length, totalPages: 1 } });
  }
  if (url.pathname === "/documents/zd/create" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { kontrahentId: number; uwagi: string; pozycje: Array<{ towarId: number; ilosc: number; cenaNetto?: number }> };
      const doc = { dok_Id: 1000 + zdDocs.length, dok_NrPelny: `ZD ${1000 + zdDocs.length}/M/01/2026`, dok_Uwagi: b.uwagi, dok_Status: 6, dok_OdbiorcaId: b.kontrahentId, dok_DataWyst: key(0), dok_Pozycja: b.pozycje.map((p, i) => ({ ob_Id: i + 1, ob_TowId: p.towarId, tw_Id: p.towarId, ob_Ilosc: p.ilosc, ob_CenaNetto: p.cenaNetto ?? 1 })) };
      zdDocs.push(doc);
      send({ data: doc }, 201);
    });
    return;
  }
  if (url.pathname === "/documents/zd") return send({ data: zdDocs, pagination: { page: 1, pageSize: 200, totalCount: zdDocs.length, totalPages: 1 } });
  const one = url.pathname.match(/^\/documents\/zd\/(\d+)$/);
  if (one) return send({ data: zdDocs.find((d) => d.dok_Id === Number(one[1])) });
  if (url.pathname === "/documents/fs") return send({ data: [{ dok_DataWyst: key(-1) }], pagination: { totalPages: 1 } });
  return send({ data: [], pagination: { page: 1, pageSize: 200, totalCount: 0, totalPages: 1 } });
});

let failed = 0;
const eq = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? "ok  " : "BŁĄD", what, ok ? "" : `jest ${JSON.stringify(got)}, ma być ${JSON.stringify(want)}`);
};

async function seed(db: pg.Client) {
  const q = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
  await q(`TRUNCATE app_users, suppliers, sales_people, individual_orders, zd_estimate_packaging, zd_product_pairs, zd_product_boms, zd_estimate_on_request, zd_estimate_exclusions, zd_estimate_min_stock, zd_estimate_supplier_scopes, stock_watch_runs, zd_sales_profiles, vacations CASCADE`);
  const sup = async (nazwa: string, kh: number, next: string | null) => {
    const id = (await q(`INSERT INTO suppliers (name, location, subiekt_kh_id, stock_raw, interval_raw, interval_weeks, min_order_value, min_order_currency, extra_info) VALUES ($1, 'POLSKA', $2, '1 MIESIĄC', '2 TYGODNIE', 2, 500, 'EUR', 'Sklep:\nlogin: demo\nZx9-tajne\nRabat 5%') RETURNING id`, [nazwa, kh]))[0].id as string;
    await q(`INSERT INTO supplier_schedules (supplier_id, computed_next_date) VALUES ($1, $2) ON CONFLICT (supplier_id) DO UPDATE SET computed_next_date = $2`, [id, next]);
    return id;
  };
  const alfa = await sup("Alfa Testowa", KH, key(0));
  const beta = await sup("Beta Testowa", KH + 1, key(60));
  await q(`INSERT INTO zd_estimate_supplier_scopes (supplier_id, mode, grupa_id, label) VALUES ($1, 'grupa', $2, 'Grupa testowa')`, [alfa, GRUPA]);
  for (const [tw, n, label, mode, mult] of [[T.karton, 20, "karton", "packages", null], [T.paleta, 10, "op.", "packages", 48], [T.sztuki, 12, "paczka", "pieces_multiple", null], [T.wDrodze, 10, "op.", "packages", null]] as const) {
    await q(`INSERT INTO zd_estimate_packaging (subiekt_tw_id, units_per_package, package_label, document_unit_mode, order_multiple) VALUES ($1,$2,$3,$4,$5)`, [tw, n, label, mode, mult]);
  }
  await q(`INSERT INTO zd_product_pairs (pack_tw_id, piece_tw_id, units_per_pack, pack_symbol, piece_symbol) VALUES ($1,$2,100,'PACZKA-100','LUZ')`, [T.paczka, T.luz]);
  for (const [parent, symbol, alloc, target, parts] of [
    [T.zestaw, "ZESTAW-A", "explode", "components", [[T.czesc, "CZESC-A", 2]]],
    [T.komplet, "KOMPLET-B", "separate", "kit_only", [[T.wKomplecie, "CZESC-B", 1]]],
    [T.zbiorczy, "ZBIORCZY-C", "separate", "kit_from_components", [[T.zb1, "CZESC-C1", 1], [T.zb2, "CZESC-C2", 1]]],
    [T.osobny, "OSOBNY-D", "separate", "as_sold", [[T.wOsobnym, "CZESC-D", 1]]],
  ] as const) {
    const id = (await q(`INSERT INTO zd_product_boms (parent_tw_id, parent_symbol, demand_allocation, purchase_target, stock_as_cover) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [parent, symbol, alloc, target, alloc === "explode"]))[0].id;
    for (const [c, s, n] of parts) await q(`INSERT INTO zd_product_bom_components (bom_id, component_tw_id, component_symbol, qty_per_parent) VALUES ($1,$2,$3,$4)`, [id, c, s, n]);
  }
  for (const p of products) await q(`INSERT INTO subiekt_products (subiekt_tw_id, symbol, name) VALUES ($1,$2,$3) ON CONFLICT (subiekt_tw_id) DO UPDATE SET symbol = $2, name = $3`, [p.tw, p.s, name(p)]);
  await q(`UPDATE suppliers SET mails = E'https://sklep.example\nLogin: demo\nHasło: Zx9-tajne' WHERE id = $1`, [alfa]);
  await q(`INSERT INTO supplier_subiekt_kh_aliases (supplier_id, subiekt_kh_id) VALUES ($1, $2)`, [alfa, KH + 500]);
  await q(`INSERT INTO zd_estimate_on_request (subiekt_tw_id) VALUES ($1), ($2)`, [T.naProsbe, T.naProsbeBez]);
  await q(`INSERT INTO zd_estimate_exclusions (subiekt_tw_id) VALUES ($1)`, [T.wykluczony]);
  await q(`INSERT INTO zd_estimate_min_stock (subiekt_tw_id, min_stock_szt) VALUES ($1, 40)`, [T.minimum]);
  const jan = (await q(`INSERT INTO sales_people (name, email) VALUES ('Jan Wymyślony', 'jan@example.com') RETURNING id`))[0].id;
  const ask = async (supplier: string, tw: number, qty: string, extra: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = { supplier_id: supplier, sales_person_id: jan, symbol: products.find((p) => p.tw === tw)!.s, products: name(products.find((p) => p.tw === tw)!), quantity: qty, status: "Nowe", subiekt_tw_id: tw, sales_client_name: "Gabinet Próbny", ...extra };
    const cols = Object.keys(row);
    return (await q(`INSERT INTO individual_orders (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`, Object.values(row)))[0].id as string;
  };
  const prosby = {
    naProsbe: await ask(alfa, T.naProsbe, "3"),
    czesciowa: await ask(alfa, T.wycofany, "10", { sales_cancelled_at: new Date().toISOString(), sales_cancelled_quantity: "4" }),
    rezerwacja: await ask(alfa, T.rezerwacja, "5", { source_zk_number: "ZK 5/M/01/2026", sales_client_kh_id: 700 }),
    pelny: await ask(alfa, T.pelny, "4"),
    wstrzymana: await ask(alfa, T.pelny, "7", { procurement_flag: "11111111-1111-4111-8111-111111111104" }),
    // Dwie prośby na ten sam towar w paczkach po 12: jedna czeka na decyzję zakupów, więc nie wolno jej kupić razem z drugą.
    sztuki: await ask(alfa, T.sztuki, "2"),
    sztukiWstrzymana: await ask(alfa, T.sztuki, "30", { procurement_flag: "11111111-1111-4111-8111-111111111104" }),
    beta: await ask(beta, T.osobny, "2", { procurement_flag: "11111111-1111-4111-8111-111111111101" }),
  };
  await q(`INSERT INTO stock_watch_runs (run_date, sales_end_date, status) VALUES ($1, $2, 'ok')`, [key(0), key(-1)]);
  const user = (await q(`SELECT id, email FROM profiles LIMIT 1`))[0] ?? (await q(`WITH u AS (INSERT INTO app_users (id, email, password_hash) VALUES (gen_random_uuid(), 'zakupy@example.com', 'x') RETURNING id) INSERT INTO profiles (id, email, role) SELECT id, 'zakupy@example.com', 'admin' FROM u ON CONFLICT (id) DO UPDATE SET role = 'admin' RETURNING id, email`))[0];
  return { alfa, prosby, user: user as { id: string; email: string } };
}

async function main() {
  await new Promise<void>((ok) => server.listen(PORT, "127.0.0.1", ok));
  const db = new pg.Client(process.env.DATABASE_URL);
  await db.connect();
  const { alfa, prosby, user } = await seed(db);
  const { FIRMA_VIEWS, parseFirmaParams } = await import("../src/lib/services/firma-views");
  const { zdSprawdz, zdUtworz, zdOznacz } = await import("../src/lib/services/firma-kreator");
  const { forgetRequest, requestKey } = await import("../src/lib/once-per-request");
  const { loadSupplierOrderContext, refreshStockWatchSupplier, runSupplierZdOrder } = await import("../src/lib/stock-watch/worker");
  const { buildZdCreatePreviewFromOrderable } = await import("../src/lib/orders/zd-estimate-create-zd");
  const { buildIndividualEstimateExtras, individualExtraPiecesMap } = await import("../src/lib/orders/zd-estimate-individual");
  const { resolveProsbaReservationDedupeMaps } = await import("../src/lib/orders/zd-estimate-prosba-reservation-overlap");
  const read = async (view: string, search: string) => (await FIRMA_VIEWS[view]!(parseFirmaParams(new URLSearchParams(search)))) as never as Record<string, never> & { pozycje: { lista: Line[] }; prosby: Req[]; lista: Req[]; stan: string };
  type Line = { symbol: string; twId: number; ilosc: number; jednostka: string; sztuk: number; ostrzezenia: string[]; dlaczegoTyle: string[] };
  type Req = { id: string; potrzeba: number; flagaZakupow: string | null; podpowiedz: { wynik: string; zamowienie: string | null } | null };

  // 1. Odczyt nie zapisuje niczego, nawet profilu sprzedaży.
  // Numer transakcji rośnie przy każdym zapisie, także takim, którego błąd ktoś połknął.
  const writes = async () => (await db.query("SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS x")).rows[0].x;
  const before = await writes();
  const sheet = await read("kreator", "dostawca=alfa testowa&limit=200");
  eq("odczyt policzony", sheet.stan, "policzone");
  await read("prosby", "limit=200");
  eq("odczyty kreator i prosby niczego nie zapisały", await writes(), before);
  await db.query("UPDATE suppliers SET updated_at = now()");
  eq("próba kontrolna: zapis jest widoczny", (await writes()) !== before, true);
  const got = Object.fromEntries(sheet.pozycje.lista.map((l) => [l.symbol, [l.ilosc, l.jednostka, l.sztuk]]));
  console.log(JSON.stringify(got));
  if (process.argv.includes("--pokaz")) console.log(JSON.stringify(sheet, null, 1));

  // 1a. Pełny odczyt: każdy towar zakresu, w partiach, z tego samego wyliczenia; też niczego nie zapisuje.
  const beforeFull = await writes();
  type Full = { stan: string; obliczenie: string; stron: number; razem: number; wszystkieTwId: number[]; pozycje: Array<{ twId: number; symbol: string; naLiscie: boolean; dlaczegoNie: string | null; ilosc: { naZd: number; sztuk: number } | null; opakowanie: { krokZd: number; krokSztuk: number }; rezerwacje: Array<{ zk: string; sztuk: number }> | null; zapas: { dostepne: number } }> };
  const full = (await read("kreator_pelny", "dostawca=alfa testowa&limit=7")) as unknown as Full;
  const parts = [...full.pozycje];
  for (let s = 2; s <= full.stron; s += 1) parts.push(...((await read("kreator_pelny", `dostawca=alfa testowa&limit=7&strona=${s}&obliczenie=${full.obliczenie}`)) as unknown as Full).pozycje);
  eq(`pełny odczyt niczego nie zapisał (${full.stron} partii)`, await writes(), beforeFull);
  eq("każdy towar zakresu jest dokładnie raz", parts.map((x) => x.twId), products.map((x) => x.tw).sort((a, b) => a - b));
  eq("te same ilości co odczyt kreator", parts.filter((x) => x.ilosc).map((x) => [x.twId, x.ilosc!.naZd, x.ilosc!.sztuk]), sheet.pozycje.lista.map((l) => [l.twId, l.ilosc, l.sztuk]).sort((a, b) => a[0]! - b[0]!));
  eq("każdy towar spoza listy ma powód", parts.filter((x) => !x.naLiscie && !x.dlaczegoNie).map((x) => x.symbol), []);
  const one = (symbol: string) => parts.find((x) => x.symbol === symbol)!;
  eq("wykluczony mówi, że wykluczony", one("WYKL-G").dlaczegoNie, "wykluczony z zamówień");
  eq("paleta: krok to pełna paleta", [one("PALETA-10").opakowanie.krokZd, one("PALETA-10").opakowanie.krokSztuk], [48, 480]);
  eq("sztuki w wielokrotności: krok to paczka", [one("SZTUKI-12").opakowanie.krokZd, one("SZTUKI-12").opakowanie.krokSztuk], [12, 12]);
  eq("rezerwacja ma numer zamówienia", one("REZERWACJA-J").rezerwacje?.map((x) => [x.zk, x.sztuk]), [["ZK 5/M/01/2026", 5]]);
  // Dwie sztuki pierwszej prośby są na półce, więc zostają w rachunku zapasu.
  // Wstrzymana prośba: druga ilość jest policzona od nowa bez niej, w pełnych paczkach, a nie odjęta od gotowej.
  const held = one("SZTUKI-12") as unknown as { ilosc: { naZd: number; sztuk: number; potrzebaSztuk: number }; prosby: Array<{ id: string; sztuk: number; wynik: string | null }>; bezWstrzymanychProsb: { naZd: number; sztuk: number; potrzebaSztuk: number } | null };
  eq("prośby mają wynik podpowiedzi", held.prosby.map((x) => [x.id, x.sztuk, x.wynik]).sort(), [[prosby.sztuki, 2, "nie zamawiaj"], [prosby.sztukiWstrzymana, 30, "czekaj"]].sort());
  eq("bez wstrzymanej prośby potrzeba jest mniejsza o jej sztuki, a ilość dalej w pełnych paczkach", held.bezWstrzymanychProsb && [held.ilosc.potrzebaSztuk - held.bezWstrzymanychProsb.potrzebaSztuk, held.bezWstrzymanychProsb.sztuk % 12, held.bezWstrzymanychProsb.sztuk >= held.bezWstrzymanychProsb.potrzebaSztuk], [30, 0, true]);
  eq("towar bez wstrzymanej prośby nie ma drugiej ilości", (one("PROSBA-E") as unknown as { bezWstrzymanychProsb: unknown }).bezWstrzymanychProsb, null);
  eq("partia z innego obliczenia nie skleja się z tą", ((await read("kreator_pelny", `dostawca=alfa testowa&strona=2&obliczenie=${"0".repeat(16)}`)) as unknown as Full).stan, "nowe obliczenie");
  // Prośba zmieniona w trakcie: stare ilości nie wychodzą obok nowych próśb, a po przeliczeniu wszystko jest z jednej chwili.
  const { quantity: ileBylo, procurement_flag: flagaBylo } = (await db.query("SELECT quantity, procurement_flag FROM individual_orders WHERE id = $1", [prosby.naProsbe])).rows[0] as { quantity: string; procurement_flag: string | null };
  const druga = `dostawca=alfa testowa&limit=7&strona=2&obliczenie=${full.obliczenie}`;
  await db.query("UPDATE individual_orders SET quantity = '9' WHERE id = $1", [prosby.naProsbe]);
  eq("po zmianie prośby dalsza partia nie wychodzi ze starego arkusza", ((await read("kreator_pelny", druga)) as unknown as Full).stan, "liczy się");
  const nowy = (await read("kreator_pelny", "dostawca=alfa testowa&limit=200")) as unknown as Full & { prosby: Array<Record<string, unknown>> };
  eq("nowy arkusz ma nową ilość prośby", [nowy.stan, nowy.pozycje.find((x) => x.symbol === "PROSBA-E")?.ilosc?.naZd, nowy.prosby.find((x) => x.id === prosby.naProsbe)?.ilosc], ["policzone", 9, "9"]);
  eq("pełny odczyt nie podaje klienta ani handlowca", nowy.prosby.some((x) => "klient" in x || "handlowiec" in x), false);
  eq("stary numer po przeliczeniu nie przechodzi", ((await read("kreator_pelny", druga)) as unknown as Full).stan, "nowe obliczenie");
  await db.query("UPDATE individual_orders SET quantity = $2 WHERE id = $1", [prosby.naProsbe, ileBylo]);
  await read("kreator_pelny", "dostawca=alfa testowa"); // odrzuca arkusz ze zmienioną prośbą
  const flaga = (await read("kreator_pelny", "dostawca=alfa testowa&limit=200")) as unknown as Full;
  eq("po cofnięciu zmiany odczyt znów jest policzony", flaga.stan, "policzone");
  await db.query("UPDATE individual_orders SET procurement_flag = '11111111-1111-4111-8111-111111111104' WHERE id = $1", [prosby.naProsbe]);
  const poFladze = (await read("kreator_pelny", `dostawca=alfa testowa&limit=200&strona=2&obliczenie=${flaga.obliczenie}`)) as unknown as Full;
  eq("zmiana samej flagi zakupów też unieważnia arkusz", poFladze.stan, "liczy się");
  await db.query("UPDATE individual_orders SET procurement_flag = $2 WHERE id = $1", [prosby.naProsbe, flagaBylo]);
  await read("kreator_pelny", "dostawca=alfa testowa");

  // 2. Ekran Kreatora: to, co poszłoby w „Utwórz ZD”, z tych samych danych Subiekta.
  const ctx = await loadSupplierOrderContext(alfa);
  if (ctx.status !== "ok") throw new Error(ctx.status);
  const run = await runSupplierZdOrder({ ...ctx });
  if (!run.ok) throw new Error(run.message);
  const { engine, list } = run;
  const extras = buildIndividualEstimateExtras({ orders: engine.pendingIndividuals ?? [], lines: engine.result.pozycje, pairs: engine.productPairs, boms: engine.bomRefs, teethTwIds: engine.teethTwIds });
  const dedupe = resolveProsbaReservationDedupeMaps(extras.byTwId, engine.prosbaReservedByTwId ?? new Map());
  void individualExtraPiecesMap;
  const screen = buildZdCreatePreviewFromOrderable(list.lines.map((l) => l.line), engine.packagingLookup, dedupe.extraByTwId, null, list.extraOnlyTwIds, engine.extrasPolicy, dedupe.stockNeedReliefByTwId, dedupe.extraOverlapByTwId, engine.minStockByTwId);
  const pick = (rows: Array<{ twId: number; ilosc: number; sztuk: number }>) => rows.map((r) => [r.twId, r.ilosc, r.sztuk]).sort((a, b) => a[0]! - b[0]!);
  eq(`te same ilości co ekran Kreatora (${screen.lines.length} pozycji)`, pick(sheet.pozycje.lista), pick(screen.lines.map((l) => ({ twId: l.twId, ilosc: l.ilosc, sztuk: Number(l.piecesArriving) }))));

  // 3. Nocna analiza.
  await refreshStockWatchSupplier(alfa);
  const night = (await db.query("SELECT subiekt_tw_id AS tw, order_zd_units::float AS u, order_pieces::float AS p, order_unit_label AS label FROM stock_watch_items WHERE supplier_id = $1 AND in_order AND order_zd_units > 0", [alfa])).rows;
  eq("te same ilości co nocna analiza", pick(sheet.pozycje.lista), pick(night.map((n) => ({ twId: n.tw, ilosc: n.u, sztuk: n.p }))));
  eq("ta sama jednostka co nocna analiza", sheet.pozycje.lista.filter((l) => night.find((n) => n.tw === l.twId)?.label.replace(/\.$/, "") !== l.jednostka.replace(/\.$/, "")).map((l) => l.symbol), []);

  // 4. Reguły: czego nie ma na liście i w jakiej jednostce jest reszta.
  for (const s of ["LUZ", "ZESTAW-A", "CZESC-B", "CZESC-C1", "CZESC-C2", "PROSBA-F", "WYKL-G", "PELNY-K", "OUTLET-L"]) eq(`${s} nie jest zamawiany`, s in got, false);
  for (const s of ["KARTON-20", "PALETA-10", "SZTUKI-12", "PACZKA-100", "CZESC-A", "KOMPLET-B", "ZBIORCZY-C", "OSOBNY-D", "CZESC-D", "MINIMUM-H"]) eq(`${s} jest zamawiany`, s in got, true);
  eq("na prośbę: dokładnie tyle, o ile prosi handlowiec", got["PROSBA-E"], [3, "szt.", 3]);
  eq("prośba częściowo wycofana: zostaje 6 z 10", got["CZESCIOWA-I"], [6, "szt.", 6]);
  eq("karton: sztuki to ilość razy 20", got["KARTON-20"]![2], (got["KARTON-20"]![0] as number) * 20);
  eq("paleta: pełne 48 opakowań", (got["PALETA-10"]![0] as number) % 48, 0);
  eq("sztuki: pełne 12", [(got["SZTUKI-12"]![0] as number) % 12, got["SZTUKI-12"]![1]], [0, "szt."]);
  eq("każda pozycja ma wyjaśnienie", sheet.pozycje.lista.filter((l) => !l.dlaczegoTyle.length).length, 0);
  const why = (await read("kreator", "dostawca=alfa testowa&q=luz")) as never as { nieZamawiane: { lista: Array<{ symbol: string; dlaczegoNie: string }> } };
  eq("dlaczego nie zamawiamy sztuki z pary", why.nieZamawiane.lista.find((x) => x.symbol === "LUZ")?.dlaczegoNie.includes("PACZKA-100"), true);

  // 5. Prośby: teraz, czekać, nie zamawiać.
  const req = new Map((await read("prosby", "limit=200")).lista.map((r) => [r.id, r]));
  const wynik = (id: string) => req.get(id)?.podpowiedz?.wynik;
  eq("prośba przy terminie głównym: teraz, główne", [wynik(prosby.naProsbe), req.get(prosby.naProsbe)?.podpowiedz?.zamowienie], ["zamów teraz", "główne"]);
  eq("prośba częściowo wycofana: potrzeba 6", req.get(prosby.czesciowa)?.potrzeba, 6);
  eq("towar na półce: nie zamawiaj", wynik(prosby.pelny), "nie zamawiaj");
  eq("wstrzymana: czekaj, flaga ma nazwę", [wynik(prosby.wstrzymana), req.get(prosby.wstrzymana)?.flagaZakupow], ["czekaj", "Wstrzymane"]);
  eq("pilna daleko od terminu: teraz, uzupełniające", [wynik(prosby.beta), req.get(prosby.beta)?.podpowiedz?.zamowienie], ["zamów teraz", "uzupełniające"]);

  // 6. Hasło z karty dostawcy nie wychodzi z OnTime.
  const cards = JSON.stringify([await read("dostawcy", "dostawca=alfa"), await FIRMA_VIEWS.dane!(parseFirmaParams(new URLSearchParams("tabela=suppliers&dostawca=alfa")))]);
  eq("hasło i login z karty dostawcy nie wychodzą, reszta uwag tak", [cards.includes("Zx9-tajne"), cards.includes("demo"), cards.includes("Rabat 5%")], [false, false, true]);

  // 7. Zapis.
  const writer = { id: user.id, role: "admin" as const, email: user.email };
  const lines = sheet.pozycje.lista.map((l) => ({ twId: l.twId, symbol: l.symbol, nazwa: `Towar ${l.symbol}`, ilosc: l.ilosc, jednostka: l.jednostka, sztuk: l.sztuk }));
  const order = { kontrahent: KH, pozycje: lines, prosby: [prosby.naProsbe, prosby.czesciowa, prosby.rezerwacja], zamowienie: "główne" };
  const refused = async (what: string, input: object, part: string) => {
    const msg = await zdSprawdz(input as never).then(() => "przeszło", (e: Error) => e.message);
    eq(`${what}: zatrzymane`, msg.includes(part), true);
    if (!msg.includes(part)) console.log("    ", msg);
  };
  const change = (symbol: string, p: object) => ({ ...order, pozycje: lines.map((l) => (l.symbol === symbol ? { ...l, ...p } : l)) });
  await refused("20 zamiast 1 kartonu", change("KARTON-20", { ilosc: 20, sztuk: 20, jednostka: "szt." }), "KARTON-20: na ZD wpisuje się opakowania");
  await refused("sztuka z pary", { ...order, pozycje: [...lines, { twId: T.luz, symbol: "LUZ", ilosc: 100, jednostka: "szt.", sztuk: 100, powod: "x" }] }, "PACZKA-100");
  await refused("składnik kompletu", { ...order, pozycje: [...lines, { twId: T.wKomplecie, symbol: "CZESC-B", ilosc: 1, jednostka: "szt.", sztuk: 1, powod: "x" }] }, "KOMPLET-B");
  await refused("inna ilość bez powodu", change("OSOBNY-D", { ilosc: 77, sztuk: 77 }), "Kreator policzył");
  await refused("na prośbę bez prośby", { ...order, prosby: [prosby.czesciowa, prosby.rezerwacja] }, "tylko na prośbę");
  await refused("prośba bez towaru w zamówieniu", { ...order, prosby: [...order.prosby, prosby.pelny] }, "Prośby bez swojego towaru");
  await refused("cudza prośba", { ...order, prosby: [prosby.beta] }, "nie czekają u tego dostawcy");
  await refused("symbol jednego towaru z numerem drugiego", change("KARTON-20", { twId: T.pelny }), "KARTON-20: numer");
  await refused("bez jednostki", change("KARTON-20", { jednostka: "" }), "jednostka");
  const { plan } = (await zdSprawdz(order)) as { plan: { przesunieHarmonogram: boolean; tworzyKreator: boolean; ostrzezenia: string[]; prosby: Array<{ id: string; produkt: string; sztuk: number }> } };
  eq("plan: Kreator, harmonogram się przesunie, 3 prośby", [plan.tworzyKreator, plan.przesunieHarmonogram, plan.prosby.length], [true, true, 3]);
  eq("plan mówi o prośbach zostawionych na później", plan.ostrzezenia.some((o) => o.includes("zostają na później") && o.includes("PELNY-K")), true);
  const drugi = (await zdSprawdz({ ...order, kontrahent: KH + 500 })) as { plan: { tworzyKreator: boolean } };
  eq("dodatkowy kontrahent dostawcy: ZD nie idzie Kreatorem, który wystawiłby je na głównego", drugi.plan.tworzyKreator, false);
  eq("i Kreator go odmawia", await zdUtworz({ ...order, kontrahent: KH + 500, znak: "[AI-42]" }, writer).then(() => "utworzył", (e: Error) => e.message), "Tego dostawcy nie ma w Kreatorze.");
  eq("sama kontrola nie tworzy ZD", zdDocs.length, 0);
  const bylo = (await db.query("SELECT quantity FROM individual_orders WHERE id = $1", [prosby.rezerwacja])).rows[0].quantity as string;
  const cheaper = { ...order, znak: "[AI-41]", uwagi: "próba", pozycje: lines.map((l) => (l.symbol === "KOMPLET-B" ? { ...l, cenaNetto: 12.5 } : l)) };
  const [a, b] = await Promise.all([zdUtworz(cheaper, writer), zdUtworz(cheaper, writer)]);
  eq("dwa polecenia naraz: jedno ZD", [zdDocs.length, a.numer === b.numer], [1, true]);
  forgetRequest("firma-zd", requestKey("AI-41".padStart(8, "0"))); // restart OnTime: pamięć procesu jest pusta
  const po = await zdUtworz(cheaper, writer);
  eq("ten sam znak po restarcie: to samo ZD, a nie drugie", [zdDocs.length, po.numer], [1, a.numer]);
  const doc = zdDocs[0]!;
  const onDoc = Object.fromEntries((doc.dok_Pozycja as Array<{ ob_TowId: number; ob_Ilosc: number; ob_CenaNetto: number }>).map((p) => [p.ob_TowId, p]));
  eq("na ZD są te same ilości, co w zgodzie", pick(Object.values(onDoc).map((p) => ({ twId: p.ob_TowId, ilosc: p.ob_Ilosc, sztuk: 0 }))), pick(lines.map((l) => ({ ...l, sztuk: 0 }))));
  eq("cena spoza kartoteki trafiła na ZD, znak jest w uwagach", [onDoc[T.komplet]!.ob_CenaNetto, doc.dok_Uwagi.startsWith("[AI-41]")], [12.5, true]);
  await db.query("UPDATE individual_orders SET quantity = '30' WHERE id = $1", [prosby.rezerwacja]); // handlowiec zmienił prośbę już po ZD
  const czesc = await zdOznacz({ ...order, zamowienie: "uzupełniające", stanProsb: plan.prosby }, writer);
  eq("prośba zmieniona po ZD dalej czeka, reszta jest zamówiona", [czesc.oznaczone, czesc.uwagi.length, (await db.query("SELECT status FROM individual_orders WHERE id = $1", [prosby.rezerwacja])).rows[0].status], [2, 1, "Nowe"]);
  await db.query("UPDATE individual_orders SET status = 'Nowe' WHERE id = ANY($1)", [order.prosby]);
  await db.query("UPDATE individual_orders SET quantity = $2 WHERE id = $1", [prosby.rezerwacja, bylo]);
  const mark = await zdOznacz({ ...order, stanProsb: plan.prosby }, writer);
  eq("oznaczone 3 prośby, bez uwag", [mark.oznaczone, mark.uwagi], [3, []]);
  const state = (await db.query("SELECT id, status FROM individual_orders WHERE supplier_id = $1", [alfa])).rows as Array<{ id: string; status: string }>;
  eq("prośby zostawione na później dalej czekają", [prosby.pelny, prosby.wstrzymana].map((id) => state.find((s) => s.id === id)?.status), ["Nowe", "Nowe"]);
  const next = async () => (await db.query("SELECT order_date::text AS o, computed_next_date::text AS n FROM supplier_schedules WHERE supplier_id = $1", [alfa])).rows[0];
  const plan1 = await next();
  eq("harmonogram: zamówione dziś, następny termin w przyszłości", [plan1.o === key(0), plan1.n > key(0)], [true, true]);
  const again = await zdOznacz(order, writer);
  eq("ponowne oznaczenie niczego nie zmienia", [again.oznaczone, await next()], [0, plan1]);
  await refused("drugi raz te same prośby", order, "już nie czekają");

  // 7a. Czas dostawy z pozycji ZD: braki u dostawcy go nie wydłużają.
  const { loadSubiektLineLeadBySupplier } = await import("../src/lib/data/subiekt-automat-lead");
  const testowy = async (name: string, kh: number) => (await db.query("INSERT INTO suppliers (name, location, subiekt_kh_id) VALUES ($1, 'POLSKA', $2) RETURNING id", [name, kh])).rows[0].id as string;
  const [gamma, delta, epsilon] = [await testowy("Gamma Testowa", KH + 10), await testowy("Delta Testowa", KH + 14), await testowy("Epsilon Testowa", KH + 14)];
  await db.query("INSERT INTO supplier_subiekt_kh_aliases (supplier_id, subiekt_kh_id) VALUES ($1, $2), ($3, $4)", [gamma, KH + 13, delta, KH + 11]);
  let nr = 900_000;
  const dok = async (typ: number, kh: number, data: string, od: number | null, linii = 0, status = 8) => {
    nr += 1;
    await db.query("INSERT INTO subiekt_purchase_docs (dok_id, typ, kh_id, data_wyst, data_mag, status, do_dok_id) VALUES ($1,$2,$3,$4,$4,$5,$6)", [nr, typ, kh, data, status, od]);
    for (let i = 1; i <= linii; i++) await db.query("INSERT INTO zd_purchase_lines (dok_id, subiekt_tw_id, dok_date, kh_id, qty) VALUES ($1,$2,$3,$4,1)", [nr, i, data, kh]);
    return nr;
  };
  await db.query("DELETE FROM subiekt_purchase_docs WHERE dok_id > 900000");
  await db.query("DELETE FROM zd_purchase_lines WHERE dok_id > 900000");
  const DZIS = "2027-06-20";
  // Duże ZD: część przyszła po 10 dniach, reszta (ZD resztowe) nadal czeka albo przyszła po 70 dniach.
  const duze = await dok(15, KH + 10, "2027-03-01", null, 60);
  await dok(1, KH + 10, "2027-03-11", duze);
  await dok(15, KH + 10, "2027-03-11", duze, 5, 6);
  const drugie = await dok(15, KH + 13, "2027-03-02", null, 40); // drugi kontrahent tego samego dostawcy
  const reszta = await dok(15, KH + 13, "2027-03-14", drugie, 3);
  await dok(1, KH + 13, "2027-03-14", drugie);
  await dok(1, KH + 13, "2027-05-31", reszta); // niepewna data późniejszej faktury nie skreśla pierwszej dostawy
  // Pięć ZD po jednej pozycji na towar, którego dostawca nie miał.
  for (let i = 0; i < 5; i++) await dok(1, KH + 10, `2027-05-1${i}`, await dok(15, KH + 10, `2027-03-1${i}`, null, 1));
  // Nie liczą się: faktura z ostatniego dnia miesiąca, z przyszłości, innego kontrahenta i ZD sprzed roku.
  await dok(1, KH + 10, "2027-04-30", await dok(15, KH + 10, "2027-04-01", null, 50));
  await dok(1, KH + 10, "2027-06-25", await dok(15, KH + 10, "2027-04-02", null, 50));
  await dok(1, KH + 11, "2027-04-05", await dok(15, KH + 10, "2027-04-03", null, 50));
  await dok(1, KH + 10, "2026-06-04", await dok(15, KH + 10, "2026-06-01", null, 50));
  await dok(1, KH + 14, "2027-04-05", await dok(15, KH + 14, "2027-04-01", null, 80)); // kontrahent wspólny dla dwóch dostawców
  await dok(1, KH + 11, "2027-04-08", await dok(15, KH + 11, "2027-04-05", null, 7));
  const linie = await loadSubiektLineLeadBySupplier([gamma, delta, epsilon], DZIS);
  eq("czas dostawy z pozycji: braki, wspólny kontrahent i niepewne daty nie liczą się", [linie.get(gamma), linie.get(delta), linie.get(epsilon) ?? null], [{ p50: 10, p90: 12, count: 105 }, { p50: 3, p90: 3, count: 7 }, null]);
  eq("czas dostawy z pozycji: pusta lista dostawców", (await loadSubiektLineLeadBySupplier([], DZIS)).size, 0);

  await Promise.all(later);
  // 8. Subiekt nie odpowiada: bez ilości i z powodem dla człowieka.
  server.close();
  server.closeAllConnections();
  const down = (await read("kreator", "dostawca=alfa testowa")) as unknown as { stan: string; uwaga: string; pozycje?: unknown };
  eq("bez Subiekta: nie policzono, żadnych ilości", [down.stan, down.pozycje === undefined, down.uwaga.includes("fetch failed")], ["nie policzono", true, false]);
  console.log("    ", down.uwaga);
  await db.end();
  const { getPool } = await import("../src/lib/db/pool");
  await getPool().end();
  console.log(failed ? `NIE PRZESZŁO: ${failed}` : "WSZYSTKO ZGODNE");
  process.exit(failed ? 1 : 0);
}

void main().catch((e) => { console.error(e); process.exit(1); });
