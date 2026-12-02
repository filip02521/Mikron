import { AppBrandMark } from "@/components/ui/AppBrandMark";
import { ONTIME_APP_NAME, ONTIME_COMPANY, ONTIME_TAGLINE } from "@/lib/ui/ontime-brand";
import { cn } from "@/lib/cn";

/** Zdjęcie magazynu (wygenerowane lokalnie, Z-Image + SeedVR2) — panel boczny i pas na telefonie. */
const AUTH_PHOTO_STYLE = { backgroundImage: "url(/auth/magazyn.webp)" } as const;

/** Logo poziome (znak + nazwa) na ciemnym zdjęciu. */
function AuthPhotoBrand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="relative flex items-center gap-3.5">
      <AppBrandMark size={compact ? "md" : "lg"} variant="dark" className="ring-1 ring-card/20" />
      <div className="min-w-0">
        <p className="text-xs font-semibold text-indigo-100/85">{ONTIME_COMPANY}</p>
        <p
          className={cn(
            "font-semibold leading-none tracking-tight text-white",
            compact ? "text-xl" : "text-4xl xl:text-[2.75rem]"
          )}
          aria-label={ONTIME_APP_NAME}
        >
          <span>On</span>
          <span className="text-indigo-200">Time</span>
        </p>
      </div>
    </div>
  );
}

export function AuthScreenLayout({
  title,
  subtitle,
  headerAction,
  footer,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  /** Link pod podtytułem, np. „To nie Ty? Wybierz inne konto”. */
  headerAction?: React.ReactNode;
  /** Treść pod kartą, np. kto zakłada konta. */
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("theme-light flex min-h-dvh w-full max-w-full overflow-x-hidden", className)}>
      <aside className="relative hidden overflow-hidden bg-indigo-950 lg:flex lg:w-[min(44%,36rem)] lg:shrink-0 lg:flex-col lg:px-12 lg:py-14">
        <div className="pointer-events-none absolute inset-0 bg-cover bg-center" style={AUTH_PHOTO_STYLE} aria-hidden />
        <div
          className="pointer-events-none absolute inset-0 bg-linear-to-b from-indigo-950/90 via-indigo-950/0 via-55% to-indigo-950/40"
          aria-hidden
        />
        <AuthPhotoBrand />
        <p className="relative mt-3.5 text-[0.9375rem] font-medium text-white/90">{ONTIME_TAGLINE}</p>
        <p className="relative mt-auto text-xs text-white/75">
          {ONTIME_COMPANY} · system dostaw i zakupów
        </p>
      </aside>

      <main className="relative isolate flex min-h-0 min-w-0 w-full max-w-full flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-x-none overscroll-y-contain bg-slate-50 scroll-smooth [scroll-padding-bottom:max(1rem,env(safe-area-inset-bottom))]">
        <div className="relative h-44 shrink-0 overflow-hidden bg-indigo-950 lg:hidden">
          <div
            className="pointer-events-none absolute inset-0 bg-cover bg-[center_58%]"
            style={AUTH_PHOTO_STYLE}
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 bg-linear-to-b from-indigo-950/15 to-indigo-950/85"
            aria-hidden
          />
          <div className="absolute inset-x-4 bottom-4 sm:inset-x-6">
            <AuthPhotoBrand compact />
          </div>
        </div>

        <div
          className={cn(
            // Bardzo szeroki ekran: formularz bliżej panelu, nie w środku pustej połowy.
            "relative mx-auto flex w-full min-w-0 max-w-md flex-1 flex-col 2xl:ml-[14%] 2xl:mr-auto",
            "px-4 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8"
          )}
        >
          <div className="auth-enter relative w-full min-h-0 min-w-0 max-w-full lg:my-auto">
            <header className="mb-4 text-center sm:mb-5 lg:mb-8">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl lg:text-2xl">
                {title}
              </h1>
              {subtitle ? (
                <p className="mx-auto mt-2 max-w-[28rem] text-sm leading-relaxed text-slate-500">
                  {subtitle}
                </p>
              ) : null}
              {headerAction ? <div className="mt-1 flex justify-center">{headerAction}</div> : null}
            </header>

            <div className="auth-card-enter min-h-0 min-w-0 max-w-full rounded-[var(--radius-panel)] border border-slate-200 bg-card p-4 shadow-[var(--shadow-card-elevated)] sm:p-6">
              {children}
            </div>

            {footer ? (
              <div className="mt-4 text-center text-[0.8125rem] text-slate-600">{footer}</div>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
