/**
 * Linie ZD od firmy AI: czy ilość jest w jednostce dokumentu i czy to właściwa karta towaru. Pracownik podaje obie liczby,
 * ilość na dokumencie i sztuki, które przyjadą; gdy się nie zgadzają, linia nie przechodzi. „1” w ZD bywa kartonem.
 * Reguły te same co w Kreatorze (opakowania, pary, zestawy, wykluczenia, „tylko na prośbę”). Czysta funkcja.
 */
import { isValidBomPolicyPair, normalizeDemandAllocation, normalizePurchaseTarget, purchaseTargetBlocksComponents } from "@/lib/orders/zd-estimate-bom-policy";
import { packagingDocumentMode, type PackagingLookup } from "@/lib/orders/zd-estimate-packaging";
import type { ZdProductPairRef } from "@/lib/orders/zd-product-pair-units";

export type FirmaZdLineInput = {
  twId: number;
  symbol: string;
  /** Liczba wpisywana na dokument. */
  ilosc: number;
  jednostka: string;
  /** Ile sztuk ma przyjechać. */
  sztuk: number;
  /** Dlaczego inaczej niż Kreator. */
  powod?: string | null;
};

type SetRef = {
  parentTwId: number;
  parentSymbol: string | null;
  demandAllocation?: string | null;
  purchaseTarget?: string | null;
  components: ReadonlyArray<{ componentTwId: number; componentSymbol: string | null }>;
};

export type FirmaZdRules = {
  /** Po nałożeniu par, z `buildZdPackagingLookup`. */
  packaging: ReadonlyMap<number, PackagingLookup>;
  pairs: ReadonlyArray<ZdProductPairRef & { packSymbol?: string | null }>;
  sets: readonly SetRef[];
  /** Wykluczone ręcznie, z nazwy (outlet, wycofane) i zęby. */
  excluded: ReadonlySet<number>;
  onRequest: ReadonlySet<number>;
  /** Towar → sztuki z próśb w tym zamówieniu. */
  requested: ReadonlyMap<number, number>;
  /** Ilość na ZD, którą policzył Kreator; brak wpisu = Kreator tego towaru nie zamawia. null = Kreator nie był liczony. */
  proposed: ReadonlyMap<number, number> | null;
};

export type FirmaZdLine = {
  twId: number;
  symbol: string;
  ilosc: number;
  jednostka: string;
  sztukWJednostce: number;
  sztuk: number;
  zKreatora: number | null;
  powod: string | null;
};

/** Co kupujemy przy zestawie, jednym zdaniem. */
const SET_RULES: Record<string, string> = {
  components: "zestaw składamy sami, kupujemy składniki",
  as_sold: "zestaw i składniki kupujemy osobno",
  kit_only: "kupujemy tylko cały komplet",
  kit_from_components: "kupujemy tylko cały komplet, sprzedaż składników też się w niego liczy",
};
export const setRule = (purchaseTarget: string | null | undefined) => SET_RULES[purchaseTarget ?? "components"] ?? SET_RULES.components!;

const PIECES = "szt.";

/** Jednostka, w której dostawca czyta ilość na ZD, i ile w niej sztuk. */
export function zdDocumentUnit(p: PackagingLookup | undefined): { jednostka: string; sztuk: number; wielokrotnosc: number } {
  const n = Math.trunc(Number(p?.unitsPerPackage) || 0);
  if (!p || n <= 1) return { jednostka: PIECES, sztuk: 1, wielokrotnosc: 1 };
  if (packagingDocumentMode(p) !== "packages") return { jednostka: PIECES, sztuk: 1, wielokrotnosc: n };
  return { jednostka: p.packageLabel?.trim() || "op.", sztuk: n, wielokrotnosc: Math.max(1, Math.trunc(Number(p.orderMultiple) || 1)) };
}

/** Dlaczego tej karty nie zamawiamy; null = to właściwa karta. */
export function wrongCardReason(twId: number, rules: Pick<FirmaZdRules, "pairs" | "sets">): string | null {
  const pair = rules.pairs.find((p) => p.pieceTwId === twId);
  if (pair) return `to sztuka z opakowania; zamawia się opakowanie ${pair.packSymbol || `twId ${pair.packTwId}`} (${pair.unitsPerPack} szt.)`;
  let blockedBy: string | null = null;
  for (const s of rules.sets) {
    const allocation = normalizeDemandAllocation(s.demandAllocation);
    const target = normalizePurchaseTarget(s.purchaseTarget);
    if (!isValidBomPolicyPair(allocation, target)) continue;
    if (s.parentTwId === twId && allocation === "explode") {
      return `ten zestaw składamy sami; zamawia się składniki: ${s.components.map((c) => c.componentSymbol || `twId ${c.componentTwId}`).join(", ")}`;
    }
    if (!s.components.some((c) => c.componentTwId === twId)) continue;
    // Składnik potrzebny też do zestawu, który składamy, kupujemy mimo innego kompletu (jak w Kreatorze).
    if (allocation === "explode") return null;
    if (purchaseTargetBlocksComponents(target)) blockedBy ??= `ten składnik kupujemy tylko w komplecie ${s.parentSymbol || `twId ${s.parentTwId}`}`;
  }
  return blockedBy;
}

export function checkFirmaZdLines(lines: readonly FirmaZdLineInput[], rules: FirmaZdRules): { bledy: string[]; pozycje: FirmaZdLine[] } {
  const bledy: string[] = [];
  const pozycje: FirmaZdLine[] = [];
  for (const l of lines) {
    const powod = l.powod?.trim() || null;
    const fail = (why: string) => bledy.push(`${l.symbol}: ${why}`);
    const unit = zdDocumentUnit(rules.packaging.get(l.twId));
    const proposed = rules.proposed?.get(l.twId) ?? (rules.proposed ? 0 : null);
    const card = wrongCardReason(l.twId, rules);
    if (card) fail(card);
    else if (rules.excluded.has(l.twId)) fail("jest wykluczony z zamówień w Kreatorze");
    else if (rules.onRequest.has(l.twId) && !rules.requested.has(l.twId)) fail("zamawiamy go tylko na prośbę, a w tym zamówieniu nie ma prośby na ten towar");
    else if (normalizeUnit(l.jednostka) !== normalizeUnit(unit.jednostka) || l.sztuk !== l.ilosc * unit.sztuk) {
      fail(`na ZD wpisuje się ${unit.sztuk > 1 ? `opakowania: 1 ${unit.jednostka} = ${unit.sztuk} szt.` : "sztuki"}, więc ${l.ilosc} na ZD to ${l.ilosc * unit.sztuk} szt., a podano ${l.ilosc} ${l.jednostka} = ${l.sztuk} szt.`);
    } else if (l.ilosc % unit.wielokrotnosc !== 0 && !powod) {
      fail(`zamawia się po ${unit.wielokrotnosc} ${unit.jednostka}; inna ilość wymaga pola powod`);
    } else if (proposed != null && proposed !== l.ilosc && !powod) {
      fail(proposed > 0 ? `Kreator policzył ${proposed} ${unit.jednostka}, a w zamówieniu jest ${l.ilosc}; zmiana wymaga pola powod` : "Kreator nie zamawia teraz tego towaru; dopisanie go wymaga pola powod");
    } else if (proposed == null && l.sztuk < (rules.requested.get(l.twId) ?? 0) && !powod) {
      fail(`prośby w tym zamówieniu to ${rules.requested.get(l.twId)} szt., a przyjedzie ${l.sztuk}; mniejsza ilość wymaga pola powod`);
    }
    pozycje.push({ twId: l.twId, symbol: l.symbol, ilosc: l.ilosc, jednostka: unit.jednostka, sztukWJednostce: unit.sztuk, sztuk: l.ilosc * unit.sztuk, zKreatora: proposed, powod });
  }
  return { bledy, pozycje };
}

const normalizeUnit = (u: string) => u.trim().toLowerCase().replace(/\.$/, "");
