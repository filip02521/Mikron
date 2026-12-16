/** Tabela „Automat ZD”: polityka z tej listy otwiera okno ustawień, więc musi nieść tryb tempa. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("@/lib/db/pool", () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock("@/lib/data/zd-backtest-run", () => ({ listLatestZdBacktestVerdicts: vi.fn(async () => new Map()) }));

import { loadZdAutomatSuppliers } from "@/lib/data/zd-automat-suppliers";

// Dane wymyślone (repo publiczne).
const row = (policy: Record<string, unknown> | null) => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "Dostawca testowy",
  location: "Polska",
  is_active: true,
  has_scope: true,
  country: null,
  policy,
});
const base = { strategy: "max30_90", target_days: 21, cycle_days: 7, auto_proposals: true, auto_level: 1, cutoff_time: "14:00:00" };

describe("loadZdAutomatSuppliers — tryb tempa", () => {
  beforeEach(() => queryMock.mockReset());

  it("„Trend” z bazy trafia do polityki (okno ustawień nie cofa go do „Max”)", async () => {
    queryMock.mockResolvedValueOnce({ rows: [row({ ...base, rate_mode: "trend", rate_mode_since: "2026-12-14T09:00:00.000Z" })] });
    const [r] = await loadZdAutomatSuppliers();
    expect(r!.policy.rateMode).toBe("trend");
    expect(r!.policy.rateModeSince).toBe("2026-12-14T09:00:00.000Z");
  });

  it("baza bez migracji 223 — „Max”", async () => {
    queryMock.mockResolvedValueOnce({ rows: [row(base)] });
    const [r] = await loadZdAutomatSuppliers();
    expect(r!.policy.rateMode).toBe("max");
    expect(r!.policy.rateModeSince).toBeNull();
  });
});
