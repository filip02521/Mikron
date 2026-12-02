/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LoginAccountPicker } from "./LoginAccountPicker";

afterEach(() => cleanup());

const renderSearch = (query: string) =>
  render(
    <LoginAccountPicker
      accounts={[]}
      value={null}
      onChange={() => {}}
      searchRequired
      query={query}
      onQueryChange={() => {}}
      minQueryLength={3}
    />
  );

describe("wybór konta z wyszukiwaniem", () => {
  it("przy pustym polu nie pokazuje listy ani akapitu instrukcji", () => {
    renderSearch("");
    expect(screen.getByLabelText("Szukaj konta").getAttribute("placeholder")).toBe(
      "Szukaj po imieniu lub nazwisku"
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByText(/Wpisz co najmniej/)).toBeNull();
  });

  it("od pierwszej litery mówi, ile znaków brakuje", () => {
    renderSearch("ka");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getByText("Wpisz jeszcze 1 znak.")).toBeTruthy();
  });
});
