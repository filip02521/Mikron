/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const analyze = vi.fn();
const inbox = vi.fn();
const openMail = vi.fn();
const readImage = vi.fn();
vi.mock("@/app/actions/zk-from-mail", () => ({
  actionZkMailAnalyze: (...a: unknown[]) => analyze(...a),
  actionZkMailReadImage: (...a: unknown[]) => readImage(...a),
  actionZkMailInbox: (...a: unknown[]) => inbox(...a),
  actionZkMailOpen: (...a: unknown[]) => openMail(...a),
  actionZkMailCreate: vi.fn(),
  actionZkMailSearchProducts: vi.fn(),
  actionZkMailSearchClients: vi.fn(),
}));

import { ZkFromMailClient } from "@/components/sales/ZkFromMailClient";

afterEach(() => {
  cleanup();
  analyze.mockReset();
  inbox.mockReset();
  openMail.mockReset();
  readImage.mockReset();
});

const product = (towarId: number, symbol: string, nazwa: string) => ({ towarId, symbol, nazwa });

/** Wynik jak z testu na żywym Subiekcie (19.11.2026): towary z katalogu, klient zmyślony. */
const RESULT = {
  ok: true as const,
  senderEmail: "lab@pracownia-wymyslona.example",
  skippedLines: 0,
  client: { level: "brak" as const, chosen: null, candidates: [], reason: "nie znaleziono klienta" },
  lines: [
    { text: "Worki strunowe 12x18cm kod 747 x 4", quantity: 4, level: "pewne" as const, chosen: product(1, "WORKI 12X18", "Worki strunowe 12x18cm"), candidates: [], reason: "kod 747 (kod Mikran) zgodny z nazwą" },
    {
      text: "Worki do odkurzacza Renfert · 16012 · Op 3L po 5szt",
      quantity: 1,
      level: "do_sprawdzenia" as const,
      chosen: null,
      candidates: [product(2, "29245003", "Renfert-Worek do Vortex Compact 3L op/5szt"), product(3, "MSDHLGY-105D", "EcoPrint żywica Craftsman DLP szara 1000g")],
      reason: "kod 16012 wskazuje „EcoPrint żywica Craftsman DLP szara 1000g” - inna nazwa niż w mailu",
    },
    {
      text: "Frezy z węglika spiekanego kod 720 → 7",
      quantity: 1,
      level: "do_sprawdzenia" as const,
      chosen: null,
      candidates: [product(4, "F2", "Frez z czarnym paskiem nr 7"), product(5, "F53", "Frez z zielonym paskiem nr 12")],
      reason: "kod 720 → F53, w mailu wariant 7 - sprawdź",
    },
  ],
};

async function analyzePasted(text: string) {
  analyze.mockResolvedValue(RESULT);
  render(<ZkFromMailClient hostError={null} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Rozpoznaj klienta i towary" }));
  });
}

describe("ZkFromMailClient — wynik rozpoznania", () => {
  it("przy pozycji do sprawdzenia widać, dlaczego nie jest pewna; przy pewnej nie", async () => {
    await analyzePasted("Worki strunowe 12x18cm kod 747 x 4");
    expect(screen.getByText("Kod 16012 wskazuje „EcoPrint żywica Craftsman DLP szara 1000g” - inna nazwa niż w mailu.")).toBeTruthy();
    expect(screen.getByText("Kod 720 → F53, w mailu wariant 7 - sprawdź.")).toBeTruthy();
    expect(screen.queryByText(/kod 747 \(kod Mikran\)/i)).toBeNull();
    // Wariant z maila to osobna pozycja: tekst linii kończy się wybranym wariantem.
    expect(screen.getByText("„Frezy z węglika spiekanego kod 720 → 7”")).toBeTruthy();
  });

  it("po wyborze towaru powód znika", async () => {
    await analyzePasted("x");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /29245003/ }));
    });
    expect(screen.queryByText(/Kod 16012 wskazuje/)).toBeNull();
  });

  it("wklejony tekst idzie do analizy bez HTML", async () => {
    await analyzePasted("Worki strunowe 12x18cm kod 747 x 4");
    expect(analyze).toHaveBeenCalledWith("Worki strunowe 12x18cm kod 747 x 4", null, []);
  });

  it("mail z Gmaila: HTML (tabela) idzie do analizy, po zmianie treści już nie", async () => {
    inbox.mockResolvedValue({
      ok: true,
      state: "connected",
      email: "jan@example.com",
      items: [
        { id: "m1", fromName: "Pracownia", fromEmail: "lab@pracownia-wymyslona.example", senderKind: "external", subject: "Zamówienie", receivedAt: "2026-11-16T10:00:00Z", snippet: "", hasAttachment: false, orderLike: true, clientName: "Pracownia Wymyślona" },
      ],
    });
    openMail.mockResolvedValue({ ok: true, text: "Od: lab\nZamówienie", html: "<table><tr><td>x</td></tr></table>", subject: "Zamówienie", from: "lab", receivedAt: "2026-11-16T10:00:00Z", attachments: [] });
    analyze.mockResolvedValue(RESULT);
    await act(async () => {
      render(<ZkFromMailClient hostError={null} gmail={{ connected: true }} />);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Pracownia Wymyślona/ }));
    });
    expect(analyze).toHaveBeenLastCalledWith("Od: lab\nZamówienie", "<table><tr><td>x</td></tr></table>", []);
    fireEvent.change(screen.getByRole("textbox", { name: /Treść maila z Gmaila/ }), { target: { value: "Od: lab\nZamówienie poprawione" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rozpoznaj jeszcze raz" }));
    });
    expect(analyze).toHaveBeenLastCalledWith("Od: lab\nZamówienie poprawione", null, []);
  });
});

const INBOX_ITEM = { id: "m1", fromName: "Klinika", fromEmail: "zakupy@klinika-wymyslona.example", senderKind: "external", subject: "Zamówienie PO100001", receivedAt: "2026-11-16T10:00:00Z", snippet: "", hasAttachment: true, orderLike: true, clientName: "Klinika Wymyślona" };

async function pickMailWith(attachments: unknown[]) {
  inbox.mockResolvedValue({ ok: true, state: "connected", email: "jan@example.com", items: [INBOX_ITEM] });
  openMail.mockResolvedValue({ ok: true, text: "Od: zakupy\nW załączniku zamówienie", html: null, subject: "Zamówienie PO100001", from: "zakupy", receivedAt: "2026-11-16T10:00:00Z", attachments });
  analyze.mockResolvedValue({ ...RESULT, lines: [{ ...RESULT.lines[0], source: "PDF: PO100001.pdf" }] });
  await act(async () => {
    render(<ZkFromMailClient hostError={null} gmail={{ connected: true }} />);
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Klinika Wymyślona/ }));
  });
}

describe("ZkFromMailClient — załączniki", () => {
  it("PDF z tekstem idzie do analizy razem z treścią; status mówi, ile pozycji z niego jest na liście", async () => {
    await pickMailWith([
      { filename: "PO100001.pdf", kind: "pdf", sizeKb: 48, pdfText: "Nazwa\tIlość\nWorki\t4" },
      { filename: "cennik.xlsx", kind: "other", sizeKb: 20 },
    ]);
    expect(analyze).toHaveBeenLastCalledWith("Od: zakupy\nW załączniku zamówienie", null, [{ label: "PDF: PO100001.pdf", text: "Nazwa\tIlość\nWorki\t4" }]);
    expect(screen.getByText("PDF odczytany: 1 pozycja w liście")).toBeTruthy();
    expect(screen.getByText("Nie czytamy tego pliku, przepisz pozycje ręcznie")).toBeTruthy();
    expect(screen.getByText("Z pliku PO100001.pdf")).toBeTruthy();
  });

  it("zdjęcie z maila: „Odczytaj zdjęcie” dodaje pozycje do sprawdzenia, podpisane plikiem; wcześniejsze zostają", async () => {
    await pickMailWith([{ filename: "kartka.jpg", kind: "image", sizeKb: 900 }]);
    expect(screen.getByText(/Zdjęcia i skany czyta AI/)).toBeTruthy();
    readImage.mockResolvedValue({
      ok: true,
      preview: null,
      lines: [{ text: "Oranwash L 140ml x 2", quantity: 2, level: "do_sprawdzenia", chosen: null, candidates: [product(9, "C100660", "Oranwash L 140 ml")], reason: "znalezione po nazwie - sprawdź", source: "Zdjęcie: kartka.jpg", fromImage: true }],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odczytaj zdjęcie" }));
    });
    expect(readImage).toHaveBeenCalledWith({ kind: "gmail", messageId: "m1", filename: "kartka.jpg" });
    expect(screen.getByText("Dodano 1 pozycję do sprawdzenia")).toBeTruthy();
    expect(screen.getByText("Ze zdjęcia kartka.jpg")).toBeTruthy();
    expect(screen.getByText("„Worki strunowe 12x18cm kod 747 x 4”")).toBeTruthy();
    // Ponowne rozpoznanie treści nie kasuje pozycji ze zdjęcia.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rozpoznaj jeszcze raz" }));
    });
    expect(screen.getByText("„Oranwash L 140ml x 2”")).toBeTruthy();
  });

  it("błąd odczytu zdjęcia mówi, co się stało, i zostawia przycisk do ponowienia", async () => {
    await pickMailWith([{ filename: "kartka.jpg", kind: "image", sizeKb: 900 }]);
    readImage.mockResolvedValue({ ok: false, message: "Serwer Google AI jest przeciążony. Spróbuj za minutę." });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Odczytaj zdjęcie" }));
    });
    expect(screen.getByText("Serwer Google AI jest przeciążony. Spróbuj za minutę.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Odczytaj zdjęcie" })).toBeTruthy();
  });

  it("„Wgraj zdjęcie zamówienia” jest widoczne także bez wybranego maila", async () => {
    inbox.mockResolvedValue({ ok: true, state: "connected", email: "jan@example.com", items: [] });
    await act(async () => {
      render(<ZkFromMailClient hostError={null} gmail={{ connected: true }} />);
    });
    expect(screen.getByRole("button", { name: "Wgraj zdjęcie zamówienia" })).toBeTruthy();
  });
});
