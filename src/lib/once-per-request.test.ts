import { describe, expect, it, vi } from "vitest";
import { oncePerRequest, requestKey } from "./once-per-request";

describe("oncePerRequest", () => {
  it("powtórzone żądanie z tym samym kluczem nie wykonuje zapisu drugi raz", async () => {
    let release!: (v: string) => void;
    const run = vi.fn(() => new Promise<string>((r) => (release = r)));
    const first = oncePerRequest("zd-create:u1", "klucz-0001", run);
    const replay = oncePerRequest("zd-create:u1", "klucz-0001", run);
    release("ZD 184");
    expect(await first).toBe("ZD 184");
    expect(await replay).toBe("ZD 184");
    // Kopia po zakończeniu pierwszego też dostaje ten sam wynik.
    expect(await oncePerRequest("zd-create:u1", "klucz-0001", run)).toBe("ZD 184");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("nowe kliknięcie (inny klucz) albo inny użytkownik wykonuje zapis", async () => {
    const run = vi.fn(async () => "ok");
    await oncePerRequest("zd-mail:u1", "klucz-0002", run);
    await oncePerRequest("zd-mail:u1", "klucz-0003", run);
    await oncePerRequest("zd-mail:u2", "klucz-0002", run);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("bez klucza (stary klient) działa jak zwykłe wywołanie", async () => {
    const run = vi.fn(async () => 1);
    await oncePerRequest("zd-create:u1", requestKey(undefined), run);
    await oncePerRequest("zd-create:u1", requestKey("zły klucz!"), run);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
