/** Trasy bez ciężkiego AppShell (sidebar, badge’e, metryki). */
export const AUTH_LAYOUT_PATHS = [
  "/login",
  "/setup",
  "/ustaw-haslo",
  "/auth/entering",
] as const;

/** Strony dla osób bez konta (ankieta przez link) — ten sam lekki układ, bez menu i przekierowań do logowania. */
export const PUBLIC_LAYOUT_PREFIXES = ["/ankieta/"] as const;

export function isAuthLayoutPath(pathname: string): boolean {
  return (
    (AUTH_LAYOUT_PATHS as readonly string[]).includes(pathname) ||
    PUBLIC_LAYOUT_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}
