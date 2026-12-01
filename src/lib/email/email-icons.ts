/**
 * Ilustracje rodzajów maili (public/email-icons/*.png, 144×144, wyświetlane 64×64).
 *
 * W wysłanym mailu obrazek jest załącznikiem inline (`cid:`), więc nie zależy od tego,
 * czy serwer OnTime jest dostępny z internetu, i większość klientów pokazuje go bez
 * pytania o „pobieranie obrazów”. Podgląd w panelu admina podmienia `cid:` na plik z /public.
 */
export const EMAIL_ICONS = [
  "dostawa",
  "czesciowa",
  "zeby",
  "informacja",
  "anulowano",
  "uwagi",
  "tablica",
  "haslo",
] as const;

export type EmailIcon = (typeof EMAIL_ICONS)[number];

const CID_PREFIX = "ontime-ikona-";
const CID_PATTERN = new RegExp(`cid:${CID_PREFIX}([a-z]+)`, "g");

export function emailIconCid(icon: EmailIcon): string {
  return `${CID_PREFIX}${icon}`;
}

export function emailIconFileName(icon: EmailIcon): string {
  return `${icon}.png`;
}

/** Ścieżka w /public — do podglądu w przeglądarce. */
export function emailIconPublicPath(icon: EmailIcon): string {
  return `/email-icons/${emailIconFileName(icon)}`;
}

function isEmailIcon(value: string): value is EmailIcon {
  return (EMAIL_ICONS as readonly string[]).includes(value);
}

/** Ikony użyte w HTML maila (bez powtórzeń, w kolejności wystąpienia). */
export function emailIconsUsedIn(html: string): EmailIcon[] {
  const found = new Set<EmailIcon>();
  for (const match of html.matchAll(CID_PATTERN)) {
    if (isEmailIcon(match[1]!)) found.add(match[1]);
  }
  return [...found];
}

/** Podmienia `cid:ontime-ikona-X` na adres obrazka (podgląd poza klientem poczty). */
export function replaceEmailIconCids(html: string, toUrl: (icon: EmailIcon) => string): string {
  return html.replace(CID_PATTERN, (whole, name: string) =>
    isEmailIcon(name) ? toUrl(name) : whole
  );
}
