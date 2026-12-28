// Jedno kliknięcie = jeden zapis, nawet gdy to samo żądanie dotrze kilka razy.
// Przy zrywanym połączeniu (VPN) przeglądarka sama wysyła POST akcji ponownie; bez tego każda
// kopia tworzyła nowe ZD, a wysyłka maila odpowiadała „właśnie się wysyła”, choć mail wychodził.
// Kopia z tym samym kluczem czeka na wynik pierwszej i dostaje ten sam wynik.
//
// shortcut: pamięć procesu (jeden serwer OnTime, jak `sendingDokIds`); przy kilku instancjach — klucz w bazie.

const KEEP_MS = 15 * 60_000;
const KEY_RE = /^[A-Za-z0-9-]{8,64}$/;

type Entry = { promise: Promise<unknown>; doneAt: number | null };

function store(): Map<string, Entry> {
  const g = globalThis as typeof globalThis & { __ontimeOncePerRequest?: Map<string, Entry> };
  g.__ontimeOncePerRequest ??= new Map();
  return g.__ontimeOncePerRequest;
}

/** Poprawny klucz żądania z klienta albo null (stary klient bez klucza — działa jak dotąd). */
export function requestKey(value: unknown): string | null {
  return typeof value === "string" && KEY_RE.test(value) ? value : null;
}

/**
 * `run` wykona się raz na `scope` + `key`; kolejne wywołania z tym kluczem (także po zakończeniu,
 * przez 15 min) dostają ten sam wynik. Bez klucza — zwykłe wywołanie.
 */
export function oncePerRequest<T>(scope: string, key: string | null, run: () => Promise<T>): Promise<T> {
  if (!key) return run();
  const map = store();
  const now = Date.now();
  for (const [k, e] of map) if (e.doneAt != null && now - e.doneAt > KEEP_MS) map.delete(k);
  const id = `${scope}:${key}`;
  const existing = map.get(id);
  if (existing) return existing.promise as Promise<T>;
  const entry: Entry = { promise: Promise.resolve(), doneAt: null };
  entry.promise = run().finally(() => {
    entry.doneAt = Date.now();
  });
  map.set(id, entry);
  return entry.promise as Promise<T>;
}

/** Pewna odmowa (nic nie zapisano): następna próba z tym samym kluczem ma ruszyć od nowa. */
export function forgetRequest(scope: string, key: string): void {
  store().delete(`${scope}:${key}`);
}
