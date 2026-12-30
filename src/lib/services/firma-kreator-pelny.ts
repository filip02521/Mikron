/**
 * Odczyt `kreator_pelny` dla firmy AI: KAŻDY towar dostawcy z wyliczenia Kreatora, także ten, którego lista „Do ZD” nie pokazuje.
 * Partie po numerach towarów, stała kolejność i numer obliczenia: firma AI wie, czy ma całość z jednego wyliczenia.
 * Niczego nie zapisuje i niczego nie liczy po swojemu: przepisuje pola silnika, a wariant ilości daje ta sama funkcja pakowania.
 */
import { createHash } from "node:crypto";
import { query } from "@/lib/db/pool";
import { SUBIEKT_DOC_TYPE_FZ, SUBIEKT_DOC_TYPE_ZD } from "@/lib/orders/subiekt-lead-times";
import { computeZdPackOrderQty, type PackagingLookup, type ZdPackOrderQty } from "@/lib/orders/zd-estimate-packaging";
import type { ManualZdEstimateLine } from "@/lib/orders/zd-estimate-manual";
import { listZdPurchaseLinesForTw, type ZdPurchaseLineRow } from "@/lib/stock-watch/data";
import type { FirmaParams } from "@/lib/services/firma-params";
import { fetchSubiektProductSalesDocs, fetchSubiektZdEstimateZkPage, type SubiektProductSaleDoc } from "@/lib/subiekt/api";

/** Zmiana znaczenia pól albo reguł odczytu = nowy numer: plan zakupu zapisuje, z którą wersją powstał. */
export const KREATOR_PELNY_WERSJA = 1;
export const PARTIA_MAX = 40;
/** Rozbicie sprzedaży na dokumenty to osobne pytanie do Subiekta na towar, więc tylko dla pozycji do zamówienia. */
export const DOKUMENTY_MAX = 200;
const REZERWACJE_MAX = 200;
export const ZAKUPY_MAX = 20_000;
/** Subiekt ma obsłużyć też ekrany: zbieranie dokumentów i rezerwacji kończy się po tym czasie, każde osobno. */
const BUDZET_MS = 90_000;

const r = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const some = <T extends object>(o: T | null | undefined): T | null => (o && Object.values(o).some((v) => v != null) ? o : null);

export type PelnaPozycja = { twId: number; symbol: string; nazwa: string; naLiscie: boolean } & Record<string, unknown>;

/** Udział największego dokumentu i największego odbiorcy to dwie różne rzeczy; nazw odbiorców nie oddajemy. */
export function udzialySprzedazy(docs: ReadonlyArray<Pick<SubiektProductSaleDoc, "dokId" | "khId" | "qty">>) {
  const sum = (key: (d: (typeof docs)[number]) => string) => {
    const m = new Map<string, number>();
    for (const d of docs) if (d.qty > 0) m.set(key(d), (m.get(key(d)) ?? 0) + d.qty);
    return m;
  };
  const byDoc = sum((d) => String(d.dokId));
  const byBuyer = sum((d) => String(d.khId ?? `bez odbiorcy ${d.dokId}`));
  const total = [...byDoc.values()].reduce((a, b) => a + b, 0);
  // Dokument bez odbiorcy mógł być dla kogokolwiek, więc udziału największego odbiorcy wtedy nie znamy.
  const nieznany = docs.some((d) => d.qty > 0 && d.khId == null);
  if (!(total > 0)) return null;
  const share = (m: Map<string, number>) => r(Math.max(...m.values()) / total, 3);
  return { sztuk: r(total, 3), dokumentow: byDoc.size, odbiorcow: nieznany ? null : byBuyer.size, najwiekszyDokument: share(byDoc), najwiekszyOdbiorca: nieznany ? null : share(byBuyer), zwroty: r(docs.reduce((a, d) => a + (d.qty < 0 ? -d.qty : 0), 0), 3) };
}

/** Ilość po jednym dozwolonym kroku mniej i więcej: pełne opakowania i palety jak na ZD. */
export function kroki(qty: ZdPackOrderQty | null, pack: PackagingLookup | null | undefined) {
  const upp = pack?.unitsPerPackage ?? 1;
  const jednostkaZd = qty ?? computeZdPackOrderQty(1, upp, pack?.packageLabel ?? "op.", pack?.documentUnitMode ?? "packages", pack?.orderMultiple ?? null);
  const naJednostke = jednostkaZd.hasPackaging && jednostkaZd.documentUnitMode === "packages" ? jednostkaZd.unitsPerPackage : 1;
  const krokZd = jednostkaZd.hasPackaging ? (jednostkaZd.documentUnitMode === "packages" ? Math.max(1, jednostkaZd.orderMultiple || 1) : jednostkaZd.unitsPerPackage) : 1;
  return { krokZd, krokSztuk: krokZd * naJednostke };
}

/** Jeden wiersz silnika w polach dla firmy AI. `null` znaczy „silnik tego nie ma”, a nie zero. */
export function pozycjaSilnika(line: ManualZdEstimateLine) {
  const p = line.salesProfile;
  return {
    popyt: {
      sprzedazWOknie: r(line.sprzedazOkres, 3), surowaDziennie: r(line.sprzedazDziennie, 4), wzNiepowiazane: r(line.wzNiepowiazaneOkres, 3) || null,
      okna30dni: p?.windows ?? null, aktywnychOkien: p?.activeWindows ?? null, typowaMiesieczna: r(p?.typicalMonthly), biezacaMiesieczna: r(p?.currentMonthly), rodzaj: p?.kind ?? null,
      wygladzenie: p ? { wlaczone: p.smoothing, zastosowane: p.applied, mnoznik: r(p.factor, 3), sprzedazPrzed: r(p.rawSprzedazOkres, 3), zProsbSztuk: r(p.prosbaPieces, 3) } : null,
      podlogaTempa: line.demandFloor ? { srednia90: r(line.demandFloor.sales90, 3), dzienniePrzed: r(line.demandFloor.rateBefore, 4), dzienniePo: r(line.demandFloor.rateAfter, 4) } : null,
      sufitTempa: line.demandCap ? { srednia60: r(line.demandCap.sales60, 3), srednia90: r(line.demandCap.sales90, 3), dzienniePrzed: r(line.demandCap.rateBefore, 4), dzienniePo: r(line.demandCap.rateAfter, 4) } : null,
      dniBrakuWOknie: line.stockoutAdjust ? { dniOkna: line.stockoutAdjust.windowDays, dniZOdczytem: line.stockoutAdjust.recordedDays, dniBezTowaru: line.stockoutAdjust.outDays, mnoznik: r(line.stockoutAdjust.factor, 3) } : null,
      tempoSprzedOkna: line.stockoutFallback ?? null, zwrotySztuk: r(line.salesCorrections?.pieces, 3),
      wzorzecDecyzji: line.userPattern ? { kierunek: line.userPattern.kind, mnoznik: r(line.userPattern.factor, 3), zgodnych: line.userPattern.agree, zOstatnich: line.userPattern.of } : null,
    },
    cel: {
      zSubiekta: r(line.celZapasu), poKorektach: r(line.celZapasuTracked), zmiana: r(line.salesTrackDelta), powody: line.salesTrackReasons, pewnosc: r(line.salesTrackConfidence), doWeryfikacji: line.salesTrackQtyReview,
      wstrzymanoSztuk: r(line.salesTrackHeldExtraQty) || null, dopuszczonoSztuk: r(line.salesTrackAllowedExtraQty) || null,
    },
    para: line.pair ? { rola: line.pair.role, drugiTowar: line.pair.twinTwId, sztukWOpakowaniu: line.pair.unitsPerPack, brakPartnera: Boolean(line.pair.partnerMissing) } : null,
    zestaw: line.bom ? some({ rola: line.bom.role, zestawy: line.bom.parentTwIds ?? null, sprzedazZZestawow: r(line.bom.contributionSales) ?? null, przeniesionaSprzedaz: r(line.bom.relocatedSales) ?? null, coKupujemy: line.bom.purchaseTarget ?? null, brakSkladnika: line.bom.componentMissing || null, pozaZd: line.bom.purchaseBlocked || null }) : null,
  };
}

type Row = Record<string, unknown>;
/** Historia i dokumenty dla całej listy naraz: jedno zapytanie na rodzaj, a nie na towar. */
export async function daneTowarow(ids: readonly number[], todayKey: string) {
  const byId = async (sql: string) => {
    const out = new Map<number, Row[]>();
    for (const { tw, ...x } of (await query<Row>(sql, [ids, todayKey])).rows) out.set(Number(tw), [...(out.get(Number(tw)) ?? []), x]);
    return out;
  };
  // Po kolei: kilka połączeń z puli naraz przyblokowałoby ekrany.
  const otwarteZd = await byId(`SELECT l.subiekt_tw_id AS tw, l.dok_id AS "dokId", l.dok_nr AS zd, to_char(i.dok_data_wyst::date, 'YYYY-MM-DD') AS data, to_char(i.dok_termin_realizacji::date, 'YYYY-MM-DD') AS termin, l.qty::float8 AS "naZd"
      FROM zd_purchase_lines l JOIN subiekt_zd_index i ON i.dok_id = l.dok_id
     WHERE l.subiekt_tw_id = ANY($1::int[]) AND l.qty > 0 AND i.dok_status IN (5, 6, 7) AND i.dok_data_wyst::date >= $2::date - interval '12 months' ORDER BY i.dok_termin_realizacji NULLS LAST, i.dok_data_wyst`);
  const dniBezTowaru = await byId(`SELECT subiekt_tw_id AS tw, count(*) FILTER (WHERE available_qty <= 0)::int AS "bezTowaru", count(*)::int AS "zOdczytem", to_char(max(day) FILTER (WHERE available_qty > 0), 'YYYY-MM-DD') AS "ostatnioDostepny"
      FROM stock_daily_history WHERE subiekt_tw_id = ANY($1::int[]) AND day > $2::date - 90 GROUP BY 1`);
  const klasa = await byId(`SELECT subiekt_tw_id AS tw, coalesce(override_abc, abc) AS abc, coalesce(override_xyz, xyz) AS xyz, to_char(first_sale_date, 'YYYY-MM-DD') AS "pierwszaSprzedaz" FROM zd_sku_class WHERE subiekt_tw_id = ANY($1::int[]) AND $2::text IS NOT NULL`);
  const decyzje = await byId(`SELECT tw, zd, kiedy, proponowano, zamowiono, powod FROM (
        SELECT subiekt_tw_id AS tw, dok_nr AS zd, to_char(decided_at, 'YYYY-MM-DD') AS kiedy, proposed_units::float8 AS proponowano, final_units::float8 AS zamowiono, reason AS powod, row_number() OVER (PARTITION BY subiekt_tw_id ORDER BY decided_at DESC) AS nr
          FROM zd_line_decisions WHERE subiekt_tw_id = ANY($1::int[]) AND decided_at::date <= $2::date) d WHERE nr <= 5 ORDER BY kiedy DESC`);
  const inniDostawcy = await byId(`SELECT l.subiekt_tw_id AS tw, s.name AS dostawca, l.order_count AS zamowien, to_char(l.last_action_at, 'YYYY-MM-DD') AS ostatnio FROM product_supplier_links l JOIN suppliers s ON s.id = l.supplier_id
     WHERE l.subiekt_tw_id = ANY($1::int[]) AND l.last_action_at > $2::date - interval '24 months'`);
  const serwis = await byId(`SELECT waiting_part_tw_id AS tw, number AS zlecenie, waiting_part_qty::float8 AS sztuk, to_char(waiting_since, 'YYYY-MM-DD') AS od FROM service_orders WHERE waiting_part_tw_id = ANY($1::int[]) AND closed_at IS NULL AND $2::text IS NOT NULL`);
  const od = new Date(Date.parse(todayKey) - 730 * 86_400_000).toISOString().slice(0, 10);
  const zakupy = new Map<number, ZdPurchaseLineRow[]>();
  const historia = await listZdPurchaseLinesForTw(ids, od, ZAKUPY_MAX + 1, ZAKUPY_MAX + 1);
  for (const z of historia.slice(0, ZAKUPY_MAX)) {
    const jego = zakupy.get(z.subiektTwId);
    if (jego) jego.push(z);
    else zakupy.set(z.subiektTwId, [z]);
  }
  return { otwarteZd, dniBezTowaru, klasa, decyzje, inniDostawcy, serwis, zakupy, zakupyUciete: historia.length > ZAKUPY_MAX };
}

/**
 * Czas dostawy ważony liniami: od ZD do pierwszej faktury do niego, z ostatnich 12 miesięcy. Próbki dostawcy liczą każde ZD raz,
 * więc małe ZD na towar, którego dostawca nie ma, waży tyle co sto linii, które przyszły w dwa tygodnie.
 * Zasady jak w `subiekt-lead-times`: ZD resztowe należy do pierwotnego, faktura tego samego dostawcy, a data z ostatniego dnia miesiąca jest niepewna.
 */
export async function czasLinii(khId: number | null, todayKey: string) {
  if (!khId) return null;
  const { rows } = await query<{ mediana: number | null; p90: number | null; probek: number }>(
    `WITH RECURSIVE lancuch AS (
       SELECT zd.dok_id AS poczatek, zd.dok_id, 0 AS n
         FROM subiekt_purchase_docs zd
        WHERE zd.typ = $3 AND zd.kh_id = $1 AND zd.data_wyst BETWEEN $2::date - 365 AND $2::date
          AND NOT EXISTS (SELECT 1 FROM subiekt_purchase_docs p WHERE p.dok_id = zd.do_dok_id AND p.typ = $3 AND p.kh_id = $1)
       UNION
       SELECT l.poczatek, z.dok_id, l.n + 1
         FROM lancuch l JOIN subiekt_purchase_docs z ON z.do_dok_id = l.dok_id AND z.typ = $3 AND z.kh_id = $1
        WHERE l.n < 20
     ), dostawy AS (
       SELECT l.poczatek, min(coalesce(fz.data_mag, fz.data_wyst))::date AS dzien
         FROM lancuch l JOIN subiekt_purchase_docs fz ON fz.do_dok_id = l.dok_id AND fz.typ = $4 AND fz.kh_id = $1
        WHERE coalesce(fz.data_mag, fz.data_wyst)::date <= $2::date
        GROUP BY 1
       HAVING NOT bool_or(extract(month FROM coalesce(fz.data_mag, fz.data_wyst)::date + 1) <> extract(month FROM coalesce(fz.data_mag, fz.data_wyst)::date))
     )
     SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY d.dzien - x.dok_date)::int AS mediana, percentile_disc(0.9) WITHIN GROUP (ORDER BY d.dzien - x.dok_date)::int AS p90, count(*)::int AS probek
       FROM dostawy d JOIN zd_purchase_lines x ON x.dok_id = d.poczatek
      WHERE d.dzien >= x.dok_date`,
    [khId, todayKey, SUBIEKT_DOC_TYPE_ZD, SUBIEKT_DOC_TYPE_FZ]
  );
  const w = rows[0];
  return w && w.probek > 0 ? w : null;
}

/** Sprzedaż dokument po dokumencie dla pozycji do zamówienia; błąd jednego towaru to `null` i wpis w brakach, a nie cisza. */
export async function sprzedazDokumentow(ids: readonly number[], okno: { dataOd: string; dataDo: string }, koniec = Date.now() + BUDZET_MS) {
  const out = new Map<number, ReturnType<typeof udzialySprzedazy> | "blad">();
  for (const id of ids.slice(0, DOKUMENTY_MAX)) {
    if (Date.now() > koniec) break; // nieodczytane widać w `kompletnosc`
    try {
      const { rows, truncated } = await fetchSubiektProductSalesDocs({ towarId: id, ...okno });
      out.set(id, truncated ? "blad" : udzialySprzedazy(rows));
    } catch {
      out.set(id, "blad");
    }
  }
  return out;
}

const Z_REZERWACJA = 7;
/**
 * Które ZK trzymają towar. Bez `tylkoBezRez: false` Subiekt oddaje wyłącznie zamówienia bez rezerwacji, a wtedy rezerwacja wygląda na niewyjaśnioną.
 * Odbiorca idzie numerem: firma AI rozpoznaje po nim blokady i zapas zapisany na naszą firmę.
 */
export async function rezerwacjeTowarow(ids: readonly number[], koniec = Date.now() + BUDZET_MS) {
  const out = new Map<number, Array<{ zk: string; data: string | null; sztuk: number; odbiorcaId: number | null }> | "blad">();
  for (const id of ids.slice(0, REZERWACJE_MAX)) {
    if (Date.now() > koniec) break;
    try {
      const { data, pagination } = await fetchSubiektZdEstimateZkPage({ towarId: id, tylkoBezRez: false, page: 1, pageSize: 200 });
      if ((pagination?.totalPages ?? (data.pozycje.length >= 200 ? 2 : 1)) > 1) throw new Error("rezerwacje na kilku stronach");
      out.set(id, data.pozycje.filter((x) => Number(x.dok_Status) === Z_REZERWACJA).map((x) => ({ zk: String(x.dok_NrPelny ?? ""), data: String(x.dok_DataWyst ?? "").slice(0, 10) || null, sztuk: Number(x.ob_Ilosc) || 0, odbiorcaId: Number(x.dok_OdbiorcaId) || null })));
    } catch {
      out.set(id, "blad");
    }
  }
  return out;
}

export type PelnyArkusz = { obliczenie: string; naglowek: object; pozycje: PelnaPozycja[] };

/** Ten sam numer = te same dane wejściowe i wynik; inny = trzeba zacząć od pierwszej partii. */
export const numerObliczenia = (supplierId: string, policzono: string, pozycje: readonly PelnaPozycja[]) =>
  createHash("sha256").update(JSON.stringify([KREATOR_PELNY_WERSJA, supplierId, policzono, pozycje])).digest("hex").slice(0, 16);

/** Numer całego odczytu: arkusz razem z tym, co zmienia się obok niego. Bez tego druga partia przeszłaby po pojawieniu się propozycji Automatu. */
export const numerOdczytu = (obliczenie: string, stan: { zdDzisIle: number; propozycjaAutomatu: unknown }) =>
  createHash("sha256").update(JSON.stringify([obliczenie, stan.zdDzisIle, stan.propozycjaAutomatu])).digest("hex").slice(0, 16);

/** Prośba, której teraz nie kupujemy, więc druga ilość jest policzona bez niej. */
export const prosbaWstrzymana = (d: { wynik: string; powod?: string } | null | undefined) =>
  d != null && (d.wynik === "czekaj" || d.wynik === "wyjaśnij" || Boolean(d.powod?.startsWith("powtórzenie")));

type StanProsby = { id: string; status: unknown; ilosc: unknown; potrzeba: unknown; twId: unknown; podpowiedz?: { wynik: string; powod?: string } | null };
/** Te same prośby w tym samym stanie i z tą samą podpowiedzią (flaga zakupów ją zmienia): inaczej ilości arkusza powstały z innych próśb niż te, które oddajemy obok. */
export const teSameProsby = (a: readonly StanProsby[], b: readonly StanProsby[]) => {
  const klucz = (rows: readonly StanProsby[]) => JSON.stringify(rows.map((o) => [o.id, o.status, o.ilosc, o.potrzeba, o.twId, o.podpowiedz?.wynik, prosbaWstrzymana(o.podpowiedz)].join("|")).sort());
  return klucz(a) === klucz(b);
};

/** Prośba bez nazw klienta i handlowca: do ilości wystarcza numer, towar, uwagi i podpowiedź. */
export const prosbaDoPlanu = (o: StanProsby & Record<string, unknown>) =>
  Object.fromEntries(["id", "rodzaj", "status", "symbol", "twId", "produkt", "ilosc", "potrzeba", "uwagi", "flagaZakupow", "flagaOpis", "zlozono", "podpowiedz"].map((k) => [k, o[k] ?? null]));

/** Jedna partia. Bez `obliczenie` zaczyna od początku; z nieaktualnym mówi to wprost, zamiast skleić dwa wyliczenia. */
export function partia(arkusz: PelnyArkusz, p: Pick<FirmaParams, "limit" | "strona" | "obliczenie" | "tw">) {
  if ((p.obliczenie || p.strona > 1) && p.obliczenie !== arkusz.obliczenie) return { stan: "nowe obliczenie", obliczenie: arkusz.obliczenie, uwaga: "Dane policzono od nowa. Zacznij od pierwszej partii." };
  if (p.tw.includes(0)) return { stan: "zły filtr", uwaga: "Parametr tw to numery towarów po przecinku, najwyżej 500." };
  const wybrane = p.tw.length ? arkusz.pozycje.filter((x) => p.tw.includes(x.twId)) : arkusz.pozycje;
  const ile = Math.min(p.limit, PARTIA_MAX);
  const stron = Math.max(1, Math.ceil(wybrane.length / ile));
  const strona = Math.min(Math.max(1, p.strona), stron);
  return {
    stan: "policzone", wersja: KREATOR_PELNY_WERSJA, obliczenie: arkusz.obliczenie, strona, stron, razem: wybrane.length,
    ...(strona === 1 ? { ...arkusz.naglowek, wszystkieTwId: arkusz.pozycje.map((x) => x.twId), nieznaneTwId: p.tw.filter((id) => !arkusz.pozycje.some((x) => x.twId === id)) } : {}),
    pozycje: wybrane.slice((strona - 1) * ile, strona * ile),
  };
}
