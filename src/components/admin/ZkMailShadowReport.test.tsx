/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ZkMailShadowReport } from "@/components/admin/ZkMailShadowReport";
import { buildShadowReport, type ShadowReportPosition, type ShadowReportRow } from "@/lib/sales/zk-from-mail/shadow-report";

afterEach(() => cleanup());

const TODAY = "2026-11-20";
const pos = (outcome: ShadowReportPosition["outcome"], extra: Partial<ShadowReportPosition> = {}): ShadowReportPosition => ({ outcome, qtyOk: true, clicks: outcome === "pewne_ok" ? 0 : 1, ...extra });
const row = (over: Partial<ShadowReportRow>): ShadowReportRow => ({
  userId: "u1",
  userName: "Jan Nowak",
  orderDate: "2026-11-18",
  status: "sparowany",
  subject: "Zamówienie",
  zkNumber: "ZK 1/M/11/2026",
  result: { client: "pewny_ok", positions: [pos("pewne_ok")] },
  ...over,
});
const learned = { senders: 3, sendersSure: 1, aliases: 12, aliasesSure: 4 };
const pilot = { gmail: "jan@przyklad.test", userId: "u1", userName: "Jan Nowak" };

describe("ZkMailShadowReport", () => {
  it("bez skrzynek w pilotażu: zdanie, że cień jest wyłączony, i co zrobić", () => {
    render(<ZkMailShadowReport report={buildShadowReport([], TODAY)} pilots={[]} lastRun={null} learned={learned} today={TODAY} />);
    expect(screen.getByText("Tryb cienia jest wyłączony")).toBeTruthy();
    expect(screen.getByText(/ZK_MAIL_SHADOW_GMAILS/)).toBeTruthy();
    expect(screen.getByText(/Pierwsze wyniki pojawią się/)).toBeTruthy();
  });

  it("„Pewne” błędne: czerwone zdanie stanu z przejściem do listy, pozycja i wybór OnTime na liście", () => {
    const rows = [row({ subject: "Fwd: zamówienie lab", result: { client: "pewny_ok", positions: [pos("pewne_zle", { text: "DUP-100 2 szt", got: "DUP-100 Gips A" })] } })];
    render(<ZkMailShadowReport report={buildShadowReport(rows, TODAY)} pilots={[pilot]} lastRun={null} learned={learned} today={TODAY} />);
    expect(screen.getByText("1 „Pewne” błędne w ostatnich 4 tygodniach")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pokaż „Pewne” błędne" }).getAttribute("href")).toBe("#pewne-bledne");
    expect(screen.getByText("Fwd: zamówienie lab")).toBeTruthy();
    expect(screen.getByText("„DUP-100 2 szt”")).toBeTruthy();
    expect(screen.getByText("DUP-100 Gips A")).toBeTruthy();
    expect(screen.getAllByText("„Pewne” błędne").length).toBeGreaterThan(0);
  });

  it("zbiera dane: liczba zamówień, ostatni przebieg, stan „Za mało danych” z liczbą do progu", () => {
    const rows = Array.from({ length: 3 }, (_, i) => row({ orderDate: `2026-11-1${i}` }));
    render(
      <ZkMailShadowReport
        report={buildShadowReport(rows, TODAY)}
        pilots={[pilot]}
        lastRun={{ at: "2026-11-20T13:02:00Z", analyzed: 12, paired: 5 }}
        learned={learned}
        today={TODAY}
      />
    );
    expect(screen.getByText("Cień zbiera dane: 3 sparowane zamówienia w 4 tygodnie")).toBeTruthy();
    expect(screen.getByText(/Ostatni przebieg dziś 14:02: 12 maili przeczytanych, 5 zamówień sparowanych z ZK/)).toBeTruthy();
    const table = screen.getAllByRole("table")[0]!;
    const jan = within(table).getByText("Jan Nowak").closest("tr")!;
    expect(within(jan).getByText("Mało danych 3/40")).toBeTruthy();
    expect(within(jan).getAllByText("100%").length).toBeGreaterThan(0);
  });

  it("pilot bez połączonego Gmaila: ostrzeżenie z adresem i wiersz bez zamówień", () => {
    render(
      <ZkMailShadowReport report={buildShadowReport([], TODAY)} pilots={[{ gmail: "anna@przyklad.test", userId: null, userName: null }]} lastRun={null} learned={learned} today={TODAY} />
    );
    expect(screen.getByText("Gmail niepołączony")).toBeTruthy();
    expect(screen.getByText(/anna@przyklad.test — handlowiec łączy Gmaila/)).toBeTruthy();
    expect(screen.getByText("Jeszcze bez zamówień")).toBeTruthy();
  });

  it("pominięte maile: powody po ludzku, a brak użytkownika Subiekta ostrzega w zdaniu stanu z nazwiskiem", () => {
    const skipped = [
      { reason: "newsletter", count: 40, users: ["Jan Nowak"] },
      { reason: "brak użytkownika Subiekta dla konta", count: 3, users: ["Anna Lis"] },
    ];
    render(<ZkMailShadowReport report={buildShadowReport([], TODAY)} pilots={[pilot]} lastRun={null} learned={learned} skipped={skipped} today={TODAY} />);
    expect(screen.getByText("Nie da się znaleźć ZK części handlowców")).toBeTruthy();
    expect(screen.getByText(/^Anna Lis: adres konta w OnTime nie pasuje/)).toBeTruthy();
    expect(screen.getByText("Newslettery i wysyłki masowe")).toBeTruthy();
    expect(screen.getByText("40 maili")).toBeTruthy();
    expect(screen.getByText("3 maile")).toBeTruthy();
  });

  it("nauka: liczby z odmianą i pewne osobno", () => {
    render(<ZkMailShadowReport report={buildShadowReport([], TODAY)} pilots={[pilot]} lastRun={null} learned={learned} today={TODAY} />);
    expect(screen.getByText("3 adresy, pewne: 1")).toBeTruthy();
    expect(screen.getByText("12 skojarzeń, pewne: 4")).toBeTruthy();
  });
});
