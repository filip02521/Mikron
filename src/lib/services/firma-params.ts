/** Wspólne parametry i listy widoków `/api/firma/*`. */
export type FirmaParams = { dostawca: string; q: string; limit: number; tabela: string; id: string; strona: number; obliczenie: string; tw: number[] };

const LIMIT_DEFAULT = 40;
const LIMIT_MAX = 200;

export function parseFirmaParams(search: URLSearchParams): FirmaParams {
  const text = (key: string) => (search.get(key) ?? "").trim().slice(0, 100).toLocaleLowerCase("pl");
  const limit = Number(search.get("limit"));
  return {
    dostawca: text("dostawca"),
    q: text("q"),
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, LIMIT_MAX) : LIMIT_DEFAULT,
    tabela: text("tabela"),
    id: text("id"),
    strona: Math.min(10_000, Math.max(1, Math.trunc(Number(search.get("strona"))) || 1)),
    obliczenie: /^[0-9a-f]{16}$/.test(search.get("obliczenie") ?? "") ? search.get("obliczenie")! : "",
    tw: [...new Set((search.get("tw") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31))].slice(0, 200),
  };
}

export const has = (needle: string, ...values: Array<string | null | undefined>) =>
  !needle || values.some((v) => v?.toLocaleLowerCase("pl").includes(needle));

/**
 * W uwagach na karcie dostawcy ktoś może wpisać dane logowania. Pracownikowi firmy AI nie są potrzebne, a trafiłyby
 * do notatek spraw, więc wiersz, w którym o nich mowa, i wiersz po nim zostają w OnTime.
 */
export function withoutCredentials(text: string | null | undefined): string {
  const lines = (text ?? "").split(/\r?\n/);
  const secret = lines.map((l) => /has[łl]o|has[łl]em|password|passwd|\bpass\b|\blogin\b|\bpin\b/i.test(l));
  return lines.map((l, i) => (secret[i] || (secret[i - 1] && l.trim()) ? "(dane logowania są tylko w OnTime)" : l)).filter((l, i, all) => l !== all[i - 1] || !l.startsWith("(dane")).join("\n");
}

/** Ucięta lista zawsze mówi, ile było całości: inaczej brak na liście wygląda jak brak w systemie. */
export const cut = <T>(rows: T[], limit: number) => ({ razem: rows.length, pokazano: Math.min(rows.length, limit), lista: rows.slice(0, limit) });
