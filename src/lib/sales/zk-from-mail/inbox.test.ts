import { describe, expect, it } from "vitest";
import {
  inboxSenderKind,
  looksLikeOrderMail,
  mailTextForAnalysis,
  parseFromHeader,
  zkMailInboxQuery,
} from "./inbox";
import { parseCustomerMail } from "./parse";

describe("zkMailInboxQuery", () => {
  it("skrzynka odbiorcza z 14 dni, wpisane szukanie doklejone i przycięte", () => {
    expect(zkMailInboxQuery()).toBe("in:inbox newer_than:14d");
    expect(zkMailInboxQuery("  alfa   dental ")).toBe("in:inbox newer_than:14d alfa dental");
    expect(zkMailInboxQuery("x".repeat(200)).length).toBe("in:inbox newer_than:14d ".length + 80);
  });
});

describe("parseFromHeader", () => {
  it("nazwa nadawcy bez resztek nawiasów ostrych", () => {
    expect(parseFromHeader("Jan <<script>Wymyślony <jan@przyklad.test>").name).not.toMatch(/[<>]/);
  });

  it("nazwa i adres; sam adres bez nazwy; cudzysłowy zdjęte", () => {
    expect(parseFromHeader('"Jan Nowak" <Jan.Nowak@Alfa-Dental.pl>')).toEqual({ name: "Jan Nowak", email: "jan.nowak@alfa-dental.pl" });
    expect(parseFromHeader("lab@beta-lab.pl")).toEqual({ name: "", email: "lab@beta-lab.pl" });
    expect(parseFromHeader("Pracownia Gamma <pracownia@gmail.com>")).toEqual({ name: "Pracownia Gamma", email: "pracownia@gmail.com" });
  });
});

describe("looksLikeOrderMail", () => {
  it("rozpoznaje formy z prawdziwych zamówień", () => {
    expect(looksLikeOrderMail({ subject: "Zamówienie 16.11", snippet: "" })).toBe(true);
    expect(looksLikeOrderMail({ subject: "ZAM/2026/11/01234", snippet: "Prośba o realizację zamówienia" })).toBe(true);
    expect(looksLikeOrderMail({ subject: "Re: pytanie", snippet: "poprosimy: Worki strunowe 12x18cm kod 747 x 4 opakowania" })).toBe(true);
    expect(looksLikeOrderMail({ subject: "Warszawa", snippet: "Worki strunowe 10x10 cm 200 szt (2 op)" })).toBe(true);
    // Literówka z korpusu (przekazane zamówienie z PDF-ami): „zaówienie”.
    expect(looksLikeOrderMail({ subject: "Fwd: zaówienie", snippet: "Pozdrawiam" })).toBe(true);
  });

  it("zwykła korespondencja i newsletter — nie", () => {
    expect(looksLikeOrderMail({ subject: "Szkolenie w grudniu", snippet: "Zapraszamy na szkolenie" })).toBe(false);
    expect(looksLikeOrderMail({ subject: "Zamówienie gotowe do odbioru", snippet: "", bulk: true })).toBe(false);
  });
});

describe("inboxSenderKind", () => {
  it("adres firmy = przekazany przez kolegę", () => {
    expect(inboxSenderKind("kolega@mikran.com")).toBe("own");
    expect(inboxSenderKind("lab@beta-lab.pl")).toBe("external");
  });
});

describe("mailTextForAnalysis", () => {
  it("nadawca z nagłówka Gmaila trafia do analizy, także gdy treść go nie podaje", () => {
    const text = mailTextForAnalysis({
      from: "Pracownia Gamma <pracownia@gamma-lab.pl>",
      subject: "Zamówienie",
      body: "Dzień dobry,\nproszę o wysłanie:\nWorki strunowe 7x10cm kod 1447 x 4 opakowania\nPozdrawiam",
    });
    const parsed = parseCustomerMail(text);
    expect(parsed.senderEmail).toBe("pracownia@gamma-lab.pl");
    expect(parsed.lines.map((l) => l.quantity)).toEqual([4]);
  });

  it("przekazany przez kolegę: klient to najgłębszy nadawca spoza firmy", () => {
    const text = mailTextForAnalysis({
      from: "Kolega <kolega@mikran.com>",
      subject: "Fwd: zamówienie",
      body: [
        "---------- Forwarded message ---------",
        "Od: Pracownia Delta <lab@delta-lab.pl>",
        "Temat: zamówienie",
        "",
        "poprosimy:",
        "Oranwash L 140 ml kod 2053 x 2",
      ].join("\n"),
    });
    expect(parseCustomerMail(text).senderEmail).toBe("lab@delta-lab.pl");
  });
});
