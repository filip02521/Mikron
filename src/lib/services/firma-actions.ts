/**
 * Czynności firmy AI w OnTime: szkielet wspólny dla całej listy (`firma-action-list.ts`).
 *
 * Każda czynność woła tę samą akcję serwera co przycisk na ekranie, w imieniu osoby, która włączyła zapis (`runAsUser`), więc
 * uprawnienia, maile do handlowców i przeliczenia są identyczne. Dwa kroki:
 *   1. `{ operacja, …pola, sprawdz: true }` niczego nie zapisuje: oddaje stan „przed” i jego odcisk; to widzi właściciel, gdy decyduje;
 *   2. `{ operacja, …pola, odcisk, zgoda }` zapisuje, o ile stan się od tego czasu nie zmienił. `zgoda` to numer decyzji właściciela w biurze:
 *      ta sama zgoda wysłana drugi raz po zerwanym połączeniu dostaje wynik pierwszej, a inna ruszy od nowa.
 */
import { createHash } from "node:crypto";
import { unwrapActionResult } from "@/lib/actions/action-error";
import { runAsUser } from "@/lib/auth/acting-user";
import { query } from "@/lib/db/pool";
import { forgetRequest, oncePerRequest } from "@/lib/once-per-request";
import { withoutCredentials } from "@/lib/services/firma-params";
import { FirmaWriteError, type FirmaWriter } from "@/lib/services/firma-write-types";

export type Supplier = { id: string; name: string };
export type Product = { twId: number; symbol: string | null; nazwa: string };
type Typy = { tekst: string; data: string; liczba: number; tak_nie: boolean; lista_id: string[]; id: string; dostawca: Supplier; towar: Product; handlowiec: Supplier; plik: File };

type Pole<T extends keyof Typy = keyof Typy> = {
  typ: T;
  opis: string;
  /** Pole można pominąć. */
  opcja?: true;
  /** `null` czyści wartość. */
  czysci?: true;
  wybor?: readonly string[];
  max?: number;
  min?: number;
  calkowita?: true;
  /** Zapis, który OnTime naprawdę zrozumie; null = nie zrozumie, więc odmowa zamiast cichej straty. */
  norma?: (v: string) => string | null;
};
type Schemat = Record<string, Pole>;
type Wartosc<P extends Pole> = Typy[P["typ"]] | (P extends { czysci: true } ? null : never) | (P extends { opcja: true } ? undefined : never);
export type Dane<S extends Schemat> = { [K in keyof S]: Wartosc<S[K]> };

export type Czynnosc = {
  dzial: string;
  opis: string;
  pola: Schemat;
  /** Wysyła mail do kogoś (dostawca, agencja, handlowiec): treść albo skutek w opisie. */
  mail?: true;
  stan: (dane: never, writer: FirmaWriter) => Promise<unknown>;
  zapisz: (dane: never, writer: FirmaWriter) => Promise<unknown>;
};

/** Typy pól wynikają ze schematu; lista trzyma czynności bez nich. */
export function czynnosc<const S extends Schemat>(c: Omit<Czynnosc, "pola" | "stan" | "zapisz"> & {
  pola: S;
  stan: (dane: Dane<S>, writer: FirmaWriter) => Promise<unknown>;
  zapisz: (dane: Dane<S>, writer: FirmaWriter) => Promise<unknown>;
}): Czynnosc {
  return c as unknown as Czynnosc;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LISTA_MAX = 100;
const PLIK_MAX = 10 * 1024 * 1024;
const zle = (message: string) => new FirmaWriteError(400, message);

/** Dokładna nazwa; przy pomyłce podpowiada podobne, żeby pracownik nie zgadywał. */
async function poNazwie(tabela: "suppliers" | "sales_people", kto: string, nazwa: string): Promise<Supplier> {
  const { rows } = await query<Supplier>(`SELECT id, name FROM ${tabela} WHERE id::text = $1 OR lower(btrim(name)) = lower($1)`, [nazwa]);
  const pewny = rows.length === 1 ? rows[0] : rows.find((r) => r.name === nazwa || r.id === nazwa);
  if (pewny) return pewny;
  const { rows: podobne } = await query<Supplier>(`SELECT id, name FROM ${tabela} WHERE name ILIKE $1 ORDER BY name LIMIT 8`, [`%${nazwa.replace(/[\\%_]/g, "\\$&")}%`]);
  throw new FirmaWriteError(404, `W OnTime nie ma ${kto} „${nazwa}”.${podobne.length ? ` Podobne: ${podobne.map((p) => p.name).join(", ")}.` : ""}`);
}

async function towar(kod: string): Promise<Product> {
  const { rows } = await query<Product>(
    `SELECT id AS "twId", max(symbol) AS symbol, max(nazwa) AS nazwa FROM (
       SELECT subiekt_tw_id AS id, symbol, name AS nazwa FROM subiekt_products
       UNION ALL SELECT subiekt_tw_id, tw_symbol, tw_nazwa FROM stock_watch_items
       UNION ALL SELECT subiekt_tw_id, tw_symbol, tw_nazwa FROM zd_product_supplier_assignments) t
      WHERE lower(btrim(symbol)) = lower($1) OR id::text = $1 GROUP BY id`,
    [kod]
  );
  if (rows.length > 1) throw new FirmaWriteError(404, `Do „${kod}” pasuje kilka towarów (twId: ${rows.map((r) => r.twId).join(", ")}). Podaj twId.`);
  if (!rows[0]) throw new FirmaWriteError(404, `W OnTime nie ma towaru „${kod}”.`);
  return { ...rows[0], twId: Number(rows[0].twId) };
}

const jestData = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;

async function wartosc(nazwa: string, p: Pole, v: unknown): Promise<unknown> {
  const tekst = () => {
    if (typeof v !== "string" || !v.trim()) throw zle(`Pole „${nazwa}”: ${p.opis}.`);
    const max = p.max ?? 300;
    if (v.trim().length > max) throw zle(`Pole „${nazwa}” ma ponad ${max} znaków.`);
    return v.trim();
  };
  switch (p.typ) {
    case "tekst": {
      const t = tekst();
      if (p.wybor && !p.wybor.includes(t)) throw zle(`Pole „${nazwa}”: jedno z: ${p.wybor.join(", ")}.`);
      const n = p.norma ? p.norma(t) : t;
      if (n === null) throw zle(`Pole „${nazwa}”: ${p.opis}.`);
      return n;
    }
    case "data": {
      const t = tekst();
      if (!/^\d{4}-/.test(t) || Number.isNaN(Date.parse(`${t}T12:00:00Z`)) || !jestData(t)) throw zle(`Pole „${nazwa}”: data RRRR-MM-DD.`);
      return t;
    }
    case "liczba":
      if (typeof v !== "number" || !Number.isFinite(v) || (p.calkowita && !Number.isInteger(v)) || v < (p.min ?? 0) || v > (p.max ?? 1_000_000)) {
        throw zle(`Pole „${nazwa}”: liczba${p.calkowita ? " całkowita" : ""} od ${p.min ?? 0} do ${p.max ?? 1_000_000}.`);
      }
      return v;
    case "tak_nie":
      if (typeof v !== "boolean") throw zle(`Pole „${nazwa}”: true albo false.`);
      return v;
    case "id":
      if (typeof v !== "string" || !UUID_RE.test(v)) throw zle(`Pole „${nazwa}”: id z odczytu OnTime.`);
      return v;
    case "lista_id":
      if (!Array.isArray(v) || !v.length || v.length > LISTA_MAX || !v.every((x) => typeof x === "string" && UUID_RE.test(x))) throw zle(`Pole „${nazwa}”: od 1 do ${LISTA_MAX} id z odczytu OnTime.`);
      return [...new Set(v as string[])];
    case "dostawca":
      return poNazwie("suppliers", "dostawcy", tekst());
    case "handlowiec":
      return poNazwie("sales_people", "handlowca", tekst());
    case "towar":
      return towar(typeof v === "number" ? String(v) : tekst());
    case "plik": {
      const f = (v ?? {}) as { nazwa?: unknown; tresc?: unknown };
      if (typeof f.nazwa !== "string" || !f.nazwa.trim() || f.nazwa.length > 200 || typeof f.tresc !== "string") throw zle(`Pole „${nazwa}”: { nazwa, tresc } z treścią w base64.`);
      const bytes = Buffer.from(f.tresc, "base64");
      if (!bytes.length || bytes.length > PLIK_MAX) throw zle(`Pole „${nazwa}”: plik jest pusty albo ma ponad 10 MB.`);
      return new File([new Uint8Array(bytes)], f.nazwa.trim(), { type: MIME[f.nazwa.trim().toLowerCase().split(".").pop() ?? ""] ?? "application/octet-stream" });
    }
  }
}

const MIME: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", tif: "image/tiff", tiff: "image/tiff", csv: "text/csv", xml: "application/xml",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const STERUJACE = new Set(["operacja", "sprawdz", "odcisk", "zgoda"]);

async function dane(c: Czynnosc, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const obce = Object.keys(input).filter((k) => !STERUJACE.has(k) && !Object.hasOwn(c.pola, k));
  if (obce.length) throw zle(`Nie ma pola: ${obce.slice(0, 5).join(", ")}. Pola tej czynności: ${Object.keys(c.pola).join(", ")}.`);
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(c.pola)) {
    const v = input[k];
    if (v === undefined || (v === null && p.opcja && !p.czysci)) {
      if (!p.opcja) throw zle(`Brak pola „${k}”: ${p.opis}.`);
    } else out[k] = v === null && p.czysci ? null : await wartosc(k, p, v);
  }
  return out;
}

/** Akcje zgłaszają odmowę na kilka sposobów; `success/ok: false` albo samo `error` znaczy, że nic nie zapisały. */
export function odmowa(w: unknown): string | null {
  if (!w || typeof w !== "object") return null;
  const r = w as { ok?: unknown; success?: unknown; error?: unknown; message?: unknown; feedback?: { message?: unknown; description?: unknown; title?: unknown } };
  if (r.ok !== false && r.success !== false && !(typeof r.error === "string" && r.error && r.ok !== true && r.success !== true)) return null;
  const tekst = [r.error, r.message, r.feedback?.message, r.feedback?.description, r.feedback?.title].find((x) => typeof x === "string" && x);
  return (tekst as string | undefined) ?? "OnTime odmówił zapisu.";
}

const skrot = (v: unknown) => createHash("sha256").update(JSON.stringify(v, (_k, x) => (x instanceof File ? x.name : x)) ?? "null").digest("hex");
/** Odmowa tylko z nazwy: mail mógł wyjść albo dokument mógł powstać, więc ponowienie zrobiłoby to drugi raz. */
const MOGLO_SIE_STAC = /wysłan[yae],? ale|wyszedł z|sprawdź w subiekcie|sprawdź „wysłane”/i;
/** Loginy z kart dostawców nie wychodzą poza OnTime, a pola z „_” (wersje plików, zaznaczenia) służą tylko odciskowi; ten liczy się z całości. */
const widoczny = (stan: unknown) => JSON.parse(JSON.stringify(stan ?? null, (k, v) => (k.startsWith("_") ? undefined : typeof v === "string" ? withoutCredentials(v) : v)));

export async function wykonajCzynnosc(nazwa: string, c: Czynnosc, input: Record<string, unknown>, writer: FirmaWriter): Promise<object> {
  return runAsUser(writer.id, async () => {
    const d = (await dane(c, input)) as never;
    const przed = await c.stan(d, writer);
    // Zgoda dotyczy tej czynności, tych pól i tego konta, a nie samego stanu: inny adresat z tym samym odciskiem to inna zmiana.
    const odcisk = skrot([nazwa, writer.id, d, przed]);
    if (input.sprawdz === true) return { sprawdzone: true, przed: widoczny(przed), odcisk };
    if (typeof input.odcisk !== "string") throw zle("Najpierw sprawdz: true, potem zapis z odciskiem z tej odpowiedzi.");
    if (typeof input.zgoda !== "string" || !/^[\w-]{1,40}$/.test(input.zgoda)) throw zle("Podaj zgoda: numer decyzji właściciela.");
    const klucz = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    // Ta sama prośba wysłana drugi raz dostaje wynik pierwszej, także gdy pierwsza odpowiedź zginęła po drodze.
    const zapis = oncePerRequest(`firma:${nazwa}`, klucz, async () => {
      if (input.odcisk !== odcisk) throw new FirmaWriteError(409, "Od przygotowania tej zmiany coś się w OnTime zmieniło. Odczytaj stan i przygotuj ją jeszcze raz.");
      console.info(`[firma AI] ${nazwa}, zgoda ${input.zgoda}, konto ${writer.email}`);
      const bezZmian = async () => skrot(await c.stan(d, writer)) === skrot(przed);
      let wynik: unknown;
      try {
        // Część akcji oddaje odmowę jako `actionError` zamiast rzucać: tu znów jest wyjątkiem, inaczej wyszłaby jako udany zapis.
        wynik = await unwrapActionResult(c.zapisz(d, writer));
      } catch (e) {
        if (e instanceof FirmaWriteError) throw e;
        // Akcja rzuciła błąd: pewna odmowa jest tylko wtedy, gdy stan został taki sam i nie mógł wyjść mail.
        if (!c.mail && (await bezZmian().catch(() => false))) throw new FirmaWriteError(409, e instanceof Error && e.message ? e.message.slice(0, 300) : "OnTime odmówił zapisu.");
        throw e;
      }
      const nie = odmowa(wynik);
      if (nie) {
        if (MOGLO_SIE_STAC.test(nie) || !(await bezZmian().catch(() => false))) throw new Error(nie);
        throw new FirmaWriteError(409, nie.slice(0, 300));
      }
      const w = (wynik ?? {}) as { warning?: unknown; ostrzezenie?: unknown };
      const ostrzezenie = w.ostrzezenie ?? w.warning;
      return { przed: widoczny(przed), po: widoczny(await c.stan(d, writer)), ...(typeof ostrzezenie === "string" ? { ostrzezenie } : {}) };
    });
    return zapis.catch((e: unknown) => {
      if (e instanceof FirmaWriteError) forgetRequest(`firma:${nazwa}`, klucz);
      throw e;
    });
  });
}

/** Spis dla firmy AI: z niego pracownik wie, co może zaproponować i jakie pola podać. */
export const opisCzynnosci = (lista: Record<string, Czynnosc>) =>
  Object.fromEntries(
    Object.entries(lista).map(([nazwa, c]) => [
      nazwa,
      {
        dzial: c.dzial, opis: c.opis, ...(c.mail ? { mail: true } : {}),
        pola: Object.fromEntries(Object.entries(c.pola).map(([k, p]) => [k, { typ: p.typ, opis: p.opis, ...(p.opcja ? { opcja: true } : {}), ...(p.czysci ? { null: "czyści" } : {}), ...(p.wybor ? { wybor: p.wybor } : {}) }])),
      },
    ])
  );
