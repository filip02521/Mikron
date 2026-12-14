/**
 * Strategia zamawiania per dostawca (test na Polkardzie, backtest 10.2026).
 *
 * „classic” = jak dotąd: tempo z okna Kreatora × dni zapasu dostawcy.
 * „max30_90” = tempo nie niższe niż średnia z 90 dni (ostatnie 3 okna profilu 12 × 30 d),
 * cel na `targetDays` dni, zamawianie co `cycleDays` dni. Podłoga 90 d trzyma towar,
 * który chwilowo mniej sprzedał. Jednorazowy skok (profil 12 × 30 d, `capZdSalesProfileSpikes`)
 * liczy się jak typowy miesiąc — w oknie i w podłodze; sam krótszy cel nie wystarczał, bo cel
 * strategii to co najmniej cykl + dostawa + bufor.
 * Czysta logika — ta sama funkcja liczy Kreator, nocny przebieg i backtest.
 */

export type ZdDemandStrategy = "classic" | "max30_90";

/**
 * Tempo w strategii automatu (mig. 223, per dostawca):
 * - „max” — jak dotąd: max(okno Kreatora, średnia 90 d). Każda górka ostatnich 30 dni idzie w cel.
 * - „trend” — średnia 90 d jako podłoga, okno najwyżej do średniej z 60 d; pełne okno tylko przy
 *   potwierdzonym wzroście (profil „wzrost” / „nowość”) i po korekcie dni braku (profil to surowa sprzedaż).
 *   14.12.2026 dostawca B, silikon X: okna 73 / 54 / 112 → max 3,73/d (cel 40 d → 103 szt), trend 2,77/d.
 */
export type ZdDemandRateMode = "max" | "trend";

export type ZdSupplierOrderPolicy = {
  strategy: ZdDemandStrategy;
  /** Dni zapasu w celu; null = dni zapasu dostawcy (jak dotąd). */
  targetDays: number | null;
  /** Co ile dni propozycja ZD; null = bez propozycji automatu. */
  cycleDays: number | null;
  /** Reguła tempa strategii; brak = „max” (jak przed mig. 223). */
  rateMode?: ZdDemandRateMode;
  /** Od kiedy obowiązuje `rateMode` (ISO) — pamięć korekt bierze decyzje od tej chwili; null = od zawsze. */
  rateModeSince?: string | null;
};

/** Okna profilu do górnej granicy tempa w trybie „trend” (2 × 30 d = 60 d). */
export const ZD_DEMAND_CAP_WINDOWS = 2;

/** Rodzaje profilu, przy których okno nie jest ograniczane (potwierdzony wzrost). */
const ZD_TREND_FOLLOW_KINDS = new Set(["rising", "new"]);

/**
 * Tempo strategii (szt / dzień) — jedna reguła dla Kreatora, nocnego przebiegu i backtestu.
 * `sales90` / `sales60` — sprzedaż z profilu po odjęciu próśb i ścięciu jednorazowych skoków; null = brak profilu.
 */
export function zdStrategyRate(input: {
  mode: ZdDemandRateMode | undefined;
  windowRate: number;
  sales90: number | null;
  sales60: number | null;
  stockoutApplied?: boolean;
  profileKind?: string | null;
}): number {
  const windowRate = Math.max(0, Number(input.windowRate) || 0);
  if (input.sales90 == null) return windowRate;
  const rate90 = Math.max(0, input.sales90) / 90;
  const follow =
    input.mode !== "trend" ||
    input.sales60 == null ||
    input.stockoutApplied === true ||
    (input.profileKind != null && ZD_TREND_FOLLOW_KINDS.has(input.profileKind));
  if (follow) return Math.max(windowRate, rate90);
  const sales60 = input.sales60 ?? 0;
  return Math.max(rate90, Math.min(windowRate, Math.max(0, sales60) / 60));
}

export const ZD_SUPPLIER_ORDER_POLICY_CLASSIC: ZdSupplierOrderPolicy = {
  strategy: "classic",
  targetDays: null,
  cycleDays: null,
};

/** Okna profilu do średniej (3 × 30 d = 90 d). */
export const ZD_DEMAND_FLOOR_WINDOWS = 3;

/**
 * Bufor na wahania sprzedaży w czasie dostawy (część czasu dostawy). Symulacja 15 mies.,
 * cykl 7 d, dostawa 30 d, sprzedaż ±80% dziennie: bez bufora 24 dni braku na 450, z 25% — 0,
 * średni stan 16 dni sprzedaży (mniej niż dostawca z dostawą 5 d). Przy krótkiej dostawie
 * bufor jest pomijalny, bo i tak wygrywają dni strategii.
 */
export const ZD_STRATEGY_LEAD_SAFETY_SHARE = 0.25;

/**
 * Dni celu. Strategia z własnymi dniami: zamówienie musi starczyć do przyjazdu NASTĘPNEJ
 * dostawy — cykl zamawiania (propozycje co N dni, inaczej harmonogram dostawcy) + czas
 * dostawy + bufor. Dni strategii to minimum: przy 25 dniach, cyklu 3 i dostawie 30 dni
 * towar kończyłby się w każdym cyklu.
 */
export function effectiveDniZapasu(
  policy: ZdSupplierOrderPolicy,
  supplierDniZapasu: number,
  timing?: { leadDays: number; nextOrderDays: number } | null
): number {
  const t = Number(policy.targetDays);
  if (!(Number.isFinite(t) && t >= 1)) return supplierDniZapasu;
  const target = Math.round(t);
  if (!timing) return target;
  const cycle = Number(policy.cycleDays);
  const next = Number(timing.nextOrderDays);
  const cycleDays = Number.isFinite(cycle) && cycle >= 1 ? Math.round(cycle) : Number.isFinite(next) ? Math.max(0, Math.round(next)) : 0;
  const leadRaw = Number(timing.leadDays);
  // Brak / zły czas dostawy — tylko dni strategii (NaN zatrułby każdy cel).
  if (!Number.isFinite(leadRaw)) return target;
  const lead = Math.max(0, Math.round(leadRaw));
  return Math.max(target, cycleDays + lead + Math.round(lead * ZD_STRATEGY_LEAD_SAFETY_SHARE));
}

/**
 * Dni celu biegu Kreatora i dni zwykłego zamówienia do korekt (`signalDniZapasu`, null = te same).
 * `dniZapasu` = dni biegu (pole albo horyzont „do kolejnej dostawy”), `normalDniZapasu` = karta dostawcy,
 * `manualDniZapasu` = samo pole. Classic: dni biegu, korekty na karcie, gdy bieg jest dłuższy.
 * Strategia z własnymi dniami: liczy swoje (cykl + dostawa) — horyzont ich nie zmienia, a pole
 * większe niż karta (ręcznie podniesiony zapas) podnosi cel co najmniej do dni biegu.
 * Bez karty / pola = jak dotąd (automat, backtest).
 */
export function resolveZdRunDniZapasu(input: {
  policy: ZdSupplierOrderPolicy;
  dniZapasu: number;
  normalDniZapasu?: number | null;
  manualDniZapasu?: number | null;
  timing?: { leadDays: number; nextOrderDays: number } | null;
}): { dniZapasu: number; signalDniZapasu: number | null } {
  const normalRaw = Math.round(Number(input.normalDniZapasu));
  const normal = Number.isFinite(normalRaw) && normalRaw >= 1 ? normalRaw : null;
  if (!(Number(input.policy.targetDays) >= 1)) {
    const dniZapasu = input.dniZapasu;
    return { dniZapasu, signalDniZapasu: normal != null && dniZapasu > normal ? normal : null };
  }
  const strategyDays = effectiveDniZapasu(input.policy, input.dniZapasu, input.timing);
  const manual = Math.round(Number(input.manualDniZapasu));
  const raised = normal != null && Number.isFinite(manual) && manual > normal;
  const dniZapasu = raised ? Math.max(strategyDays, input.dniZapasu) : strategyDays;
  return { dniZapasu, signalDniZapasu: dniZapasu > strategyDays ? strategyDays : null };
}

/**
 * Sprzedaż z ostatnich 90 dni z profilu (12 okien po 30 d, od najstarszego). `prosbaByWindow` — sprzedaż pod
 * prośby w każdym z tych trzech okien (od najstarszego), odjęta per okno (okno nie mniej niż 0).
 */
export function sales90FromProfile(
  windows: readonly number[] | null | undefined,
  prosbaByWindow?: readonly number[]
): number | null {
  if (!windows || windows.length < ZD_DEMAND_FLOOR_WINDOWS) return null;
  return windows
    .slice(-ZD_DEMAND_FLOOR_WINDOWS)
    .reduce((a, x, k) => a + Math.max(0, (Number(x) || 0) - Math.max(0, prosbaByWindow?.[k] ?? 0)), 0);
}

/**
 * Podłoga tempa z 90 dni: gdy średnia 90 d jest wyższa niż tempo z okna, podnosi sprzedaż
 * w oknie i cel do tej średniej (cel z API = tempo × dni zapasu + zapasMin, więc różnica
 * tempa × dni zapasu). Nigdy nie obniża. Classic albo brak profilu → linia bez zmian.
 */
export function applyZdDemandFloorToLine<
  T extends {
    sprzedazOkres?: number | null;
    sprzedazDziennie?: number | null;
    celZapasu?: number | null;
  },
>(
  line: T,
  input: {
    policy: ZdSupplierOrderPolicy;
    sales90: number | null;
    dniOkresu: number;
    dniZapasu: number;
    /** Tryb „trend”: sprzedaż z ostatnich 60 d profilu (prośby odjęte, skoki ścięte). */
    sales60?: number | null;
    /** Sprzedaż w oknie podniesiona korektą dni braku — okna nie obniżamy. */
    stockoutApplied?: boolean;
    profileKind?: string | null;
  }
): T & {
  demandFloor?: { sales90: number; rateBefore: number; rateAfter: number };
  demandCap?: { sales60: number; sales90: number; rateBefore: number; rateAfter: number };
} {
  if (input.policy.strategy !== "max30_90" || input.sales90 == null) return line;
  const days = Math.max(1, input.dniOkresu);
  const rateBefore = Math.max(0, Number(line.sprzedazOkres) || 0) / days;
  const rateAfter = zdStrategyRate({
    mode: input.policy.rateMode,
    windowRate: rateBefore,
    sales90: input.sales90,
    sales60: input.sales60 ?? null,
    stockoutApplied: input.stockoutApplied,
    profileKind: input.profileKind,
  });
  if (Math.abs(rateAfter - rateBefore) <= 1e-9) return line;
  const celRaw = Math.max(0, Number(line.celZapasu) || 0);
  // Zaokrąglenie do 1e-6 — szum zmiennoprzecinkowy przesuwa progi podążania za sprzedażą.
  const cel = Math.max(0, Math.round((celRaw + (rateAfter - rateBefore) * Math.max(1, input.dniZapasu)) * 1e6) / 1e6);
  const base = { ...line, sprzedazOkres: rateAfter * days, sprzedazDziennie: rateAfter, celZapasu: cel };
  return rateAfter > rateBefore
    ? { ...base, demandFloor: { sales90: input.sales90, rateBefore, rateAfter } }
    : { ...base, demandCap: { sales60: input.sales60 ?? 0, sales90: input.sales90, rateBefore, rateAfter } };
}

/** Strategia testowa: lista „Do ZD” policzona „jak dotąd” na tym samym zakresie (porównanie w Kreatorze). */
export type ZdClassicCompare = {
  byTwId: Record<number, { units: number; pieces: number }>;
  lineCount: number;
  pieces: number;
};

type SalesLine = { sprzedazOkres?: number | null; sprzedazDziennie?: number | null };

/**
 * Podłoga 90 d dla PARY: popyt pary to sztuki + paczki × przelicznik, więc podłoga liczy się raz
 * dla pary (nie max(paczki) + max(sztuki), co zawyżałoby cel). Gdy średnia 90 d pary jest wyższa,
 * obie strony dostają ten sam współczynnik; bez sprzedaży w oknie tempo idzie na stronę sztuk.
 * Zwraca null, gdy podłoga nic nie zmienia. `floor` — w sztukach pary (krok „Dlaczego tyle”).
 */
export function applyZdPairDemandFloor<P extends SalesLine, Q extends SalesLine>(input: {
  policy: ZdSupplierOrderPolicy;
  pack: P;
  piece: Q | null;
  unitsPerPack: number;
  /** Sprzedaż pary w sztukach z ostatnich 90 dni (profil łączny). */
  sales90: number | null;
  dniOkresu: number;
}): { pack: P; piece: Q | null; floor: { sales90: number; rateBefore: number; rateAfter: number } } | null {
  if (input.policy.strategy !== "max30_90" || input.sales90 == null) return null;
  const ratio = Math.max(1, Number(input.unitsPerPack) || 1);
  const days = Math.max(1, input.dniOkresu);
  const packSales = Math.max(0, Number(input.pack.sprzedazOkres) || 0);
  const pieceSales = input.piece ? Math.max(0, Number(input.piece.sprzedazOkres) || 0) : 0;
  const rawSales = packSales * ratio + pieceSales;
  const rateBefore = rawSales / days;
  const rateAfter = input.sales90 / 90;
  if (!(rateAfter > rateBefore + 1e-9)) return null;
  const floor = { sales90: input.sales90, rateBefore, rateAfter };
  if (rawSales > 0) {
    const f = rateAfter / rateBefore;
    const scale = <T extends SalesLine>(l: T): T => ({
      ...l,
      sprzedazOkres: Math.max(0, Number(l.sprzedazOkres) || 0) * f,
      sprzedazDziennie: (Math.max(0, Number(l.sprzedazOkres) || 0) * f) / days,
    });
    return { pack: scale(input.pack), piece: input.piece ? scale(input.piece) : null, floor };
  }
  if (input.piece) {
    return {
      pack: input.pack,
      piece: { ...input.piece, sprzedazOkres: rateAfter * days, sprzedazDziennie: rateAfter },
      floor,
    };
  }
  return {
    pack: { ...input.pack, sprzedazOkres: (rateAfter * days) / ratio, sprzedazDziennie: rateAfter / ratio },
    piece: null,
    floor,
  };
}

/**
 * Podłoga 90 d dla składników zestawów „Składamy”: expand dokłada składnikowi sprzedaż
 * zestawu × ilość, więc podłoga per linia dałaby max(składnik) + ilość × max(zestaw).
 * Tu raz, na łącznym popycie (własne + Σ ilość × zestaw); składnik dostaje tylko dopełnienie
 * do podłogi (wkład zestawów doliczy expand). Zestaw w zestawie, składnik w parze i brak
 * profilu którejkolwiek strony — bez łącznej podłogi (składnik wraca do własnej, per linia).
 * Zmienia `lines` w miejscu; zwraca składniki obsłużone tutaj (bez podłogi per linia).
 */
export function applyZdBomDemandFloor<
  T extends {
    tw_Id: number;
    sprzedazOkres?: number | null;
    sprzedazDziennie?: number | null;
    celZapasu?: number | null;
  },
>(input: {
  lines: T[];
  explodeBoms: readonly { parentTwId: number; components: readonly { componentTwId: number; qtyPerParent: number }[] }[];
  profiles: ReadonlyMap<number, readonly number[]>;
  /** Sprzedaż w oknie przed podłogą. */
  rawSalesByTw: ReadonlyMap<number, number>;
  pairTwIds: ReadonlySet<number>;
  policy: ZdSupplierOrderPolicy;
  dniOkresu: number;
  dniZapasu: number;
}): Set<number> {
  const handled = new Set<number>();
  if (input.policy.strategy !== "max30_90") return handled;
  const days = Math.max(1, input.dniOkresu);
  const indexByTw = new Map(input.lines.map((l, i) => [Math.trunc(Number(l.tw_Id) || 0), i]));
  const parentIds = new Set(input.explodeBoms.map((b) => b.parentTwId));
  const termsByComponent = new Map<number, { parentTwId: number; qty: number }[]>();
  for (const bom of input.explodeBoms) {
    if (!indexByTw.has(bom.parentTwId)) continue;
    for (const c of bom.components) {
      const list = termsByComponent.get(c.componentTwId) ?? [];
      list.push({ parentTwId: bom.parentTwId, qty: Math.max(1, Math.trunc(c.qtyPerParent)) });
      termsByComponent.set(c.componentTwId, list);
    }
  }
  for (const [cid, terms] of termsByComponent) {
    const idx = indexByTw.get(cid);
    if (idx == null || input.pairTwIds.has(cid) || parentIds.has(cid)) continue;
    if (terms.some((t) => termsByComponent.has(t.parentTwId))) continue;
    const own = input.profiles.get(cid);
    const kitWindows = terms.map((t) => input.profiles.get(t.parentTwId));
    if (!own || kitWindows.some((w) => !w)) continue;
    handled.add(cid);
    const combined = own.map(
      (v, k) => Math.max(0, v) + terms.reduce((sum, t, i) => sum + t.qty * Math.max(0, kitWindows[i]![k] ?? 0), 0)
    );
    const kitRaw = terms.reduce((sum, t) => sum + t.qty * Math.max(0, input.rawSalesByTw.get(t.parentTwId) ?? 0), 0);
    const ownRaw = Math.max(0, input.rawSalesByTw.get(cid) ?? 0);
    const line = input.lines[idx]!;
    const floored = applyZdDemandFloorToLine(
      { sprzedazOkres: ownRaw + kitRaw, sprzedazDziennie: (ownRaw + kitRaw) / days, celZapasu: line.celZapasu },
      { policy: input.policy, sales90: sales90FromProfile(combined), dniOkresu: days, dniZapasu: input.dniZapasu }
    );
    if (!floored.demandFloor) continue;
    const ownAfter = Math.max(ownRaw, (Number(floored.sprzedazOkres) || 0) - kitRaw);
    input.lines[idx] = {
      ...line,
      sprzedazOkres: ownAfter,
      sprzedazDziennie: ownAfter / days,
      celZapasu: floored.celZapasu,
      demandFloor: floored.demandFloor,
    };
  }
  return handled;
}
