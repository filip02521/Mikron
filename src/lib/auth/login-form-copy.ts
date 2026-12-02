export type LoginSubtitleMode = "quick" | "picker" | "manual" | "reset";

export const LOGIN_SUBTITLE_QUICK = "Podaj hasło, żeby wejść do OnTime.";
export const LOGIN_OTHER_ACCOUNT_LABEL = "To nie Ty? Wybierz inne konto";
export const LOGIN_NO_ACCOUNT_HINT = "Nie masz konta? Zakłada je administrator OnTime.";
export const LOGIN_SUBTITLE_PICKER = "Wybierz swoje konto firmowe i podaj hasło.";
export const LOGIN_SUBTITLE_MANUAL = "Podaj adres e-mail firmowy i hasło.";
export const LOGIN_SUBTITLE_RESET = "Wpisz 6-cyfrowy kod wysłany na adres powiązany z kontem.";

export const LOGIN_RESET_LINK_LABEL = "Reset hasła";
export const LOGIN_RESET_LINK_SENDING = "Wysyłanie kodu…";
export const LOGIN_RESET_LINK_HINT = "Kod wyślemy na adres powiązany z kontem.";

export function loginSubtitleForMode(mode: LoginSubtitleMode): string {
  switch (mode) {
    case "quick":
      return LOGIN_SUBTITLE_QUICK;
    case "manual":
      return LOGIN_SUBTITLE_MANUAL;
    case "reset":
      return LOGIN_SUBTITLE_RESET;
    default:
      return LOGIN_SUBTITLE_PICKER;
  }
}

/** Przy zapamiętanym koncie nagłówkiem jest powitanie — jeden nagłówek na ekranie. */
export function loginTitleForMode(mode: LoginSubtitleMode, displayName?: string | null): string {
  if (mode === "reset") return "Reset hasła";
  if (mode === "quick" && displayName) return `Cześć, ${displayName}`;
  return "Zaloguj się";
}
