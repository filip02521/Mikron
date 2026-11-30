/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ZdFulfillmentDateMeta } from "./ZdFulfillmentDateMeta";

const fulfillment = {
  deadline: "2099-07-15",
  dokNr: "ZD/1",
  syncedAt: null,
  source: "zd" as const,
  slots: [
    { deadline: "2099-07-15", dokNr: "ZD/1", count: 1 },
    { deadline: "2099-07-22", dokNr: "ZD/2", count: 1 },
  ],
};
const lines = [
  { product: "Produkt A", zdFulfillment: { deadline: "2099-07-15", dokNr: "ZD/1", syncedAt: null, source: "zd" as const } },
  { product: "Produkt B", zdFulfillment: { deadline: "2099-07-22", dokNr: "ZD/2", syncedAt: null, source: "zd" as const } },
];

describe("ZdFulfillmentDateMeta — zwinięta karta", () => {
  afterEach(() => cleanup());

  it("pokazuje najpóźniejszy termin (całość), znacznik z ZD i bez numeru ZD", () => {
    render(<ZdFulfillmentDateMeta fulfillment={fulfillment} collapsed lines={lines} />);
    expect(screen.getByText(/22\.07\.2099/)).toBeTruthy();
    expect(screen.queryByText(/15\.07\.2099/)).toBeNull();
    expect(screen.getByText("z ZD · całość")).toBeTruthy();
    expect(screen.queryByText("ZD/1")).toBeNull();
  });

  it("pozycje bez terminu jako krótka plakietka zamiast zdania", () => {
    render(
      <ZdFulfillmentDateMeta
        fulfillment={{ ...fulfillment, slots: [fulfillment.slots[0]!] }}
        collapsed
        inline
        lines={[lines[0]!, { product: "Produkt C", zdFulfillment: null, zdEtaNoMatch: true }]}
      />
    );
    expect(screen.getByText("1 z 2 bez terminu")).toBeTruthy();
  });

  it("rozwinięta karta (bez collapsed) dalej pokazuje oba terminy z numerami ZD", () => {
    render(<ZdFulfillmentDateMeta fulfillment={fulfillment} inline lines={lines} />);
    expect(screen.getByText("ZD/1")).toBeTruthy();
    expect(screen.getByText("ZD/2")).toBeTruthy();
  });
});

describe("ZdFulfillmentDateMeta — ZD braki", () => {
  afterEach(() => cleanup());

  const braki = {
    deadline: "2026-10-30",
    dokNr: "ZD 18/M/10/2026",
    syncedAt: null,
    source: "zd" as const,
    pendingConfirmation: true,
    backorderOf: "ZD 34/M/08/2026",
  };

  it("zwinięta i rozwinięta karta: „W brakach u dostawcy · Termin niepewny” zamiast daty, bez alarmu spóźnienia", () => {
    for (const collapsed of [true, false]) {
      const { container } = render(<ZdFulfillmentDateMeta fulfillment={braki} collapsed={collapsed} />);
      expect(screen.getByText("W brakach u dostawcy")).toBeTruthy();
      expect(screen.getByText("Termin niepewny")).toBeTruthy();
      expect(screen.queryByText(/30\.10/)).toBeNull();
      expect(container.innerHTML).toMatch(/nie przysłał tego towaru z ZD 34\/M\/08\/2026/);
      cleanup();
    }
  });
});
