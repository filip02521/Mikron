import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Konto, w którego imieniu działa zapis firmy AI (`POST /api/firma/zapis`). Bez ciasteczka sesji: `getSessionUser` bierze stąd tylko id,
 * a rolę i obszary czyta z bazy, więc każda akcja sprawdza uprawnienia jak przy kliknięciu na ekranie.
 * Ustawia to wyłącznie `firma-actions.ts`, po sprawdzeniu tokenu i konta zapisu.
 */
const acting = new AsyncLocalStorage<string>();

export const runAsUser = <T>(userId: string, run: () => Promise<T>): Promise<T> => acting.run(userId, run);
export const actingUserId = (): string | null => acting.getStore() ?? null;
