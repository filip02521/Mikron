import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ZdEstimateIndividualServicesSection } from "@/components/zakupy/ZdEstimateIndividualServicesSection";
import type { ZdEstimateIndividualServiceLine } from "@/lib/orders/zd-estimate-individual";

const line = (key: string, reason: ZdEstimateIndividualServiceLine["reason"]): ZdEstimateIndividualServiceLine => ({
  key,
  label: `Towar ${key}`,
  qty: 1,
  reason,
  requests: [{ orderId: key, salesPersonName: "Test" } as ZdEstimateIndividualServiceLine["requests"][number]],
});
const html = (...lines: ZdEstimateIndividualServiceLine[]) =>
  renderToStaticMarkup(<ZdEstimateIndividualServicesSection serviceLines={lines} catalogOrderableCount={1} />);

describe("ZdEstimateIndividualServicesSection", () => {
  it("towar bez kartoteki otwiera sekcję i przypomina o założeniu karty", () => {
    const out = html(line("a", "no_subiekt"), line("b", "teeth"));
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("Usługi i towary bez kartoteki (2)");
    expect(out).toContain("Bez kartoteki: 1.");
  });

  it("same usługi zostają zwinięte, bez przypomnienia", () => {
    const out = html(line("b", "teeth"));
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("Bez kartoteki");
  });
});
