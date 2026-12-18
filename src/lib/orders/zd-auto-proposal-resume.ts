import type { ZdAutoProposalLine } from "@/lib/data/zd-auto-proposals";
import type { ZdCreatePreviewLine } from "@/lib/orders/zd-estimate-create-zd";

/**
 * Pozycje panelu wysyłki dla propozycji automatu, która ma już ZD. Lista to pozycje DOKUMENTU
 * (`finalLines`, jednostki ZD), nie lista automatu: ZD z Kreatora przypięte do propozycji bywa inne
 * (14.12.2026 dostawca A — propozycja wiertło 5 + filtr 6, ZD sam filtr 2; panel pokazywał wiertło).
 * Nazwy i opakowania z linii propozycji, gdy towar na niej był; inaczej sam symbol z tw_Id.
 * Bez `finalLines` (stare propozycje) — lista propozycji jak dotąd.
 */
export function zdAutoProposalResumePreviewLines(input: {
  lines: readonly ZdAutoProposalLine[];
  finalLines: Readonly<Record<string, number>> | null;
}): ZdCreatePreviewLine[] {
  const fromProposal = (l: ZdAutoProposalLine, ilosc: number): ZdCreatePreviewLine => ({
    twId: l.twId,
    symbol: l.symbol,
    nazwa: l.nazwa,
    ilosc,
    packagingHint: l.unitLabel !== "szt" ? l.unitLabel : null,
    individualExtraPieces: l.prosbaPieces,
    piecesArriving: ilosc === l.zdUnits ? l.pieces : l.zdUnits > 0 ? Math.round((l.pieces / l.zdUnits) * ilosc) : null,
  });
  if (!input.finalLines) return input.lines.map((l) => fromProposal(l, l.zdUnits));
  const byTw = new Map(input.lines.map((l) => [l.twId, l]));
  const out: ZdCreatePreviewLine[] = [];
  for (const [key, raw] of Object.entries(input.finalLines)) {
    const twId = Math.trunc(Number(key));
    const ilosc = Math.max(0, Math.round(Number(raw) || 0));
    if (!(twId > 0) || ilosc <= 0) continue;
    const l = byTw.get(twId);
    out.push(
      l
        ? fromProposal(l, ilosc)
        : { twId, symbol: `tw_${twId}`, nazwa: "Pozycja spoza propozycji automatu", ilosc, packagingHint: null }
    );
  }
  // Kolejność jak na liście automatu, dopisane na końcu.
  const order = new Map(input.lines.map((l, i) => [l.twId, i]));
  return out.sort((a, b) => (order.get(a.twId) ?? Infinity) - (order.get(b.twId) ?? Infinity));
}
