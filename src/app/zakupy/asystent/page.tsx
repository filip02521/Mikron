import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOperations } from "@/lib/auth";
import { assistantReports } from "@/lib/assistant/reports";
import { createAdminClient, hasDatabaseConfig } from "@/lib/db/admin";
import { getEmailSignature, getGmailConnection, getPaymentForwardEmail } from "@/lib/google/gmail-connections";
import { loadOcChecks } from "@/lib/oc-check/data";
import type { OcCheck } from "@/lib/oc-check/types";
import { groupOcChecks, OC_VIEWS, parseOcView, type OcView } from "@/lib/oc-check/view";
import { isCustomsAiConfigured } from "@/lib/customs/customs-ai";
import { countNeedsAction, loadSupplierMailView } from "@/lib/supplier-mail/data";
import { pageMetadataFor } from "@/lib/ui/page-metadata";
import { buttonPrimaryClass } from "@/lib/ui/ontime-theme";
import { cn } from "@/lib/cn";
import { IconChevronRight, IconClipboardList, IconClock, IconExternalLink } from "@/components/icons/StrokeIcons";
import { Alert } from "@/components/ui/Alert";
import { buttonClass } from "@/components/ui/Button";
import { SUPPLIER_CASES_APP_URL } from "@/lib/supplier-cases-app";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionTabNav } from "@/components/ui/SectionTabNav";
import {
  DetailEmpty,
  listColumnClass,
  RailCount,
  railClass,
  railGroupLabelClass,
  railItemClass,
  railTabsClass,
  workspaceGridClass,
} from "@/components/zakupy/asystent/workspace";
import { OcCheckDetail } from "@/components/zakupy/oc-check/OcCheckDetail";
import { ocCheckHref, OcCheckList } from "@/components/zakupy/oc-check/OcCheckList";
import { OcCheckImportForm } from "@/components/zakupy/oc-check/OcCheckImportForm";
import { SupplierMailWorkspace } from "@/components/zakupy/supplier-mail/SupplierMailWorkspace";
import { RolWorkspace } from "@/components/zakupy/rol/RolWorkspace";
import { countRolNeedsAction, loadRolBatches, loadRolPrograms, type RolBatchView, type RolProgram } from "@/lib/rol/data";
import { recentRolPeriods, rolNeedsAction } from "@/lib/rol/view";
import { warsawNowParts } from "@/lib/time/warsaw";

export const metadata: Metadata = pageMetadataFor("assistant");
export const dynamic = "force-dynamic";

const OC_VIEW_COPY: Record<OcView, { label: string; hint: string; emptyTitle: string; emptyHint: string }> = {
  "do-ruchu": {
    label: "Do ruchu",
    hint: "Rozbieżności i sprawy do decyzji",
    emptyTitle: "Nic nie czeka na ruch",
    emptyHint: "Rozbieżności i potwierdzenia do decyzji pojawią się tutaj po kolejnej kontroli.",
  },
  zgodne: {
    label: "Zgodne",
    hint: "OC zgodne z ZD",
    emptyTitle: "Brak zgodnych potwierdzeń",
    emptyHint: "Zgodne OC trafiają tutaj jako informacja.",
  },
  wyjasnione: {
    label: "Wyjaśnione",
    hint: "Decyzje z ostatnich 30 dni",
    emptyTitle: "Brak wyjaśnionych spraw",
    emptyHint: "Pokazujemy sprawy wyjaśnione w ostatnich 30 dniach.",
  },
};

type Section = "poczta" | "oc" | "rol" | "raporty";

const SECTION_COPY: Record<Section, { label: string; description: string }> = {
  poczta: {
    label: "Poczta dostawców",
    description:
      "Maile od dostawców jako sprawy na tablicy: do zrobienia, w trakcie, czekam, faktury do wpisania do Subiekta i przedpłaty do przekazania do zapłaty. Nowe maile dociągają się z Gmaila po wejściu.",
  },
  oc: {
    label: "Kontrola OC",
    description: "Potwierdzenia zamówień porównane pozycja po pozycji z wysłanym ZD.",
  },
  rol: {
    label: "Zgłoszenia ROL",
    description:
      "Comiesięczne zamówienia ROL do Ivoclara: FS klientów ROL z poprzedniego miesiąca i pozycje Ivoclar do zgłoszenia z rabatem.",
  },
  raporty: {
    label: "Raporty",
    description: "Raporty rutyn w chmurze: poranny przegląd skrzynki i kontrola potwierdzeń.",
  },
};

function parseSection(raw: string | undefined): Section {
  return raw === "oc" || raw === "rol" || raw === "raporty" ? raw : "poczta";
}

async function loadRolSection(
  period: string
): Promise<{ programs: RolProgram[]; batches: RolBatchView[]; toReview: number; error: string | null }> {
  if (!hasDatabaseConfig()) return { programs: [], batches: [], toReview: 0, error: null };
  try {
    const [programs, batches] = await Promise.all([loadRolPrograms(), loadRolBatches(period)]);
    return { programs, batches, toReview: batches.filter((b) => rolNeedsAction(b.status)).length, error: null };
  } catch {
    return {
      programs: [],
      batches: [],
      toReview: 0,
      error: "Nie udało się wczytać zgłoszeń ROL. Sprawdź, czy migracja 204_rol_reports została uruchomiona.",
    };
  }
}

export default async function AsystentPage({
  searchParams,
}: {
  searchParams: Promise<{ widok?: string; sekcja?: string; sprawa?: string; miesiac?: string }>;
}) {
  const user = await requireOperations("read");
  // Raporty dotyczą skrzynki działu zakupów — jak Kreator ZD, tylko admin i zakupy.
  if (user.role !== "admin" && user.role !== "zakupy") notFound();

  const params = await searchParams;
  const section = parseSection(params.sekcja);
  const view = parseOcView(params.widok);
  const sprawa = typeof params.sprawa === "string" ? params.sprawa : null;
  const reports = assistantReports();

  let checks: OcCheck[] = [];
  let loadError: string | null = null;
  if (hasDatabaseConfig()) {
    try {
      checks = await loadOcChecks(createAdminClient());
    } catch {
      loadError = "Nie udało się wczytać spraw kontroli OC. Sprawdź, czy migracja 175_oc_checks została uruchomiona.";
    }
  }
  const groups = groupOcChecks(checks);
  const ocList = groups[view];
  const ocSelected = section === "oc" && sprawa ? (checks.find((c) => c.id === sprawa) ?? null) : null;

  // Poczta dostawców: lista z bazy od razu; nowe maile z Gmaila dociąga komponent po wejściu.
  const [mail, conn, signature, paymentForwardEmail] = await Promise.all([
    loadSupplierMailView().catch(() => null),
    getGmailConnection(user.id).catch(() => null),
    getEmailSignature(user.id).catch(() => ""),
    getPaymentForwardEmail(user.id).catch(() => ""),
  ]);
  const mailTodo = mail ? countNeedsAction(mail, user.id) : 0;

  // Zgłoszenia ROL: domyślnie poprzedni miesiąc (ten, który zgłaszamy teraz); bieżący na liście dla raportów tygodniowych.
  const todayKey = warsawNowParts().dateKey;
  const previousPeriods = recentRolPeriods(todayKey);
  const rolPeriods = [`${todayKey.slice(0, 8)}01`, ...previousPeriods];
  const rolPeriod = typeof params.miesiac === "string" && rolPeriods.includes(params.miesiac) ? params.miesiac : previousPeriods[0]!;
  const rol = await loadRolSection(rolPeriod);
  // Licznik zakładki to zawsze bieżące zgłoszenia (od poprzedniego miesiąca), nie przeglądany miesiąc.
  const rolToReview = hasDatabaseConfig() ? await countRolNeedsAction(todayKey).catch(() => rol.toReview) : 0;
  const sections: { id: Section; href: string; count: number }[] = [
    { id: "poczta", href: "/zakupy/asystent", count: mailTodo },
    {
      id: "oc",
      href: "/zakupy/asystent?sekcja=oc",
      count: groups["do-ruchu"].length,
    },
    { id: "rol", href: "/zakupy/asystent?sekcja=rol", count: rolToReview },
    { id: "raporty", href: "/zakupy/asystent?sekcja=raporty", count: 0 },
  ];

  return (
    <div data-assistant-viewport className="relative mx-auto flex w-full max-w-[min(100%,100rem)] flex-col gap-3 sm:gap-4">
      {/* Nagłówek i zakładki sekcji ciasno nad panelem pracy — panel zaczyna się jak najwyżej. */}
      <div>
        <PageHeader
          title="Asystent"
          hint={SECTION_COPY[section].description}
          hintAriaLabel="O tej sekcji"
          className="!mb-3"
          actions={
            // Osobna aplikacja działu (braki, uszkodzenia, zły towar) — zwykły <a>, bo wychodzi poza OnTime.
            <a
              href={SUPPLIER_CASES_APP_URL}
              target="_blank"
              rel="noopener"
              title="Braki, uszkodzenia i zły towar od dostawców — osobna aplikacja działu, otwiera się w nowej karcie"
              className={buttonClass("secondary", "md", "min-h-11 sm:min-h-9")}
            >
              Sprawy z dostawcami
              <IconExternalLink size={16} className="text-slate-400" />
              <span className="sr-only">(otwiera się w nowej karcie)</span>
            </a>
          }
        />
        <SectionTabNav
          embedded
          activeTab={section}
          ariaLabel="Sekcje Asystenta"
          tabs={sections.map((s) => ({
            id: s.id,
            label: SECTION_COPY[s.id].label,
            hint: SECTION_COPY[s.id].description,
            href: s.href,
            badgeCount: s.count,
          }))}
        />
      </div>

      <section
        aria-label={SECTION_COPY[section].label}
        className="flex min-h-0 flex-col overflow-hidden rounded-[var(--radius-panel)] border border-slate-200 bg-[var(--card)] shadow-[var(--shadow-card-elevated)] lg:flex-1"
      >
        {section === "poczta" ? (
          mail ? (
            <SupplierMailWorkspace
              initialView={mail}
              initialMe={conn?.email ?? null}
              initialMeId={user.id}
              initialCanReply={Boolean(conn)}
              initialSignature={signature}
              initialPaymentForwardEmail={paymentForwardEmail}
              initialSelectedKey={sprawa}
              initialAiAvailable={isCustomsAiConfigured()}
            />
          ) : (
            <div className="p-4 sm:p-6">
              <Alert tone="error">
                Nie udało się wczytać poczty dostawców. Sprawdź, czy migracje 178_supplier_mail i 183_mail_board zostały uruchomione.
              </Alert>
            </div>
          )
        ) : null}

        {section === "oc" ? (
          <div className={workspaceGridClass}>
            <nav aria-label="Widok spraw kontroli OC" className={railClass}>
              <p className={cn(railGroupLabelClass, "hidden 2xl:block")}>Sprawy</p>
              <div
                role="tablist"
                aria-label="Widok spraw kontroli OC"
                className={railTabsClass}
              >
                {OC_VIEWS.map((v) => {
                  const active = v === view;
                  return (
                    <Link
                      key={v}
                      href={ocCheckHref(v)}
                      role="tab"
                      aria-selected={active}
                      title={OC_VIEW_COPY[v].hint}
                      className={railItemClass(active)}
                    >
                      {OC_VIEW_COPY[v].label}
                      <RailCount value={groups[v].length} tone={v === "do-ruchu" ? "attention" : "neutral"} />
                    </Link>
                  );
                })}
              </div>
            </nav>

            <div className={cn(listColumnClass, ocSelected ? "hidden lg:block" : "block")}>
              {loadError ? (
                <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
                  {loadError}
                </p>
              ) : null}
              {ocList.length > 0 ? (
                <OcCheckList checks={ocList} view={view} selectedId={ocSelected?.id ?? null} />
              ) : (
                <DetailEmpty
                  icon={<IconClipboardList size={22} />}
                  title={OC_VIEW_COPY[view].emptyTitle}
                  hint={OC_VIEW_COPY[view].emptyHint}
                  className="min-h-[14rem]"
                />
              )}
            </div>

            {/* Bez wybranej sprawy kolumna jest też na telefonie — inaczej import i opis rutyny były tam nieosiągalne. */}
            <div className="flex min-h-0 flex-col lg:overflow-y-auto">
              {ocSelected ? (
                <OcCheckDetail check={ocSelected} backHref={ocCheckHref(view)} />
              ) : (
                <>
                  {ocList.length ? (
                    <DetailEmpty
                      icon={<IconClipboardList size={22} />}
                      title="Wybierz sprawę z listy"
                      hint="Zobaczysz, które pozycje różnią się od ZD, i oznaczysz sprawę jako wyjaśnioną."
                      className="hidden flex-1 lg:flex"
                    />
                  ) : (
                    <div className="px-4 py-4 text-sm leading-relaxed text-slate-600 sm:px-5 lg:flex-1 lg:py-5">
                      Rutyna porównuje potwierdzenia z ZD w dni robocze o 9:07, 11:07, 13:07 i 15:07. Sprawy do decyzji trafiają do „Do
                      ruchu”, zgodne potwierdzenia do „Zgodne”.
                    </div>
                  )}
                  <div className="shrink-0 border-t border-slate-200 px-4 py-3 sm:px-5">
                    <details className="group">
                      <summary className="cursor-pointer list-none text-sm font-medium text-slate-700 transition-colors hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                        <IconChevronRight
                          size={14}
                          aria-hidden
                          className="mr-1 inline-block text-slate-400 transition-transform group-open:rotate-90"
                        />
                        Import wyników kontroli
                      </summary>
                      <p className="mt-2 mb-3 text-sm leading-relaxed text-slate-600">
                        Do czasu odczytu Gmaila w OnTime wyniki z rutyny wklejasz tutaj. Ponowny import tej samej sprawy aktualizuje
                        porównanie, ale nie zmienia decyzji „Wyjaśnione”.
                      </p>
                      <OcCheckImportForm />
                    </details>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}

        {section === "rol" ? (
          <RolWorkspace
            period={rolPeriod}
            periods={rolPeriods}
            programs={rol.programs}
            batches={rol.batches}
            loadError={rol.error}
          />
        ) : null}

        {section === "raporty" ? (
          <div className="min-h-0 lg:overflow-y-auto">
            {/* Wiersze w panelu, nie karty w karcie: tytuł i opis po lewej, akcja po prawej (na telefonie pod spodem). */}
            <ul className="divide-y divide-slate-100">
              {reports.map((report) => (
                <li
                  key={report.key}
                  className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-8 sm:px-6 sm:py-5"
                >
                  <div className="max-w-2xl space-y-1">
                    <h2 className="text-base font-semibold tracking-tight text-slate-900">{report.title}</h2>
                    <p className="text-sm leading-relaxed text-slate-600">{report.description}</p>
                    <p className="flex items-center gap-1.5 pt-0.5 text-xs text-slate-500 tabular-nums">
                      <IconClock size={14} aria-hidden className="text-slate-400" />
                      {report.schedule}
                    </p>
                  </div>
                  <div className="shrink-0 sm:max-w-xs sm:pt-0.5">
                    {report.url ? (
                      <a
                        href={report.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          buttonPrimaryClass,
                          "inline-flex min-h-10 items-center rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1",
                        )}
                      >
                        Otwórz raport
                      </a>
                    ) : (
                      <p className="text-sm text-slate-500">
                        Link nie jest skonfigurowany. Ustaw <code className="font-mono text-xs">{report.envVar}</code> w .env serwera.
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  );
}
