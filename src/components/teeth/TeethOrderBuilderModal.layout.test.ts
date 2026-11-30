import { describe, expect, it } from "vitest";
import { TEETH_MODAL_SHELL_LAYOUT } from "@/components/teeth/TeethOrderBuilderModal";

describe("TeethOrderBuilderModal layout", () => {
  it("treść się przewija, więc stopka z „Zapisz listę” nie znika przy dużej czcionce", () => {
    // Panel ModalShell ma max-h i overflow-hidden: bez przewijania treści stopka wypada poza ekran (xlarge, 1280×800).
    expect(TEETH_MODAL_SHELL_LAYOUT.bodyScroll).toBe(true);
    expect(TEETH_MODAL_SHELL_LAYOUT.bodyClassName).not.toContain("overflow-visible");
  });
});
