"use client";

import { useState } from "react";
import type {
  ZdEstimateCechaOption,
  ZdEstimateGroupOption,
  ZdEstimateSupplierOption,
} from "@/app/actions/zd-estimate";
import { ZdEstimateNotice } from "@/components/zakupy/ZdEstimateNotice";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { Field, Input, Select } from "@/components/ui/Field";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Spinner } from "@/components/ui/Spinner";
import {
  IconChevronDown,
  IconSearch,
} from "@/components/icons/StrokeIcons";
import {
  ZdEstimateFavoriteCechaChip,
  ZdEstimateFavoriteGroupChip,
  ZdEstimateFavoriteStarButton,
} from "@/components/zakupy/ZdEstimateFavoriteScopeControls";
import { cn } from "@/lib/cn";
import { formatPlDate } from "@/lib/display-labels";
import {
  ZD_BOOST_PRESET_DEFS,
  type ZdBoostPowerPreset,
} from "@/lib/orders/zd-estimate-boost-presets";
import type { ZdEstimateExtrasPolicy } from "@/lib/orders/zd-estimate-extras-policy";
import type { ZdEstimateRunMode } from "@/lib/orders/zd-estimate-scope";
import {
  ZD_ESTIMATE_UI,
  zdEstimateCechaScopeCaption,
  zdEstimateCountingButtonLabel,
  zdEstimateNeedsSettingsHint,
  zdEstimatePrepCardHint,
  zdEstimateScopeChangedHint,
  zdEstimateScopeHitSupplierMeta,
  zdEstimateScopeModeCechaHint,
  zdEstimateScopeModeGrupaHint,
} from "@/lib/orders/zd-estimate-ui-copy";
import { ZD_ESTIMATE_POLICZ_CTA_ID } from "@/lib/orders/zd-estimate-launch-scroll";
import {
  zdEstimateNestedWellClass,
  zdEstimatePrepCardClass,
  zdEstimatePrepControlClass,
  zdEstimatePrepFormInsetXClass,
  zdEstimatePrepIdleBodyClass,
  zdEstimatePrepIdleFooterClass,
  zdEstimatePrepParamsStripWideClass,
  zdEstimatePrepPrimaryButtonClass,
  zdEstimatePrepSectionClass,
  zdEstimateRadiusNestedClass,
  zdEstimateShadowControlClass,
} from "@/lib/ui/ontime-theme";

export type ZdEstimatePrepFormProps = {
  configured: boolean;
  busy: boolean;
  searching: boolean;
  mutating: boolean;
  estimating: boolean;
  scopeMode: ZdEstimateRunMode;
  onScopeModeChange: (mode: ZdEstimateRunMode) => void;
  /** Ulubione grupy — lokalny state (nie frozen bootstrap). */
  quickGroups: ZdEstimateGroupOption[];
  /** Ulubione cechy — lokalny state. */
  quickCechy: ZdEstimateCechaOption[];
  isGroupFavorite: (grtId: number) => boolean;
  isCechaFavorite: (ctwId: number) => boolean;
  onToggleGroupFavorite: (group: ZdEstimateGroupOption) => void;
  onToggleCechaFavorite: (cecha: ZdEstimateCechaOption) => void;
  onBrowseCatalog: () => void;
  selectedGroup: ZdEstimateGroupOption | null;
  /** Wybór z chipa ulubionych (czyści listę wyników wyszukiwania). */
  onSelectGroup: (group: ZdEstimateGroupOption) => void;
  /** Wybór z wiersza wyników — zostawia hits (gwiazdka po 1 hicie). */
  onSelectGroupHit: (group: ZdEstimateGroupOption) => void;
  groupQuery: string;
  onGroupQueryChange: (value: string) => void;
  onSearchGroups: () => void;
  groupHits: ZdEstimateGroupOption[];
  onClearGroupHits: () => void;
  selectedCecha: ZdEstimateCechaOption | null;
  onSelectCecha: (cecha: ZdEstimateCechaOption) => void;
  onSelectCechaHit: (cecha: ZdEstimateCechaOption) => void;
  cechaQuery: string;
  onCechaQueryChange: (value: string) => void;
  onSearchCechy: () => void;
  cechaHits: ZdEstimateCechaOption[];
  onClearCechaHits: () => void;
  scopeSelected: boolean;
  /** Start od dostawcy (nad wyborem grupy / cechy). */
  supplierPicker?: React.ReactNode;
  settingsTrusted: boolean;
  scopeNeedsRecount: boolean;
  canPolicz: boolean;
  boostPreset: ZdBoostPowerPreset;
  onBoostPresetChange: (preset: ZdBoostPowerPreset) => void;
  extrasPolicy: ZdEstimateExtrasPolicy;
  onExtrasPolicyChange: (policy: ZdEstimateExtrasPolicy) => void;
  dniZapasu: string;
  onDniZapasuChange: (value: string) => void;
  /** Strategia automatu: ile dni liczy i jak podnieść zapas (pod polem). */
  dniZapasuNote?: string | null;
  dataOd: string;
  dataDo: string;
  onManualDataOdChange: (value: string) => void;
  onManualDataDoChange: (value: string) => void;
  salesWindowSource: "stock" | "manual";
  /** Okno (np. zostawione po zmianie zakresu) ≠ okno z karty wybranego dostawcy. */
  salesWindowDiffersFromCard: boolean;
  onRestoreSalesWindowFromStock: () => void;
  showAdvanced: boolean;
  onToggleAdvanced: () => void;
  supplierId: string | null;
  onSupplierOverride: (value: string) => void;
  suppliers: ZdEstimateSupplierOption[];
  selectedSupplier: ZdEstimateSupplierOption | null;
  /** Komunikat po auto-przypisaniu dostawcy z mapowania zakresów. */
  supplierFromMappingNotice?: string | null;
  zapasMin: string;
  onZapasMinChange: (value: string) => void;
  /** Opcja: cel do przyjazdu kolejnej dostawy (domyślnie wyłączona). */
  leadTimeHorizon: boolean;
  onLeadTimeHorizonChange: (value: boolean) => void;
  salesSmoothing: boolean;
  onSalesSmoothingChange: (value: boolean) => void;
  onPolicz: () => void;
  /** Lista już policzona — przycisk to „Przelicz listę”. */
  hasList?: boolean;
  /** Parametry zmienione po policzeniu (podbicie / historia) — lista nieaktualna. */
  recountNeeded?: boolean;
  showAssignAndRun: boolean;
  showRemapAndRun: boolean;
  onAssignAndRun: () => void;
};

function formatWindowShort(dataOd: string, dataDo: string): string {
  return `${formatPlDate(dataOd)} → ${formatPlDate(dataDo)}`;
}

const stripLabelClass =
  "text-[11px] font-semibold text-slate-500";
const sectionLabelClass =
  "text-sm font-semibold tracking-tight text-slate-800";

function PrepStepBadge({
  n,
  active,
  done,
}: {
  n: number;
  active?: boolean;
  done?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
        done
          ? "bg-emerald-100 text-emerald-800"
          : active
            ? "bg-indigo-600 text-white"
            : "bg-slate-100 text-slate-500"
      )}
    >
      {n}
    </span>
  );
}

/**
 * Karta przygotowania Kreatora ZD: zakres → parametry biegu → nadpisania → Policz.
 */
export function ZdEstimatePrepForm({
  configured,
  busy,
  searching,
  mutating,
  estimating,
  scopeMode,
  onScopeModeChange,
  quickGroups,
  quickCechy,
  isGroupFavorite,
  isCechaFavorite,
  onToggleGroupFavorite,
  onToggleCechaFavorite,
  onBrowseCatalog,
  selectedGroup,
  onSelectGroup,
  onSelectGroupHit,
  groupQuery,
  onGroupQueryChange,
  onSearchGroups,
  groupHits,
  onClearGroupHits,
  selectedCecha,
  onSelectCecha,
  onSelectCechaHit,
  cechaQuery,
  onCechaQueryChange,
  onSearchCechy,
  cechaHits,
  onClearCechaHits,
  scopeSelected,
  supplierPicker,
  settingsTrusted,
  scopeNeedsRecount,
  canPolicz,
  boostPreset,
  onBoostPresetChange,
  extrasPolicy,
  onExtrasPolicyChange,
  dniZapasu,
  onDniZapasuChange,
  dniZapasuNote,
  dataOd,
  dataDo,
  onManualDataOdChange,
  onManualDataDoChange,
  salesWindowSource,
  salesWindowDiffersFromCard,
  onRestoreSalesWindowFromStock,
  showAdvanced,
  onToggleAdvanced,
  supplierId,
  onSupplierOverride,
  suppliers,
  selectedSupplier,
  supplierFromMappingNotice = null,
  zapasMin,
  onZapasMinChange,
  leadTimeHorizon,
  onLeadTimeHorizonChange,
  salesSmoothing,
  onSalesSmoothingChange,
  onPolicz,
  hasList = false,
  recountNeeded = false,
  showAssignAndRun,
  showRemapAndRun,
  onAssignAndRun,
}: ZdEstimatePrepFormProps) {
  const [datesEditorScopeKey, setDatesEditorScopeKey] = useState<string | null>(
    null
  );
  const scopeKey =
    scopeMode === "cecha"
      ? `c-${selectedCecha?.ctw_Id ?? "none"}`
      : `g-${selectedGroup?.grt_Id ?? "none"}`;
  const datesEditorOpen = datesEditorScopeKey === scopeKey;
  const showDatesEditor =
    datesEditorOpen || salesWindowSource === "manual";
  const paramsDisabled = !scopeSelected || !configured;

  const showScopePlaceholder = !scopeSelected;

  const footerStatus = !scopeSelected
    ? null
    : !settingsTrusted
      ? {
          text: zdEstimateNeedsSettingsHint(),
          className: "text-amber-800",
        }
      : scopeNeedsRecount
        ? {
            text: zdEstimateScopeChangedHint(),
            className: "text-amber-800",
          }
        : null;

  // Standardowa kolumna (jak podsumowanie) — belka parametrów w wrap, nie wąska siatka 2-kol.
  const paramsStripClass = zdEstimatePrepParamsStripWideClass;

  return (
    <Card
      padding={false}
      className={cn(
        "relative flex shrink-0 flex-col overflow-visible",
        zdEstimatePrepCardClass
      )}
    >
      <CardHeader
        inset
        density="compact"
        className={cn(
          zdEstimatePrepFormInsetXClass,
          "!border-b-0 bg-card/80 pb-2 sm:pb-2"
        )}
        title={ZD_ESTIMATE_UI.prepFormTitle}
        hint={zdEstimatePrepCardHint()}
      />
      <ol
        aria-label="Kroki przygotowania"
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-slate-100/90 pb-3 text-xs text-slate-500",
          zdEstimatePrepFormInsetXClass
        )}
      >
        <li className="inline-flex items-center gap-1.5">
          <PrepStepBadge n={1} active={!scopeSelected} done={scopeSelected} />
          Dostawca / zakres
        </li>
        <li className="inline-flex items-center gap-1.5">
          <PrepStepBadge
            n={2}
            active={scopeSelected && !hasList}
            done={Boolean(hasList)}
          />
          Parametry
        </li>
        <li className="inline-flex items-center gap-1.5">
          <PrepStepBadge n={3} active={scopeSelected} done={Boolean(hasList)} />
          Policz listę
        </li>
      </ol>

      <div className={zdEstimatePrepIdleBodyClass}>
        {/* Strefa 0 — start od dostawcy */}
        {supplierPicker ? (
          <section className={zdEstimatePrepSectionClass} aria-label="Dostawca">
            <div className="flex items-center gap-2">
              <PrepStepBadge n={1} active={!scopeSelected} done={scopeSelected} />
              <p className={sectionLabelClass}>Dostawca</p>
            </div>
            {supplierPicker}
            <p className="text-xs leading-snug text-slate-500">
              Zakresy, dni zapasu i okno sprzedaży ustawią się z karty dostawcy.
            </p>
          </section>
        ) : null}

        {/* Strefa 1 — wybór zakresu */}
        <section className={zdEstimatePrepSectionClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {!supplierPicker ? (
                <PrepStepBadge n={1} active={!scopeSelected} done={scopeSelected} />
              ) : null}
              <p className={sectionLabelClass}>
                {supplierPicker ? "Albo zakres Subiekta" : "Zakres Subiekta"}
              </p>
            </div>
            <SegmentedControl
              ariaLabel="Tryb zakresu szacunku"
              value={scopeMode}
              onChange={onScopeModeChange}
              density="dock"
              options={[
                {
                  value: "grupa",
                  label: "Grupa",
                  title: zdEstimateScopeModeGrupaHint(),
                },
                {
                  value: "cecha",
                  label: "Cecha",
                  title: zdEstimateScopeModeCechaHint(),
                },
              ]}
            />
          </div>

          {showScopePlaceholder ? (
            <p className="text-sm leading-snug text-slate-600">
              {ZD_ESTIMATE_UI.prepScopePlaceholder}
            </p>
          ) : null}

          {scopeMode === "grupa" ? (
            <>
              {quickGroups.length > 0 ? (
                <div
                  className="flex flex-wrap content-start gap-1.5"
                  role="list"
                  aria-label="Ulubione grupy"
                >
                  {quickGroups.map((g) => (
                    <div key={g.grt_Id} role="listitem">
                      <ZdEstimateFavoriteGroupChip
                        group={g}
                        active={selectedGroup?.grt_Id === g.grt_Id}
                        disabled={!configured}
                        onSelect={() => onSelectGroup(g)}
                        onRemoveFavorite={() => onToggleGroupFavorite(g)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2 rounded-md border border-dashed border-slate-200/90 bg-slate-50/70 px-3 py-3 sm:flex-row sm:items-center">
                  <p className="min-w-0 flex-1 text-sm leading-snug text-slate-600">
                    {ZD_ESTIMATE_UI.prepFavoritesEmptyGroups}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!configured}
                    onClick={onBrowseCatalog}
                    className={cn(zdEstimatePrepControlClass, "w-full shrink-0 sm:w-auto")}
                  >
                    {ZD_ESTIMATE_UI.prepFavoritesAddCta}
                  </Button>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                <div className="relative min-w-0 flex-1">
                  <IconSearch
                    size={16}
                    strokeWidth={1.75}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <Input
                    value={groupQuery}
                    onChange={(e) => onGroupQueryChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        onSearchGroups();
                      }
                    }}
                    placeholder="Szukaj innej grupy…"
                    disabled={!configured}
                    className={cn(zdEstimatePrepControlClass, "pl-9")}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onSearchGroups}
                  disabled={busy || !configured || !groupQuery.trim()}
                  className={cn(
                    zdEstimatePrepControlClass,
                    "w-full shrink-0 sm:w-auto sm:min-w-[6.5rem]"
                  )}
                >
                  {searching ? "Szukam…" : "Szukaj"}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {quickGroups.length > 0 ? (
                  <button
                    type="button"
                    disabled={!configured}
                    onClick={onBrowseCatalog}
                    className="text-sm font-medium text-indigo-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {ZD_ESTIMATE_UI.prepBrowseCatalogCta}
                  </button>
                ) : null}
                {groupHits.length > 0 ? (
                  <button
                    type="button"
                    onClick={onClearGroupHits}
                    className="text-sm text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline"
                  >
                    {ZD_ESTIMATE_UI.prepClearHitsCta}
                  </button>
                ) : null}
              </div>

              {groupHits.length > 0 ? (
                <ul
                  className={cn(
                    "max-h-52 divide-y divide-slate-100 overflow-y-auto border border-slate-200/90 bg-card",
                    zdEstimateRadiusNestedClass,
                    zdEstimateShadowControlClass
                  )}
                  role="listbox"
                  aria-label="Wyniki grup"
                >
                  {groupHits.map((g) => {
                    const fav = isGroupFavorite(g.grt_Id);
                    const selected = selectedGroup?.grt_Id === g.grt_Id;
                    const supplierMeta =
                      selected ? null : zdEstimateScopeHitSupplierMeta(g);
                    return (
                      <li key={g.grt_Id} className="flex items-stretch" role="option" aria-selected={selected}>
                        <button
                          type="button"
                          className={cn(
                            "flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left text-sm transition hover:bg-slate-100/70",
                            selected && "bg-indigo-50 ring-1 ring-inset ring-indigo-200/60"
                          )}
                          onClick={() => onSelectGroupHit(g)}
                        >
                          <span className="min-w-0">
                            <span className="block font-medium text-slate-900">
                              {g.grt_Nazwa}
                            </span>
                            {supplierMeta ? (
                              <span className="mt-0.5 block truncate text-xs text-slate-500">
                                {supplierMeta}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-slate-500">
                            #{g.grt_Id}
                          </span>
                        </button>
                        <ZdEstimateFavoriteStarButton
                          favorited={fav}
                          label={g.grt_Nazwa}
                          onToggle={() => onToggleGroupFavorite(g)}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </>
          ) : (
            <>
              {quickCechy.length > 0 ? (
                <div
                  className="flex flex-wrap content-start gap-1.5"
                  role="list"
                  aria-label="Ulubione cechy"
                >
                  {quickCechy.map((c) => (
                    <div key={c.ctw_Id} role="listitem">
                      <ZdEstimateFavoriteCechaChip
                        cecha={c}
                        active={selectedCecha?.ctw_Id === c.ctw_Id}
                        disabled={!configured}
                        onSelect={() => onSelectCecha(c)}
                        onRemoveFavorite={() => onToggleCechaFavorite(c)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2 rounded-md border border-dashed border-slate-200/90 bg-slate-50/70 px-3 py-3 sm:flex-row sm:items-center">
                  <p className="min-w-0 flex-1 text-sm leading-snug text-slate-600">
                    {ZD_ESTIMATE_UI.prepFavoritesEmptyCechy}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!configured}
                    onClick={onBrowseCatalog}
                    className={cn(zdEstimatePrepControlClass, "w-full shrink-0 sm:w-auto")}
                  >
                    {ZD_ESTIMATE_UI.prepFavoritesAddCta}
                  </Button>
                </div>
              )}

              <p className="text-sm leading-snug text-slate-600">
                {zdEstimateCechaScopeCaption()}
              </p>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                <div className="relative min-w-0 flex-1">
                  <IconSearch
                    size={16}
                    strokeWidth={1.75}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <Input
                    value={cechaQuery}
                    onChange={(e) => onCechaQueryChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        onSearchCechy();
                      }
                    }}
                    placeholder="Szukaj cechy (np. Ivoclar)…"
                    disabled={!configured}
                    className={cn(zdEstimatePrepControlClass, "pl-9")}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onSearchCechy}
                  disabled={busy || !configured || !cechaQuery.trim()}
                  className={cn(
                    zdEstimatePrepControlClass,
                    "w-full shrink-0 sm:w-auto sm:min-w-[6.5rem]"
                  )}
                >
                  {searching ? "Szukam…" : "Szukaj"}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {quickCechy.length > 0 ? (
                  <button
                    type="button"
                    disabled={!configured}
                    onClick={onBrowseCatalog}
                    className="text-sm font-medium text-indigo-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {ZD_ESTIMATE_UI.prepBrowseCatalogCta}
                  </button>
                ) : null}
                {cechaHits.length > 0 ? (
                  <button
                    type="button"
                    onClick={onClearCechaHits}
                    className="text-sm text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline"
                  >
                    {ZD_ESTIMATE_UI.prepClearHitsCta}
                  </button>
                ) : null}
              </div>

              {cechaHits.length > 0 ? (
                <ul
                  className={cn(
                    "max-h-52 divide-y divide-slate-100 overflow-y-auto border border-slate-200/90 bg-card",
                    zdEstimateRadiusNestedClass,
                    zdEstimateShadowControlClass
                  )}
                  role="listbox"
                  aria-label="Wyniki cech"
                >
                  {cechaHits.map((c) => {
                    const fav = isCechaFavorite(c.ctw_Id);
                    const selected = selectedCecha?.ctw_Id === c.ctw_Id;
                    const supplierMeta =
                      selected ? null : zdEstimateScopeHitSupplierMeta(c);
                    return (
                      <li key={c.ctw_Id} className="flex items-stretch" role="option" aria-selected={selected}>
                        <button
                          type="button"
                          className={cn(
                            "flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left text-sm transition hover:bg-slate-100/70",
                            selected && "bg-indigo-50 ring-1 ring-inset ring-indigo-200/60"
                          )}
                          onClick={() => onSelectCechaHit(c)}
                        >
                          <span className="min-w-0">
                            <span className="block font-medium text-slate-900">
                              {c.ctw_Nazwa}
                            </span>
                            {supplierMeta ? (
                              <span className="mt-0.5 block truncate text-xs text-slate-500">
                                {supplierMeta}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-slate-500">
                            #{c.ctw_Id}
                          </span>
                        </button>
                        <ZdEstimateFavoriteStarButton
                          favorited={fav}
                          label={c.ctw_Nazwa}
                          onToggle={() => onToggleCechaFavorite(c)}
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </>
          )}
        </section>

        {scopeSelected ? (
          selectedSupplier ? (
            <div
              className={cn(
                "flex flex-wrap items-center gap-x-2 gap-y-1.5 border px-3 py-2.5",
                supplierFromMappingNotice
                  ? "border-indigo-200/80 bg-indigo-50/70"
                  : "border-emerald-200/80 bg-emerald-50/60",
                zdEstimateRadiusNestedClass
              )}
              role="status"
              aria-live="polite"
              aria-label={
                supplierFromMappingNotice ??
                `${ZD_ESTIMATE_UI.supplierLinkedLabel}: ${selectedSupplier.name}`
              }
            >
              <span
                className={cn(
                  "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-semibold",
                  supplierFromMappingNotice
                    ? "bg-indigo-100 text-indigo-800"
                    : "bg-emerald-100 text-emerald-900"
                )}
              >
                {supplierFromMappingNotice
                  ? ZD_ESTIMATE_UI.supplierLinkedFromMappingLabel
                  : ZD_ESTIMATE_UI.supplierLinkedLabel}
              </span>
              <p
                className={cn(
                  "min-w-0 flex-1 text-sm font-medium leading-snug",
                  supplierFromMappingNotice
                    ? "text-indigo-950"
                    : "text-emerald-950"
                )}
              >
                {selectedSupplier.name}
              </p>
              {selectedSupplier.stockLabel &&
              selectedSupplier.stockLabel !== "-" ? (
                <span
                  className={cn(
                    "shrink-0 text-xs tabular-nums",
                    supplierFromMappingNotice
                      ? "text-indigo-700/80"
                      : "text-emerald-800/80"
                  )}
                >
                  zapas {selectedSupplier.stockLabel}
                  {selectedSupplier.dniZapasu != null
                    ? ` (${selectedSupplier.dniZapasu} d)`
                    : ""}
                </span>
              ) : null}
            </div>
          ) : (
            <div
              className={cn(
                "border border-amber-200/90 bg-amber-50/70 px-3 py-2.5 text-sm leading-snug text-amber-950",
                zdEstimateRadiusNestedClass
              )}
              role="status"
            >
              {(selectedGroup?.supplierMappingUnresolved ||
                selectedCecha?.supplierMappingUnresolved)
                ? ZD_ESTIMATE_UI.supplierMappingUnresolvedHint
                : ZD_ESTIMATE_UI.supplierUnlinkedHint}
            </div>
          )
        ) : null}

        {/* Strefa 2 — parametry biegu (po wyborze zakresu — wcześniej to tylko szare pola) */}
        {scopeSelected ? (
        <section
          className={cn(zdEstimatePrepSectionClass, "space-y-3")}
          aria-label="Parametry biegu"
        >
          <div className="flex items-center gap-2">
            <PrepStepBadge n={2} active={!hasList} done={Boolean(hasList)} />
            <p className={sectionLabelClass}>Parametry biegu</p>
          </div>
        <div className={paramsStripClass}>
          <div className="flex min-w-0 flex-col gap-1">
            <label className={stripLabelClass} htmlFor="zd-prep-dni-zapasu">
              Zapas (dni)
            </label>
            <Input
              id="zd-prep-dni-zapasu"
              type="number"
              min={1}
              max={730}
              value={dniZapasu}
              onChange={(e) => onDniZapasuChange(e.target.value)}
              disabled={paramsDisabled}
              className={cn(zdEstimatePrepControlClass, "w-[5.5rem]")}
              title={ZD_ESTIMATE_UI.advancedDniZapasuHint}
              aria-describedby={dniZapasuNote ? "zd-prep-dni-zapasu-note" : undefined}
            />
            {dniZapasuNote ? (
              <p id="zd-prep-dni-zapasu-note" className="max-w-[16rem] text-[12px] leading-snug text-slate-600">
                {dniZapasuNote}
              </p>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={stripLabelClass}>Czas dostawy</span>
            <label
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-2.5 text-[13px] text-slate-800",
                zdEstimatePrepControlClass,
                leadTimeHorizon ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200/90",
                paramsDisabled && "cursor-not-allowed opacity-50"
              )}
              title="Gdy zaznaczone: zamówienie ma wystarczyć do przyjazdu kolejnej dostawy (dni do następnego zamówienia z harmonogramu + czas dostawy z historii). Zapas z karty zostaje minimum. Odznacz, żeby liczyć jak dotąd."
            >
              <input
                type="checkbox"
                className="size-4 accent-indigo-600"
                aria-label="Zapas do kolejnej dostawy - uwzględnij czas dostawy i harmonogram"
                checked={leadTimeHorizon}
                disabled={paramsDisabled}
                onChange={(e) => onLeadTimeHorizonChange(e.target.checked)}
              />
              Zapas do kolejnej dostawy
            </label>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <span className={stripLabelClass}>Nietypowa sprzedaż</span>
            <label
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-md border bg-card px-2.5 text-[13px] text-slate-800",
                zdEstimatePrepControlClass,
                salesSmoothing ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200/90",
                paramsDisabled && "cursor-not-allowed opacity-50"
              )}
              title="Jednorazowe skoki i rzadka sprzedaż liczone z typowego miesiąca (profil 12 miesięcy), sprzedaż pod zrealizowane prośby poza tempem. Tylko obniża ilości. Zmiana przelicza listę; odznacz, żeby liczyć jak dotąd."
            >
              <input
                type="checkbox"
                className="size-4 accent-indigo-600"
                aria-label="Wygładź nietypową sprzedaż - skoki, rzadka sprzedaż, prośby"
                checked={salesSmoothing}
                disabled={paramsDisabled}
                onChange={(e) => onSalesSmoothingChange(e.target.checked)}
              />
              Pomiń jednorazowe skoki
            </label>
          </div>

          <div className="flex min-w-0 flex-col gap-1 sm:min-w-[11rem]">
            <span className={stripLabelClass}>Okno sprzedaży</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  "inline-flex items-center rounded-md border border-slate-200/90 bg-card tabular-nums text-slate-800",
                  zdEstimatePrepControlClass,
                  paramsDisabled && "opacity-50"
                )}
                title={ZD_ESTIMATE_UI.advancedDataOdHint}
              >
                {formatWindowShort(dataOd, dataDo)}
              </span>
              {salesWindowSource !== "manual" ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={paramsDisabled}
                  aria-expanded={datesEditorOpen}
                  onClick={() =>
                    setDatesEditorScopeKey((prev) =>
                      prev === scopeKey ? null : scopeKey
                    )
                  }
                  className={zdEstimatePrepControlClass}
                >
                  {datesEditorOpen ? "Ukryj" : "Zmień"}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="flex min-w-[min(100%,18.5rem)] flex-[1_1_18.5rem] flex-col gap-1">
            <span className={stripLabelClass}>
              {ZD_ESTIMATE_UI.prepParamBoostLabel}
            </span>
            <SegmentedControl
              ariaLabel={ZD_ESTIMATE_UI.boostPowerAriaLabel}
              value={boostPreset}
              onChange={onBoostPresetChange}
              disabled={mutating || estimating || paramsDisabled}
              density="dock"
              className="w-full max-w-full"
              options={ZD_BOOST_PRESET_DEFS.map((def) => ({
                value: def.id,
                label: def.shortLabel,
                title: def.hint,
              }))}
            />
          </div>

          <div className="flex shrink-0 flex-col gap-1">
            <span className={stripLabelClass}>
              {ZD_ESTIMATE_UI.prepParamExtrasLabel}
            </span>
            <SegmentedControl
              ariaLabel={ZD_ESTIMATE_UI.extrasPolicyAriaLabel}
              value={extrasPolicy}
              onChange={onExtrasPolicyChange}
              disabled={mutating || estimating || paramsDisabled}
              density="dock"
              className="w-full sm:w-auto"
              options={[
                {
                  value: "sum" as const,
                  label: ZD_ESTIMATE_UI.extrasPolicySumShort,
                  title: ZD_ESTIMATE_UI.extrasPolicySumHint,
                },
                {
                  value: "max" as const,
                  label: ZD_ESTIMATE_UI.extrasPolicyMaxShort,
                  title: ZD_ESTIMATE_UI.extrasPolicyMaxHint,
                },
              ]}
            />
          </div>
        </div>
        </section>
        ) : null}

        {selectedSupplier && selectedSupplier.dniZapasu == null ? (
          <ZdEstimateNotice tone="warning" title="Dostawca bez liczbowego zapasu - ustaw dni ręcznie" dismissible={false}>
            „{selectedSupplier.name}”: {selectedSupplier.stockLabel}. Ustaw dni
            zapasu ręcznie w polu Zapas.
          </ZdEstimateNotice>
        ) : null}

        {showDatesEditor ? (
          <div className={cn("space-y-2 p-3", zdEstimateNestedWellClass)}>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Data od" hint={ZD_ESTIMATE_UI.advancedDataOdHint}>
                <Input
                  type="date"
                  value={dataOd}
                  onChange={(e) => onManualDataOdChange(e.target.value)}
                  disabled={paramsDisabled}
                  className={zdEstimatePrepControlClass}
                />
              </Field>
              <Field label="Data do" hint={ZD_ESTIMATE_UI.advancedDataDoHint}>
                <Input
                  type="date"
                  value={dataDo}
                  onChange={(e) => onManualDataDoChange(e.target.value)}
                  disabled={paramsDisabled}
                  className={zdEstimatePrepControlClass}
                />
              </Field>
            </div>
            {salesWindowSource === "manual" || salesWindowDiffersFromCard ? (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200/90 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-950">
                <span className="font-medium">
                  {salesWindowSource === "manual"
                    ? ZD_ESTIMATE_UI.advancedSalesWindowManualNote
                    : ZD_ESTIMATE_UI.advancedSalesWindowKeptNote}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  className={zdEstimatePrepControlClass}
                  onClick={() => {
                    onRestoreSalesWindowFromStock();
                    setDatesEditorScopeKey(null);
                  }}
                >
                  Przywróć z karty
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Strefa 3 — nadpisania */}
        {showAdvanced ? (
          <div
            id="zd-estimate-prep-advanced"
            className={cn("space-y-3 p-3", zdEstimateNestedWellClass)}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <Field
                label="Dostawca (nadpisanie)"
                hint={ZD_ESTIMATE_UI.advancedSupplierOverrideHint}
              >
                <Select
                  value={supplierId ?? ""}
                  onChange={(e) => onSupplierOverride(e.target.value)}
                  disabled={!configured}
                  className={zdEstimatePrepControlClass}
                >
                  <option value="">
                    {scopeMode === "cecha" ? "- z cechy -" : "- z grupy -"}
                  </option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.dniZapasu != null
                        ? ` · ${s.stockLabel} (${s.dniZapasu} d)`
                        : s.stockLabel !== "-"
                          ? ` · ${s.stockLabel}`
                          : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={ZD_ESTIMATE_UI.advancedZapasMinLabel}>
                <Input
                  type="number"
                  min={0}
                  value={zapasMin}
                  onChange={(e) => onZapasMinChange(e.target.value)}
                  title={ZD_ESTIMATE_UI.advancedZapasMinHint}
                  disabled={!configured}
                  className={zdEstimatePrepControlClass}
                />
              </Field>
            </div>
          </div>
        ) : null}
      </div>

      <div
        id={ZD_ESTIMATE_POLICZ_CTA_ID}
        className={zdEstimatePrepIdleFooterClass}
      >
        <div className="flex w-full flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-sm font-medium text-slate-600 transition-colors duration-150 hover:bg-slate-100/80 hover:text-slate-900"
              onClick={onToggleAdvanced}
              aria-expanded={showAdvanced}
              aria-controls={
                showAdvanced ? "zd-estimate-prep-advanced" : undefined
              }
            >
              <IconChevronDown
                size={15}
                strokeWidth={2}
                className={cn(
                  "motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-[cubic-bezier(0.23,1,0.32,1)]",
                  showAdvanced && "rotate-180"
                )}
              />
              {showAdvanced
                ? ZD_ESTIMATE_UI.prepOverridesHide
                : ZD_ESTIMATE_UI.prepOverridesShow}
            </button>
            {footerStatus ? (
              <p
                className={cn(
                  "max-w-sm text-sm leading-snug",
                  footerStatus.className
                )}
              >
                {footerStatus.text}
              </p>
            ) : null}
          </div>
          {!scopeSelected && configured ? (
            <p className="text-xs leading-snug text-slate-500" role="status">
              {supplierPicker
                ? "Wybierz dostawcę albo zakres Subiekta, żeby policzyć listę."
                : "Wybierz grupę albo cechę, żeby policzyć listę."}
            </p>
          ) : null}
          {recountNeeded && !estimating ? (
            <p className="text-xs font-medium text-amber-800" role="status">
              Parametry zmienione — lista jest nieaktualna, przelicz przed utworzeniem ZD.
            </p>
          ) : null}
          <div
            className={cn(
              "flex w-full flex-col gap-1.5",
              hasList && "sm:flex-row sm:items-center sm:justify-end"
            )}
          >
            <Button
              type="button"
              onClick={onPolicz}
              disabled={
                estimating || !configured || !scopeSelected || !settingsTrusted
              }
              title={
                !settingsTrusted
                  ? ZD_ESTIMATE_UI.policzNeedsSettingsTitle
                  : !configured
                    ? "Brak połączenia z Subiektem"
                    : !scopeSelected
                      ? "Wybierz dostawcę albo zakres"
                      : estimating
                        ? zdEstimateCountingButtonLabel()
                        : "Policz listę do ZD z Subiekta"
              }
              className={cn(
                zdEstimatePrepPrimaryButtonClass,
                !hasList && "w-full sm:w-full sm:min-w-0",
                canPolicz &&
                  !estimating &&
                  (recountNeeded
                    ? "ring-2 ring-amber-400/70"
                    : "ring-2 ring-slate-900/15")
              )}
            >
              {estimating ? (
                <span className="inline-flex items-center gap-1.5">
                  <Spinner className="size-3.5" />{" "}
                  {zdEstimateCountingButtonLabel()}
                </span>
              ) : hasList ? (
                "Przelicz listę"
              ) : (
                "Policz listę"
              )}
            </Button>
            {showAssignAndRun || showRemapAndRun ? (
              <Button
                type="button"
                variant="secondary"
                onClick={onAssignAndRun}
                disabled={
                  mutating ||
                  estimating ||
                  !configured ||
                  !scopeSelected ||
                  !settingsTrusted
                }
                className={cn(
                  zdEstimatePrepPrimaryButtonClass,
                  !hasList && "w-full sm:w-full sm:min-w-0"
                )}
              >
                {mutating ? "Zapisuję…" : "Zapisz zakres i policz"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}
