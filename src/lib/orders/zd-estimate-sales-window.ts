/**
 * Okno sprzedaży kreatora ZD (Data od / Data do).
 * „manual” = użytkownik ustawił daty ręcznie → nie nadpisuj z zapasu dostawcy.
 */

import { salesWindowFromDniZapasu } from "@/lib/orders/zd-estimate-manual";

export type ZdEstimateSalesWindowSource = "stock" | "manual";

export function shouldApplyStockSalesWindow(
  source: ZdEstimateSalesWindowSource
): boolean {
  return source === "stock";
}

export type ZdEstimateSalesWindow = { dataOd: string; dataDo: string };

/**
 * Okno po wyborze zakresu (grupa / cecha / dostawca).
 * Karta dostawcy ustawia okno tylko przy pierwszym wyborze zakresu na stronie;
 * zmiana zakresu liczy nowy zakres na tym samym przedziale (decyzja zakupów 11.2026).
 */
export function salesWindowForScopePick(input: {
  source: ZdEstimateSalesWindowSource;
  /** Na stronie był już wybrany zakres (także przed przełączeniem grupa ↔ cecha). */
  hadScope: boolean;
  current: ZdEstimateSalesWindow;
  card: ZdEstimateSalesWindow;
}): ZdEstimateSalesWindow {
  if (input.hadScope || !shouldApplyStockSalesWindow(input.source)) {
    return input.current;
  }
  return input.card;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Okno z linku Kreatora (od/do) — tylko poprawne daty, od ≤ do. */
export function parseSalesWindowParam(
  od: string | null | undefined,
  doKey: string | null | undefined
): ZdEstimateSalesWindow | null {
  const dataOd = String(od ?? "").trim();
  const dataDo = String(doKey ?? "").trim();
  if (!ISO_DAY.test(dataOd) || !ISO_DAY.test(dataDo)) return null;
  if (Number.isNaN(Date.parse(dataOd)) || Number.isNaN(Date.parse(dataDo))) return null;
  return dataOd <= dataDo ? { dataOd, dataDo } : null;
}

/**
 * Po zmianie „Data do”:
 * - stock → przesuń Data od wg dniZapasu (okno spójne z zapasem)
 * - manual → zostaw Data od (nie kasuj ręcznego zakresu)
 */
export function nextDataOdAfterDataDoChange(input: {
  source: ZdEstimateSalesWindowSource;
  dataDo: string;
  dataOd: string;
  dniZapasu: number;
}): string {
  if (input.source === "manual") return input.dataOd;
  const n = Math.round(Number(input.dniZapasu));
  if (!Number.isFinite(n) || n < 1 || !input.dataDo.trim()) return input.dataOd;
  return salesWindowFromDniZapasu(n, input.dataDo).dataOd;
}

/** Ten sam łańcuch fallbacku co pole „Dni zapasu” przy launch. */
export function resolveLaunchDniZapasu(input: {
  supplierDniZapasu?: number | null;
  groupDniZapasu?: number | null;
  quickGroupDniZapasu?: number | null;
  /** Ostatnie dni z prefs użytkownika — tylko gdy brak interwału stock. */
  prefsDniZapasu?: number | null;
  defaultDni: number;
}): number {
  const pick = (v: number | null | undefined) =>
    v != null && Number.isFinite(v) && v >= 1 ? Math.round(v) : null;
  return (
    pick(input.supplierDniZapasu) ??
    pick(input.groupDniZapasu) ??
    pick(input.quickGroupDniZapasu) ??
    pick(input.prefsDniZapasu) ??
    Math.max(1, Math.round(input.defaultDni))
  );
}
