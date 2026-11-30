/**
 * Kod z maila → towar w Subiekcie, z kontrolą nazwy i wariantu (pomiar: sekcje 10–11 planu).
 * - Ten sam numer bywa kodem Mikran (PLU/EAN) jednego towaru i symbolem innego — sprawdzamy oba.
 * - Kod sklepu z opcją („16011-3”) to rodzina; opcję rozstrzyga wariant z tekstu albo handlowiec.
 * - Towar z kodu bez wspólnego słowa z nazwą w mailu nigdy nie jest „pewne” (4 z 52 w pomiarze, jeden trafił na ZK).
 * - Wariant z tekstu (odcień, numer, kolor, rozmiar) inny niż w towarze z kodu → rodzeństwo na górze, „do sprawdzenia”.
 */

import { foldSearchText } from "@/lib/search/keywords";
import type { SubiektProduct } from "@/lib/subiekt/types";

export type CodeHit = { product: SubiektProduct; via: "kod Mikran" | "symbol" | "kod sklepu" };

export type CodeSearch = (params: { symbol?: string; search?: string; pageSize: number }) => Promise<SubiektProduct[]>;

const isActive = (p: SubiektProduct) => !p.tw_Zablokowany;
const fold = (s: unknown) => foldSearchText(String(s ?? "")).toLowerCase();

/** Synonimy z pomiaru: ta sama rzecz innym słowem w mailu i w Subiekcie. */
const SYNONYMS: Record<string, string> = { rozci: "rozpu", wiert: "frez", frezy: "frez" };
const STOP = new Set(["sztuk", "sztuka", "opako", "zesta", "promo", "nowos", "gratis", "mikra", "produ", "towar", "kolor", "rozmi", "orygi"]);

/** Rdzenie (5 liter) znaczących słów nazwy — do kontroli „czy to ten sam towar”. */
export function significantWords(text: string): Set<string> {
  return new Set(
    fold(text)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && /[a-z]/.test(w) && !/^\d/.test(w))
      .map((w) => w.slice(0, 5))
      .map((w) => SYNONYMS[w] ?? w)
      .filter((w) => !STOP.has(w))
  );
}

/** Nazwa z maila i nazwa towaru mają wspólne znaczące słowo. Mail bez słów (sam kod) niczego nie przeczy. */
export function nameAgrees(mailName: string, productName: string): boolean {
  const m = significantWords(mailName);
  if (m.size === 0) return true;
  const p = significantWords(productName);
  return [...m].some((w) => p.has(w));
}

export type VariantToken = { kind: "shade" | "nr" | "size" | "color" | "code" | "pack"; value: string };

const COLOR_STEMS: Array<[RegExp, string]> = [
  [/ziel|green/, "green"],
  [/zolt|yellow/, "yellow"],
  [/niebie|blue/, "blue"],
  [/czerw|red\b/, "red"],
  [/czarn|black/, "black"],
  [/bial|white/, "white"],
  [/szar|grey|gray/, "grey"],
  [/fiolet|violet/, "violet"],
  [/pomaran|orange/, "orange"],
  [/rozow|pink/, "pink"],
  [/braz|brown/, "brown"],
  [/opaque/, "opaque"],
  [/berry/, "berry"],
  [/clear|bezbarw/, "clear"],
  [/bezow|beige/, "beige"],
];

export function normalizeShade(s: string): string {
  return s.toUpperCase().replace(",", ".");
}

/** Warianty widoczne w tekście: odcień (A3,5), numer (nr 06, „nr 11 (15)”), rozmiar (98x16), kolor. */
export function variantTokens(text: string): VariantToken[] {
  const out: VariantToken[] = [];
  const raw = String(text ?? "");
  for (const m of raw.matchAll(/(?:^|[^\p{L}\d])([ABCD][1-4](?:[.,]5)?|BL[1-4]|OM[1-3])(?=$|[^\p{L}\d])/giu)) out.push({ kind: "shade", value: normalizeShade(m[1]!) });
  for (const m of raw.matchAll(/\bnr\.?\s*0*(\d{1,3})(?:\s*\(\s*0*(\d{1,3})\s*\))?/gi)) {
    out.push({ kind: "nr", value: m[1]! });
    if (m[2]) out.push({ kind: "nr", value: m[2] });
  }
  for (const m of raw.matchAll(/\b(\d{2,3})\s*[x×]\s*(\d{1,3})\b/g)) out.push({ kind: "size", value: `${m[1]}x${m[2]}` });
  // Symbol wariantu w nazwie („szczelinowiec … 33/010”) i rozmiar opakowania („48szt”, „(100szt)”).
  for (const m of raw.matchAll(/(?:^|[\s-])(\d{2,3}\/\d{2,3})(?=$|[\s,.;)])/g)) out.push({ kind: "code", value: m[1]! });
  for (const m of raw.matchAll(/\b(\d{1,4})\s*szt\b\.?/gi)) out.push({ kind: "pack", value: String(Number(m[1])) });
  const f = fold(raw);
  for (const [re, value] of COLOR_STEMS) if (re.test(f)) out.push({ kind: "color", value });
  return out;
}

/** Tekst i towar mają warianty tego samego rodzaju, ale żaden się nie pokrywa (A3 vs A1, zielona vs fioletowa). */
export function variantConflict(mailText: string, productName: string): VariantToken[] {
  const m = variantTokens(mailText);
  const p = variantTokens(productName);
  const conflicts: VariantToken[] = [];
  for (const kind of ["shade", "nr", "size", "color", "code", "pack"] as const) {
    const mv = m.filter((t) => t.kind === kind).map((t) => t.value);
    const pv = p.filter((t) => t.kind === kind).map((t) => t.value);
    if (mv.length && pv.length && !mv.some((v) => pv.includes(v))) conflicts.push(...m.filter((t) => t.kind === kind));
  }
  // „frez nr 205” przy towarze „Frez 204 …” (bez „nr” w nazwie): numer z maila musi być w nazwie albo symbolu.
  const mailNr = m.filter((t) => t.kind === "nr").map((t) => t.value);
  if (mailNr.length && !p.some((t) => t.kind === "nr")) {
    const nums = String(productName ?? "").split(/[^0-9]+/).filter(Boolean).map((x) => String(Number(x)));
    if (!mailNr.some((v) => nums.includes(v))) conflicts.push(...m.filter((t) => t.kind === "nr"));
  }
  return conflicts;
}

/** Rodzaje wariantów w nazwie towaru, których mail nie podaje (kolor, odcień, numer) — kod rodziny bez wyboru wariantu. */
export function variantKindsMissingInMail(mailText: string, productName: string): Array<VariantToken["kind"]> {
  const m = new Set(variantTokens(mailText).map((t) => t.kind));
  const kinds = new Set(variantTokens(productName).map((t) => t.kind).filter((k) => k === "color" || k === "shade" || k === "nr"));
  return [...kinds].filter((k) => !m.has(k));
}

/** Towar ma wariant „label”: odcień, numer (bez zer z przodu, też w symbolu), kolor albo kod (R1, W20, BL2). */
export function labelMatches(label: string, p: SubiektProduct): boolean {
  const l = label.trim();
  if (/^\d{2,3}\/\d{2,3}$/.test(l)) return `${p.tw_Nazwa ?? ""} ${p.tw_Symbol ?? ""}`.includes(l);
  const name = String(p.tw_Nazwa ?? "");
  const symbol = String(p.tw_Symbol ?? "");
  if (/^[ABCD][1-4](?:[.,]5)?$|^BL[1-4]$|^OM[1-3]$/i.test(l)) {
    return variantTokens(`${name} ${symbol}`).some((t) => t.kind === "shade" && t.value === normalizeShade(l));
  }
  if (/^\d{1,4}$/.test(l)) {
    const n = String(Number(l));
    const nums = `${name} ${symbol}`.split(/[^0-9]+/).filter(Boolean).map((x) => String(Number(x)));
    return nums.includes(n);
  }
  const color = COLOR_STEMS.find(([re]) => re.test(fold(l)));
  if (color) return variantTokens(name).some((t) => t.kind === "color" && t.value === color[1]);
  const words = fold(`${name} ${symbol}`).split(/[^a-z0-9.,]+/);
  return words.includes(fold(l));
}

/** Kandydaci z kodu: PLU/EAN, symbol, kod sklepu z opcją. Tylko aktywne, bez powtórzeń. */
export async function productsForCode(code: string, search: CodeSearch): Promise<CodeHit[]> {
  const shop = code.match(/^(\d{3,6})-(\d{1,2})$/);
  const key = shop?.[1] ?? code;
  const hits = (await search({ search: key, pageSize: 50 })).filter(isActive);
  const out: CodeHit[] = [];
  const seen = new Set<number>();
  const add = (product: SubiektProduct, via: CodeHit["via"]) => {
    if (!seen.has(product.tw_Id)) {
      seen.add(product.tw_Id);
      out.push({ product, via });
    }
  };
  for (const p of hits) if (String(p.tw_PLU ?? "") === key || String(p.tw_PodstKodKresk ?? "") === key) add(p, shop ? "kod sklepu" : "kod Mikran");
  if (!shop) {
    let bySymbol = hits.filter((p) => fold(p.tw_Symbol) === fold(code));
    if (!bySymbol.length) bySymbol = (await search({ symbol: code, pageSize: 10 })).filter((p) => isActive(p) && fold(p.tw_Symbol) === fold(code));
    for (const p of bySymbol) add(p, "symbol");
  }
  return out;
}

/**
 * Rdzeń nazwy towaru bez wariantów i miar — do szukania rodzeństwa („frez paskiem”, „style ceram deep”).
 * Słowa z polskimi znakami jak w Subiekcie: wyszukiwarka nie dopasuje „koncowki” do „Końcówki”.
 */
export function familyCore(productName: string): string[] {
  const variantValues = new Set(variantTokens(productName).map((t) => t.value.toLowerCase()));
  return String(productName ?? "")
    .toLowerCase()
    .split(/[^\p{L}0-9]+/u)
    .filter((w) => {
      const f = fold(w);
      return f.length >= 4 && /[a-z]/.test(f) && !/\d/.test(f) && !variantValues.has(f) && !COLOR_STEMS.some(([re]) => re.test(f));
    })
    .slice(0, 3);
}

/** Rodzeństwo towaru z wariantem z maila: ta sama grupa Subiektu, rdzeń nazwy, wariant jako całe słowo/liczba. */
export async function siblingsWith(
  anchor: SubiektProduct,
  want: (p: SubiektProduct) => boolean,
  search: CodeSearch,
  extraWord?: string | null
): Promise<SubiektProduct[]> {
  const core = familyCore(String(anchor.tw_Nazwa ?? ""));
  if (!core.length) return [];
  // Nazwy w jednej rodzinie bywają niespójne („AnyCubic EcoPrint … biała” / „EcoPrint żywica … szara”) —
  // kolejne pary słów rdzenia, aż któraś da rodzeństwo z wariantem.
  const windows = [core.slice(0, 2), core.slice(1, 3), core.slice(0, 1), core.slice(1, 2)].filter((w) => w.length);
  const tried = new Set<string>();
  for (const w of windows) {
    const query = [...w, ...(extraWord ? [extraWord] : [])].join(" ");
    if (tried.has(query)) continue;
    tried.add(query);
    const rows = (await search({ search: query, pageSize: 50 })).filter(isActive);
    const found = rows.filter(
      (p) =>
        p.tw_Id !== anchor.tw_Id &&
        (anchor.tw_IdGrupa == null || p.tw_IdGrupa == null || p.tw_IdGrupa === anchor.tw_IdGrupa) &&
        want(p)
    );
    // Najbliższe kotwicy pierwsze: „Deep Dentin 20g A3” przed „Pow Opaquer 80g A3” (wspólne słowa i miary nazwy).
    const anchorWords = new Set(fold(anchor.tw_Nazwa).split(/[^a-z0-9]+/).filter((w) => w.length >= 2));
    const near = (p: SubiektProduct) => fold(p.tw_Nazwa).split(/[^a-z0-9]+/).filter((w) => anchorWords.has(w)).length;
    if (found.length) return [...found].sort((a, b) => near(b) - near(a));
  }
  return [];
}
