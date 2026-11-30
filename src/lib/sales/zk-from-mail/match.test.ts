import { describe, expect, it } from "vitest";
import { cardHasEmail, matchZkClient, matchZkLine, matchZkMail, nameQueries, nipSearchForms, type ZkMatchDeps } from "./match";
import { parseCustomerMail, parseMailLine } from "./parse";
import type { SubiektKontrahent, SubiektProduct } from "@/lib/subiekt/types";

const PRODUCTS: SubiektProduct[] = [
  { tw_Id: 1, tw_Symbol: "517019", tw_Nazwa: "Rękawice nitrylowe M" },
  { tw_Id: 2, tw_Symbol: "517019-L", tw_Nazwa: "Rękawice nitrylowe L" },
  { tw_Id: 3, tw_Symbol: "WD-K012", tw_Nazwa: "Wiertło diamentowe kulka 012" },
  { tw_Id: 4, tw_Symbol: "WD-K014", tw_Nazwa: "Wiertło diamentowe kulka 014" },
  { tw_Id: 5, tw_Symbol: "OLD-1", tw_Nazwa: "Wiertło diamentowe kulka stare", tw_Zablokowany: 1 },
  { tw_Id: 6, tw_Symbol: "DUP-100", tw_Nazwa: "Gips A" },
  { tw_Id: 7, tw_Symbol: "DUP-100", tw_Nazwa: "Gips B" },
  { tw_Id: 8, tw_Symbol: "F3B", tw_Nazwa: "Drukarka 3D Form 3B" },
  { tw_Id: 9, tw_Symbol: "F4B", tw_Nazwa: "Drukarka 3D Form 4B" },
];

const CLIENTS: SubiektKontrahent[] = [
  { kh_Id: 10, kh_EMail: "zamowienia@przyklad-dental.pl", adr_Nazwa: "Przykład Dental", adr_NIP: "000-000-00-00" },
  { kh_Id: 11, kh_EMail: "biuro@przyklad-dental.pl", adr_Nazwa: "Przykład Dental oddział" },
  { kh_Id: 12, kh_EMail: "anna@gmail.com", adr_Nazwa: "Gabinet Wymyślony" },
  { kh_Id: 13, kh_EMail: "", adr_Nazwa: "Pracownia z kreskami", adr_NIP: "111-222-33-44" },
];

const contains = (hay: unknown, needle: string) => String(hay ?? "").toLowerCase().includes(needle.toLowerCase());

/** Jak API: symbol = dokładny, search = każde słowo jako podciąg nazwy lub symbolu. */
const deps: ZkMatchDeps = {
  async searchProducts({ symbol, search, pageSize }) {
    const rows = symbol
      ? PRODUCTS.filter((p) => p.tw_Symbol === symbol)
      : PRODUCTS.filter((p) => search!.split(" ").every((w) => contains(`${p.tw_Nazwa} ${p.tw_Symbol}`, w)));
    return rows.slice(0, pageSize);
  },
  async searchClients({ search, pageSize }) {
    return CLIENTS.filter((k) => contains(k.kh_EMail, search) || contains(k.adr_NIP, search)).slice(0, pageSize);
  },
};

const line = (text: string) => parseMailLine(text)!;

describe("matchZkLine", () => {
  it("jednoznaczny symbol z maila = pewne", async () => {
    const m = await matchZkLine(line("517019 rękawice – 10 op."), deps);
    expect(m).toMatchObject({ level: "pewne", quantity: 10, chosen: { towarId: 1 } });
  });

  it("po nazwie = kandydaci bez wyboru, zablokowany towar pominięty", async () => {
    const m = await matchZkLine(line("wiertła diamentowe kulka 012 x 5"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.chosen).toBeNull();
    expect(m.candidates.map((c) => c.towarId)).toEqual([3, 4]);
  });

  it("ten sam symbol na dwóch kartach = do sprawdzenia, nie zgadujemy", async () => {
    const m = await matchZkLine(line("DUP-100 2 szt"), deps);
    expect(m.level).toBe("do_sprawdzenia");
    expect(m.chosen).toBeNull();
    expect(m.candidates.map((c) => c.towarId).sort()).toEqual([6, 7]);
  });

  it("dopisek przed nazwą nie blokuje wyszukiwania", async () => {
    const m = await matchZkLine(line("Pracownia: wiertła diamentowe kulka 012 x 3"), deps);
    expect(m.candidates.map((c) => c.towarId)).toEqual([3, 4]);
  });

  it("krótki kod z maila ustawia właściwą drukarkę na górze", async () => {
    const m = await matchZkLine(line("1 szt. - Drukarka 3D Form 4B"), deps);
    expect(m.candidates[0]?.towarId).toBe(9);
  });

  it("brak w Subiekcie = brak", async () => {
    const m = await matchZkLine(line("3 szt. tego samego kompozytu co ostatnio"), deps);
    expect(m).toMatchObject({ level: "brak", chosen: null, candidates: [] });
  });
});

describe("matchZkClient", () => {
  it("adres z karty = pewne", async () => {
    const c = await matchZkClient({ senderEmail: "zamowienia@przyklad-dental.pl", nip: null }, deps);
    expect(c).toMatchObject({ level: "pewne", chosen: { khId: 10 } });
  });

  it("nieznany adres w firmowej domenie = kandydaci z domeny", async () => {
    const c = await matchZkClient({ senderEmail: "nowa@przyklad-dental.pl", nip: null }, deps);
    expect(c.level).toBe("do_sprawdzenia");
    expect(c.candidates.map((k) => k.khId)).toEqual([10, 11]);
  });

  it("nieznany adres na darmowej skrzynce = brak, nie podpowiadamy obcych gmaili", async () => {
    const c = await matchZkClient({ senderEmail: "ktos@gmail.com", nip: null }, deps);
    expect(c.level).toBe("brak");
  });

  it("NIP zapisany na karcie z kreskami też jest pewny", async () => {
    const c = await matchZkClient({ senderEmail: null, nip: "1112223344" }, deps);
    expect(c).toMatchObject({ level: "pewne", chosen: { khId: 13 } });
  });

  it("NIP z maila, gdy adresu nie ma na karcie", async () => {
    const c = await matchZkClient({ senderEmail: "ktos@gmail.com", nip: "0000000000" }, deps);
    expect(c).toMatchObject({ level: "pewne", chosen: { khId: 10 } });
  });
});

describe("nameQueries", () => {
  it("od najwęższego, bez powtórzeń", () => {
    expect(nameQueries(["a", "b", "c", "d"])).toEqual([["a", "b", "c"], ["b", "c", "d"], ["a", "b"], ["b", "c"]]);
    expect(nameQueries(["a"])).toEqual([["a"]]);
  });
});

describe("nipSearchForms", () => {
  it("trzy zapisy NIP-u, zły NIP = brak", () => {
    expect(nipSearchForms("1112223344")).toEqual(["1112223344", "111-222-33-44", "111-22-23-344"]);
    expect(nipSearchForms("123")).toEqual([]);
  });
});

describe("matchZkMail", () => {
  it("nie wysyła do Subiekta więcej niż 4 linie naraz, kolejność wyników jak w mailu", async () => {
    let inFlight = 0;
    let peak = 0;
    const slow: ZkMatchDeps = {
      ...deps,
      async searchProducts(params) {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return deps.searchProducts(params);
      },
    };
    const lines = Array.from({ length: 10 }, (_, i) => line(i % 2 ? "517019 – 1" : "DUP-100 2 szt"));
    const res = await matchZkMail({ senderEmail: null, onlyOwnSender: false, nip: null, lines }, slow);
    expect(peak).toBeLessThanOrEqual(4);
    expect(res.lines.map((l) => l.level)).toEqual(lines.map((_, i) => (i % 2 ? "pewne" : "do_sprawdzenia")));
  });
});

describe("matchZkMail z nauką trybu cienia", () => {
  const mail = (text: string) => ({ senderEmail: "zamowienia@przyklad-dental.pl", onlyOwnSender: false, nip: null, lines: [line(text)] });

  it("nauczony towar (2 potwierdzenia) przy pewnym kliencie rozstrzyga niejednoznaczny symbol", async () => {
    const keys: Array<[number, string]> = [];
    const learnedDeps: ZkMatchDeps = {
      ...deps,
      async learnedAlias(kh, key) {
        keys.push([kh, key]);
        return { confirmations: 2, contradictions: 0, option: { towarId: 7, symbol: "DUP-100", nazwa: "Gips B" } };
      },
    };
    const res = await matchZkMail(mail("DUP-100 2 szt"), learnedDeps);
    expect(res.client.chosen?.khId).toBe(10);
    expect(keys).toEqual([[10, "k:dup-100"]]);
    expect(res.lines[0]).toMatchObject({ level: "pewne", chosen: { towarId: 7 } });
  });

  it("bez nauki ta sama linia zostaje do sprawdzenia", async () => {
    const res = await matchZkMail(mail("DUP-100 2 szt"), deps);
    expect(res.lines[0]?.level).toBe("do_sprawdzenia");
  });

  it("adres nauczony na inną kartę (2 potwierdzenia) zdejmuje pewność z karty po adresie", async () => {
    const res = await matchZkMail(mail("517019 – 1"), {
      ...deps,
      async learnedClients() {
        return [{ confirmations: 2, contradictions: 0, option: { khId: 11, nazwa: "Przykład Dental oddział", nip: "", miejscowosc: "", email: "" } }];
      },
    });
    expect(res.client.level).toBe("do_sprawdzenia");
    expect(res.client.candidates.map((c) => c.khId)).toEqual([11, 10]);
  });
});

describe("cardHasEmail", () => {
  it("adres w polu z kilkoma adresami (średnik, przecinek, spacja)", () => {
    expect(cardHasEmail({ kh_EMail: "biuro@alfa.pl; lab@alfa.pl" }, "Lab@Alfa.pl")).toBe(true);
    expect(cardHasEmail({ kh_EMail: "biuro@alfa.pl,lab@alfa.pl" }, "lab@alfa.pl")).toBe(true);
    expect(cardHasEmail({ kh_EMail: "biuro@alfa.pl" }, "lab@alfa.pl")).toBe(false);
    expect(cardHasEmail({ kh_EMail: "xlab@alfa.pl" }, "lab@alfa.pl")).toBe(false);
    expect(cardHasEmail({ kh_EMail: null }, "lab@alfa.pl")).toBe(false);
  });
});

describe("matchZkClient — kilka kart, nazwa z domeny, nazwa z treści (test wsteczny 20.11)", () => {
  const cards: SubiektKontrahent[] = [
    { kh_Id: 40, kh_EMail: "faktury@klinika-wymyslona.example", adr_Nazwa: "Klinika Wymyślona (nie pisz tu)", adr_NIP: "5250001111" },
    { kh_Id: 41, kh_EMail: "faktury@klinika-wymyslona.example", adr_Nazwa: "KLINIKA WYMYŚLONA", adr_NIP: "5250001111" },
    { kh_Id: 50, kh_EMail: "biuro@zebodent.example", adr_Nazwa: "ZĘBODENT" },
    { kh_Id: 60, kh_EMail: "info@fjord.example", adr_Nazwa: "Fjordent AB" },
    { kh_Id: 61, kh_EMail: "michael@fjord.example", adr_Nazwa: "Fjordent Grecja" },
  ];
  const lastDoc: Record<number, string | null> = { 40: null, 41: "2026-11-09", 50: "2026-10-02", 60: null, 61: "2026-11-02" };
  const d: ZkMatchDeps = {
    ...deps,
    async searchClients({ search, pageSize }) {
      return cards.filter((k) => contains(k.kh_EMail, search) || contains(k.adr_NIP, search) || contains(k.adr_Nazwa, search)).slice(0, pageSize);
    },
    async clientLastDocDate(khId) {
      return lastDoc[khId] ?? null;
    },
  };

  it("ten sam NIP na dwóch kartach: dokumenty ma tylko jedna, druga „nie pisz tu” → pewne ta z dokumentami", async () => {
    const c = await matchZkClient({ senderEmail: null, nip: "5250001111" }, d);
    expect(c).toMatchObject({ level: "pewne", chosen: { khId: 41 } });
    expect(c.reason).toMatch(/dokumenty z ostatniego roku ma tylko ta/);
  });

  it("bez daty dokumentów (brak zależności) kilka kart zostaje do wyboru, karta „nie pisz tu” na końcu", async () => {
    const c = await matchZkClient({ senderEmail: null, nip: "5250001111" }, { ...d, clientLastDocDate: undefined });
    expect(c.level).toBe("do_sprawdzenia");
    expect(c.candidates.map((k) => k.khId)).toEqual([41, 40]);
  });

  it("domena firmy bez karty (zebodentlab.example) → podpowiedź po nazwie z domeny, nigdy pewne", async () => {
    const c = await matchZkClient({ senderEmail: "piotr@zebodentlab.example", nip: null }, d);
    expect(c.level).toBe("do_sprawdzenia");
    expect(c.candidates[0]?.khId).toBe(50);
    expect(c.reason).toMatch(/podobnej nazwie/);
  });

  it("kraj po angielsku w treści („send to GREECE”) szuka polskiej nazwy na karcie („… Grecja”)", async () => {
    const c = await matchZkClient({ senderEmail: null, nip: null, nameHints: ["GREECE"] }, d);
    expect(c.candidates.map((k) => k.khId)).toEqual([61]);
  });

  it("bez adresu (zdjęcie z komunikatora): nazwa z treści, karta z dokumentami pierwsza", async () => {
    const c = await matchZkClient({ senderEmail: null, nip: null, onlyOwnSender: true, nameHints: ["Fjordent"] }, d);
    expect(c.level).toBe("do_sprawdzenia");
    expect(c.candidates.map((k) => k.khId)).toEqual([61, 60]);
  });
});

describe("parseCustomerMail — nazwy z treści", () => {
  it("słowa z wielkiej litery i nazwa przed formą prawną, bez grzeczności i podpisu", () => {
    expect(parseCustomerMail("Hello there .. this order to Fjordent please .. Have a good weekend\nPozdrawiam\nAnna").nameHints).toEqual(["Fjordent"]);
    // Nagłówek doklejany przez OnTime nad treścią („Od: … Temat: …”) nie kończy zbierania.
    expect(parseCustomerMail("Od: Biuro <biuro@mikran.com>\nTemat: Zdjęcie\n\nHello! Order to Fjordent\nPozdrawiam").nameHints).toEqual(["Fjordent"]);
    expect(parseCustomerMail("Pozdrawiam\nAnna Testowa").nameHints).toEqual([]);
    expect(parseCustomerMail("Laboratorium Wymyślone Sp. z o.o.\nWorki strunowe 12x18cm kod 747 x 4").nameHints).toContain("Laboratorium Wymyślone");
  });
});
