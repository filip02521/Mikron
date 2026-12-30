/**
 * Czynności firmy AI (`firma-action-list.ts`) przez prawdziwy adres `/api/firma/zapis` działającego OnTime, na pustej bazie testowej:
 * każda najpierw `sprawdz` (nic się nie zmienia), potem zapis, potem powtórka, która nie może zapisać drugi raz. Dane są wymyślone.
 *   DATABASE_URL=…/<baza_test> FIRMA_URL=http://127.0.0.1:3050 FIRMA_TOKEN=… npx tsx scripts/verify-firma-czynnosci.ts
 * Baza musi mieć nazwę kończącą się na „_test”. Czynności, które wymagają Subiekta albo Gmaila, mają odmówić i niczego nie zmienić.
 */
import pg from "pg";

if (!/\/[\w-]+_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL musi wskazywać bazę …_test");
const URL_ = `${process.env.FIRMA_URL}/api/firma/`;
const headers = { authorization: `Bearer ${process.env.FIRMA_TOKEN}`, "content-type": "application/json" };
const db = new pg.Client(process.env.DATABASE_URL);
type Json = Record<string, unknown>;
const jeden = async <T = Json>(sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0] as T;
const id = async (sql: string, args: unknown[] = []) => (await jeden<{ id: string }>(sql, args)).id;

const zapis = async (body: Json) => {
  const r = await fetch(`${URL_}zapis`, { method: "POST", headers, body: JSON.stringify(body) });
  return { kod: r.status, ...((await r.json()) as Json) } as Json & { kod: number };
};
let bledy = 0;
let zgod = 0;
const sesja = Date.now().toString(36);
const zgoda = () => `${sesja}-${++zgod}`;
const zrobione = new Set<string>();
const sprawdz = (ok: unknown, co: string, wiecej?: unknown) => {
  if (!ok) bledy++;
  console.log(ok ? "  ok " : "BŁĄD ", co, ok ? "" : JSON.stringify(wiecej ?? "").slice(0, 700));
};
/** Zrzut całej bazy jako suma wierszy i zmian: `sprawdz` i odmowa nie mogą ruszyć żadnej tabeli. */
const slad = async () => {
  const { rows } = await db.query("SELECT relname FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname NOT LIKE '%cron%' AND relname <> 'product_events' ORDER BY 1");
  const parts = await Promise.all(rows.map(async (r) => `${r.relname}:${(await jeden<{ h: string }>(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM public."${r.relname}" t`)).h}`));
  return parts.join("\n");
};
const roznice = (a: string, b: string) => a.split("\n").filter((x, i) => x !== b.split("\n")[i]).map((x) => x.split(":")[0]);

async function czynnosc(operacja: string, pola: Json, po: (w: Json) => boolean | Promise<boolean>) {
  zrobione.add(operacja);
  const s0 = await slad();
  const p = await zapis({ operacja, ...pola, sprawdz: true });
  const s1 = await slad();
  if (p.kod !== 200 || s0 !== s1) return sprawdz(false, `${operacja}: podgląd`, { ...p, zmienil: roznice(s0, s1) });
  const ta = { operacja, ...pola, odcisk: p.odcisk, zgoda: zgoda() };
  const w = await zapis(ta);
  if (w.kod !== 200) return sprawdz(false, `${operacja}: zapis`, w);
  sprawdz(await po(w), `${operacja}: zapisane`, w);
  await new Promise((r) => setTimeout(r, 400)); // katalog dostawców towaru dopisuje się po odpowiedzi
  const s2 = await slad();
  const taSama = await zapis(ta);
  const jeszcze = await zapis({ ...ta, zgoda: zgoda() });
  const s3 = await slad();
  const bezZmiany = JSON.stringify((w as { przed: unknown }).przed) === JSON.stringify((w as { po: unknown }).po);
  sprawdz(s2 === s3 && JSON.stringify(taSama) === JSON.stringify(w) && (jeszcze.kod === 409 || bezZmiany), `${operacja}: powtórka nic nie zapisuje`, { taSama, jeszcze, zmienil: roznice(s2, s3) });
}
async function odmowa(operacja: string, pola: Json, kod: number, tekst: RegExp) {
  const s0 = await slad();
  const p = await zapis({ operacja, ...pola, sprawdz: true });
  const w = p.kod === 200 ? await zapis({ operacja, ...pola, odcisk: p.odcisk, zgoda: zgoda() }) : p;
  const s1 = await slad();
  sprawdz(w.kod === kod && tekst.test(String(w.error)) && s0 === s1, `${operacja}: odmowa „${String(w.error).slice(0, 90)}”`, { ...w, zmienil: roznice(s0, s1) });
  if (kod !== 400 && kod !== 404) zrobione.add(operacja);
}

async function dane() {
  await db.query("TRUNCATE rol_batches, customs_dhl_shipments, oc_checks, price_list_imports, external_warehouse_zk_links, external_warehouse_notes, zd_estimate_packaging, zd_estimate_min_stock, zd_product_pairs, suppliers, sales_people, individual_orders, department_board_threads, subiekt_products, operations_notes, app_users CASCADE");
  const u = await id("INSERT INTO app_users (id, email, password_hash) VALUES (gen_random_uuid(), 'zakupy@example.com', 'x') RETURNING id");
  await db.query("INSERT INTO profiles (id, email, role) VALUES ($1, 'zakupy@example.com', 'admin') ON CONFLICT (id) DO UPDATE SET role = 'admin', email = excluded.email, must_change_password = false", [u]);
  await db.query("INSERT INTO app_settings (key, value) VALUES ('firma_ai_writer', jsonb_build_object('userId', $1::text)) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [u]);
  const alfa = await id("INSERT INTO suppliers (name, location, interval_raw, interval_weeks, notes, extra_info, mails) VALUES ('Alfa', 'POLSKA', '2 tygodnie', 2, 'MAILOWO', E'Sklep dla dealerów\nlogin: sklep\nhasło: tajne', 'biuro@alfa.example') RETURNING id");
  const beta = await id("INSERT INTO suppliers (name, location, interval_raw, interval_weeks, notes, mails) VALUES ('Beta', 'IMPORT', '6 tygodni', 6, 'MAILOWO', 'office@beta.example') RETURNING id");
  await db.query("INSERT INTO supplier_schedules (supplier_id, order_date) VALUES ($1, current_date - 7), ($2, current_date - 7)", [alfa, beta]);
  const hand = await id("INSERT INTO sales_people (name, email) VALUES ('Jagoda Próbna', 'jagoda@example.com') RETURNING id");
  for (const [tw, s] of [[501, "T-501"], [502, "T-502"], [503, "T-503"]]) await db.query("INSERT INTO subiekt_products (subiekt_tw_id, symbol, name) VALUES ($1, $2, $3)", [tw, s, `Towar ${s}`]);
  const prosba = (status: string, dost: string | null, tw: number, wiecej = "", war = "") => id(`INSERT INTO individual_orders (supplier_id, sales_person_id, symbol, products, quantity, status, subiekt_tw_id${wiecej}) VALUES ($1, $2, $3, $4, '3', $5, $6${war}) RETURNING id`, [dost, hand, `T-${tw}`, `Towar T-${tw}`, status, tw]);
  const pytanie = await id("INSERT INTO department_board_threads (kind, status, created_by, sales_person_id, title, body) VALUES ('question', 'open', $1, $2, 'Kiedy T-501?', 'Kiedy będzie T-501?') RETURNING id", [u, hand]);
  return { u, alfa, beta, hand, prosba, pytanie };
}

async function main() {
  await db.connect();
  const d = await dane();
  const spis = (await (await fetch(`${URL_}zapis`, { headers })).json()) as { operacje: string[]; czynnosci: Record<string, { opis: string }> };
  sprawdz(spis.operacje?.length > 50 && spis.czynnosci?.dostawca_dodaj?.opis, `spis: ${spis.operacje?.length} operacji`, spis);

  await czynnosc("dostawca_dodaj", { nazwa: "Gamma", rodzaj: "ZAGRANICA", coIle: "co 4 tygodnie", sposob: "mail", kontakt: "zamowienia@gamma.example", minimum: 500, minimumWaluta: "EUR" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM suppliers s JOIN supplier_schedules h ON h.supplier_id = s.id WHERE name = 'Gamma' AND min_order_value = 500 AND interval_weeks = 4 AND interval_raw = '4 tygodnie'")).n === "1");
  await odmowa("dostawca_dodaj", { nazwa: "alfa", rodzaj: "POLSKA", sposob: "mail", kontakt: "a@alfa.example" }, 409, /już jest w OnTime/);
  await odmowa("dostawca_dodaj", { nazwa: "Delta", rodzaj: "MARS" }, 400, /jedno z/);
  await odmowa("dostawca_dodaj", { nazwa: "Delta", rodzaj: "POLSKA", sposob: "mail", kontakt: "a@b.example", haslo: "x" }, 400, /Nie ma pola/);
  await odmowa("dostawca_zmien", { dostawca: "Alfa", coIle: "raz w miesiącu" }, 400, /liczba tygodni/);
  await czynnosc("dostawca_zmien", { dostawca: "Alfa", coIle: "3 tygodnie", dopisz: "Od stycznia nowy adres" }, async () => /tajne[\s\S]*nowy adres/.test((await jeden<{ notes: string }>("SELECT extra_info AS notes FROM suppliers WHERE name = 'Alfa' AND interval_weeks = 3 AND mails = 'biuro@alfa.example'"))?.notes ?? ""));
  await odmowa("dostawca_zmien", { dostawca: "Alfa", dodatkowe: "Nowe" }, 409, /dane logowania/);
  await odmowa("dostawca_zmien", { dostawca: "Alf", coIle: "1" }, 404, /Podobne: Alfa/);
  const karta = await zapis({ operacja: "dostawca_zmien", dostawca: "Alfa", coIle: "3 tygodnie", sprawdz: true });
  sprawdz(!JSON.stringify(karta).includes("tajne"), "hasło z karty dostawcy nie wychodzi w podglądzie", karta);
  await czynnosc("dostawca_urlop", { dostawca: "Beta", od: "2027-02-08", do: "2027-02-19", zamowieniaDo: "2027-02-03" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM vacations WHERE supplier_id = $1 AND active", [d.beta])).n === "1");
  await czynnosc("dostawca_zasady", { dostawca: "Alfa", godzinaOdciecia: "12:30" }, async (w) => (w.po as Json).godzinaOdciecia === "12:30");
  await odmowa("dostawca_zasady", { dostawca: "Alfa", automat: true }, 409, /strategii|backtestu/);
  await czynnosc("dostawca_aktywny", { dostawca: "Gamma", aktywny: false }, async () => (await jeden<{ a: boolean }>("SELECT is_active AS a FROM suppliers WHERE name = 'Gamma'")).a === false);
  await czynnosc("dostawca_subiekt", { dostawca: "Beta", khId: 77 }, async () => Number((await jeden<{ k: number }>("SELECT subiekt_kh_id AS k FROM suppliers WHERE id = $1", [d.beta])).k) === 77);

  await czynnosc("zamowienie_przesun", { dostawca: "Alfa", data: "2027-01-20" }, async () => (await jeden<{ s: string }>("SELECT shift_date::text AS s FROM supplier_schedules WHERE supplier_id = $1", [d.alfa])).s === "2027-01-20");
  await odmowa("zamowienie_przesun", { dostawca: "Alfa" }, 400, /data albo tygodni/);
  await odmowa("zamowienie_przesun", { dostawca: "Alfa", data: "2027-02-30" }, 400, /RRRR-MM-DD/);
  await czynnosc("harmonogram_popraw", { dostawca: "Alfa", ostatnieZamowienie: "2026-12-14" }, async () => (await jeden<{ s: string }>("SELECT order_date::text AS s FROM supplier_schedules WHERE supplier_id = $1", [d.alfa])).s === "2026-12-14");
  await czynnosc("zamowienie_oznacz", { dostawca: "Alfa" }, async () => (await jeden<{ ok: boolean }>("SELECT shift_date IS NULL AS ok FROM supplier_schedules WHERE supplier_id = $1", [d.alfa])).ok);

  const [p1, p2, p3, p4, p5, p6, p7] = [await d.prosba("Nowe", d.alfa, 501), await d.prosba("Nowe", d.alfa, 502), await d.prosba("Weryfikacja", null, 503), await d.prosba("Nowe", d.beta, 501), await d.prosba("Weryfikacja", null, 502),
    await d.prosba("Zamowione", d.beta, 502, ", sales_cancelled_at, sales_cancel_phase", ", now(), 'after_order'"), await d.prosba("Nowe", d.beta, 503, ", request_kind", ", 'informacja'")];
  await czynnosc("prosba_flaga", { prosby: [p1, p2], flaga: "Pilne", opis: "klient czeka" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM individual_orders WHERE procurement_flag_note = 'klient czeka'")).n === "2");
  await odmowa("prosba_flaga", { prosby: [p1], flaga: "Zielona" }, 404, /nie ma flagi/);
  await czynnosc("prosba_zmien", { prosba: p2, dostawca: "Beta", ilosc: 7, uwagi: "bez pośpiechu", mimoStanu: true }, async () => { const o = await jeden<Json>("SELECT * FROM individual_orders WHERE id = $1", [p2]); return o.supplier_id === d.beta && o.quantity === "7" && o.subiekt_tw_id === 502 && o.sales_request_note === "bez pośpiechu"; });
  await czynnosc("prosba_zamowiona", { prosby: [p1], jak: "uzupełniające" }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1", [p1])).s === "Zamowione");
  await odmowa("prosba_zmien", { prosba: p1, ilosc: 9 }, 500, /nie można już edytować|już/);
  await czynnosc("prosba_zweryfikuj", { prosba: p3, dostawca: "Beta", towar: "T-503", mimoStanu: true }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1 AND supplier_id = $2", [p3, d.beta])).s === "Nowe");
  await czynnosc("prosba_anuluj", { prosba: p4, wiadomosc: "Producent wycofał towar." }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1 AND procurement_cancel_note = 'Producent wycofał towar.'", [p4])).s === "Anulowane");
  await czynnosc("prosba_powod_anulowania", { prosba: p4, wiadomosc: "Producent wycofał towar, zamiennik T-502." }, async () => /zamiennik/.test((await jeden<{ s: string }>("SELECT procurement_cancel_note AS s FROM individual_orders WHERE id = $1", [p4])).s));
  await czynnosc("prosba_anuluj", { prosba: p5, wiadomosc: "Nie ma takiego towaru." }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1", [p5])).s === "Anulowane");
  await czynnosc("wycofanie_przyjmij", { prosby: [p6], towarem: "zwrot" }, async () => (await jeden<{ s: string }>("SELECT procurement_cancel_disposition AS s FROM individual_orders WHERE id = $1", [p6])).s === "return");
  await czynnosc("prosba_dostepne", { prosby: [p7] }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1", [p7])).s !== "Nowe");
  await czynnosc("prosba_dodaj", { handlowiec: "Jagoda Próbna", dostawca: "Alfa", towar: "T-503", ilosc: 4, klient: "Klient Testowy", mimoStanu: true }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM individual_orders WHERE quantity = '4' AND subiekt_tw_id = 503 AND sales_client_name = 'Klient Testowy'")).n === "1");

  await odmowa("tablica_zapytaj_dostawce", { watek: d.pytanie, dostawca: "Alfa", do: "biuro@alfa.example", temat: "T-501", tresc: "Kiedy będzie T-501?" }, 409, /Gmail/i);
  await czynnosc("tablica_zakoncz", { watek: d.pytanie }, async () => (await jeden<{ a: string }>("SELECT archived_at AS a FROM department_board_threads WHERE id = $1", [d.pytanie])).a !== null);
  await czynnosc("tablica_otworz", { watek: d.pytanie }, async () => (await jeden<{ a: string }>("SELECT archived_at AS a FROM department_board_threads WHERE id = $1", [d.pytanie])).a === null);
  await czynnosc("ogloszenie_dodaj", { tytul: "Przerwa Beta", tresc: "Beta nie wysyła do 19.02.", wygasa: "2027-02-19" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM department_board_threads WHERE kind = 'announcement'")).n === "1");
  const ogl = await id("SELECT id FROM department_board_threads WHERE kind = 'announcement'");
  await odmowa("tablica_zakoncz", { watek: ogl }, 404, /nie jest pytanie/);
  await czynnosc("ogloszenie_zakoncz", { ogloszenie: ogl }, async () => (await jeden<{ a: string }>("SELECT archived_at AS a FROM department_board_threads WHERE id = $1", [ogl])).a !== null);

  const oc = await id("INSERT INTO oc_checks (source_key, source, supplier_name, zd_number, oc_number, status) VALUES ('proba-1', 'gmail', 'Alfa', 'ZD 5/M/12/2026', 'OC-5', 'rozbieznosci') RETURNING id");
  await czynnosc("potwierdzenie_rozstrzygnij", { potwierdzenie: oc, zalatwione: true, opis: "Ilość potwierdzona mailem" }, async () => (await jeden<{ r: string }>("SELECT resolved_at AS r FROM oc_checks WHERE id = $1", [oc])).r !== null);
  const prop = await id("INSERT INTO zd_auto_proposals (supplier_id, policy, data_od, data_do, lines, line_count, status) VALUES ($1, '{}', current_date - 30, current_date, '[]', 0, 'pending') RETURNING id", [d.alfa]);
  await czynnosc("automat_odrzuc", { propozycja: prop, powod: "Zamówienie idzie w styczniu" }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM zd_auto_proposals WHERE id = $1", [prop])).s === "rejected");
  await odmowa("automat_przygotuj", { dostawca: "Beta" }, 409, /./);
  await db.query("INSERT INTO zd_auto_proposals (supplier_id, policy, data_od, data_do, lines, line_count, status, dok_id) VALUES ($1, '{}', current_date - 30, current_date, '[]', 0, 'accepted', 4242)", [d.beta]);
  await czynnosc("zd_wyslane", { zdId: 4242 }, async (w) => (w.po as Json).wyslane === true);

  const program = await id("SELECT id FROM rol_programs ORDER BY label LIMIT 1").catch(() => id("INSERT INTO rol_programs (label, file_label, kh_ids) VALUES ('Program Próbny', 'PROBA', '{9001}') RETURNING id"));
  const r = await id("INSERT INTO rol_batches (program_id, period, period_end, status) VALUES ($1, '2026-11-01', '2026-11-30', 'wykryte') RETURNING id", [program]);
  const rl = Number((await jeden<{ id: string }>("INSERT INTO rol_batch_lines (batch_id, fs_dok_id, subiekt_tw_id, symbol, ivoclar_catalog_no, name, qty_fs, qty_kfs, note) VALUES ($1, 71, 501, 'T-501', '123456', 'Towar', 3, 0, '') RETURNING id", [r])).id);
  await db.query("INSERT INTO rol_batch_invoices (batch_id, fs_dok_id, fs_nr, fs_date) VALUES ($1, 71, 'FS 71/11/2026', '2026-11-12')", [r]);
  await czynnosc("rol_pozycja", { zgloszenie: r, pozycja: rl, ilosc: 2 }, async (w) => JSON.stringify(w.po).includes('"ilosc":2'));
  await czynnosc("rol_faktura", { zgloszenie: r, fsId: 71, co: "pomiń", powod: "zwrot" }, async (w) => JSON.stringify(w.po).includes('"powod":"zwrot"'));
  await czynnosc("rol_faktura", { zgloszenie: r, fsId: 71, co: "przywróć" }, async (w) => JSON.stringify((w.po as Json).faktury).includes('"pominieta":false'));
  await czynnosc("rol_zatwierdz", { zgloszenie: r }, async (w) => (w.po as Json).stan !== (w.przed as Json).stan);
  await odmowa("rol_zd", { zgloszenie: r }, 409, /./);
  await odmowa("rol_wyslij", { zgloszenie: r, do: "raporty@example.com" }, 409, /PDF|Gmail/);
  await czynnosc("rol_zatwierdz", { zgloszenie: r, otworz: true }, async (w) => (w.po as Json).stan === (w.przed as Json).stan ? false : true);
  await odmowa("rol_policz", { miesiac: "2026-11" }, 409, /./);

  await czynnosc("towar_regula", { towar: "T-501", regula: "tylko na prośbę", opis: "rzadko" }, async (w) => (w.po as Json).tylkoNaProsbe === true);
  await czynnosc("towar_regula", { towar: "T-501", regula: "zwykły" }, async (w) => (w.po as Json).tylkoNaProsbe === false);
  await czynnosc("towar_minimum", { towar: 502, sztuk: 12 }, async (w) => (w.po as Json).zapasMinimalny === 12);
  await czynnosc("towar_minimum", { towar: "T-502", sztuk: null }, async (w) => (w.po as Json).zapasMinimalny === null);
  await czynnosc("towar_opakowanie", { towar: "T-503", sztuk: 20, nazwa: "karton", naZd: "opakowania" }, async (w) => ((w.po as Json).opakowanie as Json).sztuk === 20);
  await czynnosc("towar_notatka", { towar: "T-503", tresc: "Tylko biały" }, async (w) => (w.po as Json).notatka === "Tylko biały");
  await czynnosc("towar_dostawca", { towar: "T-502", dostawca: "Beta" }, async (w) => (w.po as Json).dostawcaWskazanyRecznie === "Beta");
  await czynnosc("towar_para", { opakowanie: "T-501", sztuka: "T-502", sztuk: 10 }, async (w) => JSON.stringify(w.po).includes('"sztuk":10'));

  await czynnosc("odprawa_zaloz", { dostawca: "Beta", faktura: "INV-1", waluta: "USD", opis: "Części", pozycje: "K-1;Holder;10;2.50\nK-2;Screw;5;1.00" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM customs_clearance_lines")).n === "2");
  const odp = await id("SELECT id FROM customs_clearances");
  const poz = await id("SELECT id FROM customs_clearance_lines ORDER BY position LIMIT 1");
  await czynnosc("odprawa_naglowek", { odprawa: odp, dataFaktury: "2026-12-20" }, async (w) => (w.po as Json).dataFaktury === "2026-12-20" && (w.po as Json).faktura === "INV-1");
  await czynnosc("odprawa_przesylka", { odprawa: odp, spedytor: "Spedytor Próbny", dotarla: "2026-12-22", naleznosci: 120.5 }, async (w) => (w.po as Json).dotarla === "2026-12-22");
  await czynnosc("odprawa_przesylka", { odprawa: odp, naleznosciZaplacone: "2026-12-23" }, async (w) => (w.po as Json).dotarla === "2026-12-22" && (w.po as Json).spedytor === "Spedytor Próbny");
  await czynnosc("odprawa_pozycja", { pozycja: poz, opis: "Uchwyt stalowy", material: "stal", cn: "73269098", vat: 23, wyrobMedyczny: false, zatwierdz: false }, async (w) => (w.po as Json).opis === "Uchwyt stalowy");
  await czynnosc("odprawa_zatwierdz_pozycje", { odprawa: odp }, async (w) => JSON.stringify(w.po).includes('"zatwierdzona":true'));
  await odmowa("odprawa_wyslij", { odprawa: odp, do: "agencja@example.com" }, 409, /Uzupełnij/);
  await odmowa("odprawa_wyslana", { odprawa: odp }, 409, /Uzupełnij/);
  const pdf = { nazwa: "faktura.pdf", tresc: Buffer.from("%PDF-1.4\n%%EOF").toString("base64") };
  await czynnosc("odprawa_faktura", { odprawa: odp, plik: pdf }, async (w) => (w.po as Json).plikFaktury === "faktura.pdf");
  await czynnosc("dokument_celny_dodaj", { dostawca: "Beta", plik: { ...pdf, nazwa: "deklaracja.pdf" }, opis: "Deklaracja zgodności", kody: "K-1\nK-2" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM customs_document_articles")).n === "2");
  const podglad = await zapis({ operacja: "odprawa_wyslij", odprawa: odp, do: "agencja@example.com", sprawdz: true });
  const list = podglad.przed as Json;
  sprawdz(String(list?.tresc).includes("Uchwyt stalowy") && String(list?.temat).includes("INV-1") && JSON.stringify(list?.pliki).includes("faktura.pdf") && !("_wersje" in (list ?? {})), "odprawa_wyslij: podgląd ma temat, treść i pliki maila", list);
  await zapis({ operacja: "odprawa_faktura", odprawa: odp, plik: pdf, zgoda: zgoda(), odcisk: (await zapis({ operacja: "odprawa_faktura", odprawa: odp, plik: pdf, sprawdz: true })).odcisk });
  const podmieniona = await zapis({ operacja: "odprawa_wyslij", odprawa: odp, do: "agencja@example.com", odcisk: podglad.odcisk, zgoda: zgoda() });
  sprawdz(podmieniona.kod === 409 && /coś się w OnTime zmieniło/.test(String(podmieniona.error)), "odprawa_wyslij: inna faktura pod tą samą nazwą unieważnia zgodę", podmieniona);
  const dhl = await id("INSERT INTO customs_dhl_shipments (awb) VALUES ('1234567890') RETURNING id");
  await czynnosc("odprawa_dhl", { przesylka: dhl, schowaj: true }, async (w) => (w.po as Json).schowana === true);

  await db.query("INSERT INTO teeth_supplier_schedules (supplier_id, order_day_of_week, interval_weeks) VALUES ($1, 1, 1)", [d.beta]);
  const z1 = await d.prosba("Nowe", d.beta, 503, ", is_teeth", ", true");
  await odmowa("zeby_zamowione", { prosby: [z1] }, 409, /listę zębów/);
  for (const n of [1, 2, 3]) await db.query("INSERT INTO individual_order_teeth_details (order_id, position, color, mould, jaw, kind) VALUES ($1, $2, 'A2', 'O3', 'upper', 'anterior')", [z1, n]);
  await czynnosc("zeby_plik", { prosba: z1, plik: { ...pdf, nazwa: "zeby.pdf" } }, async (w) => (w.po as Json).plik === "zeby.pdf");
  await czynnosc("zeby_zamowione", { prosby: [z1] }, async () => (await jeden<{ s: string }>("SELECT status AS s FROM individual_orders WHERE id = $1", [z1])).s === "Zamowione");
  await czynnosc("zeby_termin", { prosby: [z1], data: "2027-01-15" }, async () => (await jeden<{ s: string }>("SELECT teeth_delivery_date::text AS s FROM individual_orders WHERE id = $1", [z1])).s === "2027-01-15");
  await czynnosc("zeby_zamowienie", { dostawca: "Beta", przesunNa: "2027-01-14" }, async (w) => (w.po as Json).przesunieteNa === "2027-01-14");
  await czynnosc("zeby_brak", { dostawca: "Beta", linia: "wiedent_estetic", kolor: "A2", dostepneOd: "2027-02-01" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM teeth_supplier_shortages WHERE active")).n === "1");
  await czynnosc("zeby_brak_zakoncz", { brak: await id("SELECT id FROM teeth_supplier_shortages LIMIT 1").catch(() => d.u) }, async (w) => (w.po as Json).aktywny === false);

  await odmowa("gadki_zk_dodaj", { zkId: 5 }, 409, /./);
  const site = await id("SELECT id FROM external_warehouse_sites LIMIT 1").catch(() => "");
  if (site) {
    const link = await id(`INSERT INTO external_warehouse_zk_links (site_id, subiekt_dok_id, zk_number, last_snapshot) VALUES ($1, 9, 'ZK 9/M/12/2026', '{"lines":[{"key":"ob:1","symbol":"T-501","product":"Towar","quantity":4}]}') RETURNING id`, [site]);
    await czynnosc("gadki_notatka", { tresc: "Paleta przy wejściu", zk: link }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM external_warehouse_notes")).n === "1");
    await czynnosc("gadki_pozycja", { zk: link, pozycja: "ob:1", paleta: "P1", uwaga: "folia" }, async (w) => (w.po as Json)?.uwaga === "folia");
    await odmowa("gadki_odswiez", { zk: link }, 409, /./);
  } else sprawdz(false, "brak magazynu Gądki w bazie");
  await czynnosc("kurier_telefon", { przewoznik: "DPD", opis: "kurier", telefon: "600 000 000" }, async (w) => JSON.stringify(w.po).includes("600 000 000"));
  await czynnosc("notatka_dodaj", { tytul: "Styczeń", tresc: "Sprawdzić cenniki", przypomnij: "2027-01-05" }, async () => (await jeden<{ n: string }>("SELECT count(*) AS n FROM operations_notes")).n === "1");
  await czynnosc("notatka_zakoncz", { notatka: await id("SELECT id FROM operations_notes") }, async (w) => (w.po as Json).warchiwum === true || (w.po as Json).wArchiwum === true);

  await odmowa("cennik_wgraj", { rodzaj: "ivoclar", plik: { nazwa: "cennik.xlsx", tresc: "UEs=" } }, 409, /./);
  const cen = await id("INSERT INTO price_list_imports (file_name, cecha_id, cecha_name, host_kind) VALUES ('c.xlsx', 1, 'Alfa', 'live') RETURNING id").catch((e) => { console.log("cennik", e.message); return ""; });
  if (cen) {
    await odmowa("cennik_zaznacz", { cennik: cen, symbole: "T-501", zapisac: true }, 404, /W cenniku nie ma/);
    await odmowa("cennik_zapisz", { cennik: cen, pozycji: 3 }, 409, /czeka 0 pozycji/);
    for (const tw of [501, 502]) await db.query("INSERT INTO price_list_items (import_id, tw_id, tw_symbol, new_purchase, selected) VALUES ($1, $2, $3, 10, $4)", [cen, tw, `T-${tw}`, tw === 501]);
    const ceny = await zapis({ operacja: "cennik_zapisz", cennik: cen, pozycji: 1, sprawdz: true });
    await db.query("UPDATE price_list_items SET selected = NOT selected WHERE import_id = $1", [cen]);
    const inne = await zapis({ operacja: "cennik_zapisz", cennik: cen, pozycji: 1, odcisk: ceny.odcisk, zgoda: zgoda() });
    sprawdz(ceny.kod === 200 && inne.kod === 409 && /coś się w OnTime zmieniło/.test(String(inne.error)), "cennik_zapisz: zaznaczenie innej ceny unieważnia zgodę", { ceny, inne });
    const bezPodgladu = await zapis({ operacja: "zd_utworz", znak: "[AI-9]", sprawdz: true });
    sprawdz(bezPodgladu.kod === 400 && /nie ma podglądu/.test(String(bezPodgladu.error)), "zd_utworz z „sprawdz” niczego nie tworzy", bezPodgladu);
  }

  const bezOdcisku = await zapis({ operacja: "notatka_dodaj", tresc: "x" });
  sprawdz(bezOdcisku.kod === 400, "zapis bez podglądu jest odrzucony", bezOdcisku);
  const obcy = await fetch(`${URL_}zapis`, { method: "POST", headers: { ...headers, authorization: "Bearer zly-token-zly-token-zly-token" }, body: "{}" });
  sprawdz(obcy.status === 401, "zły token: 401", obcy.status);
  await db.query("UPDATE profiles SET role = 'sales' WHERE id = $1", [d.u]);
  sprawdz((await zapis({ operacja: "notatka_dodaj", tresc: "x", sprawdz: true })).kod === 503, "konto bez praw zakupów: zapis wyłączony");
  await db.query("UPDATE profiles SET role = 'admin' WHERE id = $1", [d.u]);
  await db.query("DELETE FROM app_settings WHERE key = 'firma_ai_writer'");
  sprawdz((await zapis({ operacja: "notatka_dodaj", tresc: "x", sprawdz: true })).kod === 503, "wyłącznik w Ustawieniach zatrzymuje wszystko");

  const pominiete = Object.keys(spis.czynnosci).filter((o) => !zrobione.has(o));
  sprawdz(!pominiete.length || pominiete.every((o) => ["cennik_zaznacz"].includes(o)), `każda czynność przeszła próbę${pominiete.length ? ` poza: ${pominiete.join(", ")}` : ""}`);
  console.log(bledy ? `NIEUDANE: ${bledy}` : "WSZYSTKO PRZESZŁO");
  await db.end();
  process.exit(bledy ? 1 : 0);
}
void main();
