import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { NAV_ICONS_3D, navIcon3dSrc } from "@/lib/nav-icons-3d";
import { flattenNavGroups, navForRole } from "@/lib/nav";
import type { NavIconKey } from "@/lib/nav";

const ROLES = ["admin", "zakupy", "zakupy_zeby", "magazyn", "serwis", "sales", "sales_manager"] as const;

function pngSize(path: string): { w: number; h: number } {
  const buf = readFileSync(path);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe("ilustracje 3D menu", () => {
  it("każdy klucz ma kwadratowy PNG w public/nav-icons", () => {
    for (const key of Object.keys(NAV_ICONS_3D) as NavIconKey[]) {
      const path = join(process.cwd(), "public", navIcon3dSrc(key));
      expect(existsSync(path), path).toBe(true);
      expect(readFileSync(path).subarray(1, 4).toString(), path).toBe("PNG");
      const { w, h } = pngSize(path);
      expect(w, path).toBe(h);
      expect(w, path).toBeGreaterThanOrEqual(84);
    }
  });

  it("w menu żadnej roli dwie różne pozycje nie mają tej samej ikony", () => {
    for (const role of ROLES) {
      const byIcon = new Map<string, Set<string>>();
      for (const item of flattenNavGroups(navForRole(role))) {
        const labels = byIcon.get(item.icon) ?? new Set<string>();
        labels.add(item.href.split("?")[0]!);
        byIcon.set(item.icon, labels);
      }
      for (const [icon, hrefs] of byIcon) {
        expect([...hrefs], `${role}: ${icon}`).toHaveLength(1);
      }
    }
  });
});
