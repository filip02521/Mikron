import { describe, expect, it } from "vitest";
import {
  inferIvoclarVivodentDclShapeId,
  ivoclarVivodentDclMouldShapeGroups,
  VIVODENT_DCL_ANTERIOR,
  VIVODENT_DCL_LEGACY_UPPER,
  VIVODENT_DCL_LOWER_ANTERIOR,
} from "./ivoclar-vivodent-dcl-mould-shapes";

describe("ivoclar-vivodent-dcl-mould-shapes", () => {
  it("grupuje przody wg ikon karty Ivoclar (▲ trójkątne, ■ kwadratowe, ● owalne) + dolne", () => {
    const groups = ivoclarVivodentDclMouldShapeGroups("anterior");
    expect(groups.map((g) => g.label)).toEqual(["Trójkątne", "Kwadratowe", "Owalne", "Dolne"]);
    expect(groups[0]?.moulds).toEqual(["A22", "A42", "A25", "A26", "A27", "A68"]);
    expect(groups[1]?.moulds).toEqual(["A11", "A13", "A12", "A24B", "A66", "A15", "A17"]);
    expect(groups[2]?.moulds).toEqual(["A44", "A54", "A14"]);
    expect(groups[3]?.moulds).toEqual(VIVODENT_DCL_LOWER_ANTERIOR);
  });

  it("wybór fasonu pokazuje 16 górnych z karty, bez kodów legacy", () => {
    const shown = ivoclarVivodentDclMouldShapeGroups("anterior").flatMap((g) => g.moulds);
    expect(shown).toHaveLength(24);
    for (const legacy of VIVODENT_DCL_LEGACY_UPPER) expect(shown).not.toContain(legacy);
  });

  it("inferIvoclarVivodentDclShapeId wg karty", () => {
    expect(inferIvoclarVivodentDclShapeId("A14")).toBe("oval");
    expect(inferIvoclarVivodentDclShapeId("A27")).toBe("triangular");
    expect(inferIvoclarVivodentDclShapeId("A66")).toBe("square");
    expect(inferIvoclarVivodentDclShapeId("A7")).toBe("lower");
    expect(inferIvoclarVivodentDclShapeId("A32")).toBe("all");
  });

  it("stare kody nadal są prawidłowymi fasonami linii (stare listy, OCR)", () => {
    expect(VIVODENT_DCL_ANTERIOR).toHaveLength(29);
    expect(VIVODENT_DCL_ANTERIOR).toEqual(expect.arrayContaining(["A24B", "A32", "A56"]));
  });
});
