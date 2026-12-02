/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ZkListMetaStrip } from "./ZkListMetaStrip";

afterEach(() => cleanup());

describe("ZkListMetaStrip", () => {
  it("jedno podsumowanie tymi samymi słowami co grupy listy, bez statystyk pozycji i bez legendy kolorów", () => {
    render(<ZkListMetaStrip watchCount={14} filteredWatchCount={14} searchActive={false} todoCount={5} onOpenStatusGuide={() => {}} />);
    expect(screen.getByText("do zrobienia").previousSibling?.textContent).toBe("5");
    expect(screen.getByText("czeka na towar").previousSibling?.textContent).toBe("9");
    expect(screen.queryByText(/pozycj/)).toBeNull();
    expect(screen.queryByText(/Kolory wierszy/)).toBeNull();
    expect(screen.getByRole("button", { name: "Co znaczą statusy?" })).toBeTruthy();
  });

  it("przy wyszukiwaniu mówi, ile ZK pokazano z ilu", () => {
    render(<ZkListMetaStrip watchCount={14} filteredWatchCount={2} searchActive todoCount={5} />);
    expect(screen.getByText(/Pokazano/).textContent).toBe("Pokazano 2 z 14 ZK");
  });
});
