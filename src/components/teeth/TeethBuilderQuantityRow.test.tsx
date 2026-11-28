/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TeethBuilderQuantityRow } from "@/components/teeth/TeethOrderBuilderParts";

afterEach(cleanup);

function renderRow(count: number, onCountChange = vi.fn()) {
  render(
    <TeethBuilderQuantityRow
      count={count}
      draftComplete
      editingId={null}
      onCountChange={onCountChange}
      onAddOrUpdate={vi.fn()}
    />,
  );
  return onCountChange;
}

describe("TeethBuilderQuantityRow — ilość klapek pozycji", () => {
  it("przyjmuje prośbę na 309 klapek (wcześniej ucinało do 99)", () => {
    const onCountChange = renderRow(1);
    fireEvent.change(screen.getByLabelText("Liczba klapek tej pozycji"), { target: { value: "309" } });
    expect(onCountChange).toHaveBeenLastCalledWith(309);
  });

  it("plus działa powyżej 99", () => {
    const onCountChange = renderRow(99);
    fireEvent.click(screen.getByRole("button", { name: "Zwiększ ilość" }));
    expect(onCountChange).toHaveBeenLastCalledWith(100);
  });
});
