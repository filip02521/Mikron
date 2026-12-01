import { escapeHtml } from "@/lib/security/escape-html";
import {
  emailCodeBlock,
  emailDocument,
  emailNote,
  emailStrong,
} from "@/lib/email/sales-email-layout";
import { polishPlural } from "@/lib/email/polish-plural";
import { ONTIME_APP_NAME } from "@/lib/ui/ontime-brand";

export function renderPasswordResetOtpEmail(params: {
  recipientName: string;
  code: string;
  validMinutes: number;
}): { subject: string; html: string } {
  const name = params.recipientName.trim().split(/\s+/)[0] ?? "";
  const minutes = polishPlural(params.validMinutes, "minutę", "minuty", "minut");
  const hello = name ? `Cześć ${escapeHtml(name)}, ` : "";
  const intro = `${hello}${name ? "ktoś" : "Ktoś"} poprosił o zmianę hasła do Twojego konta ${escapeHtml(ONTIME_APP_NAME)}. Kod działa przez <strong>${escapeHtml(minutes)}</strong>.`;

  const bodyHtml = [
    emailCodeBlock(params.code),
    emailNote(
      `${emailStrong("Nie prosiłeś/aś o zmianę?")} Zignoruj tę wiadomość - hasło zostanie bez zmian. Nikomu nie podawaj tego kodu, także nikomu z Mikranu.`
    ),
  ].join("");

  return {
    subject: `${params.code} - kod do zmiany hasła w ${ONTIME_APP_NAME}`,
    html: emailDocument({
      preheader: `Twój kod: ${params.code}. Działa przez ${minutes}.`,
      status: {
        tone: "info",
        glyph: "#",
        icon: "haslo",
        eyebrow: "Reset hasła",
        headline: "Twój kod do zmiany hasła",
      },
      introHtml: intro,
      steps: [
        `Wróć do ekranu logowania ${escapeHtml(ONTIME_APP_NAME)}, na którym prosiłeś/aś o kod.`,
        "Wpisz kod poniżej i ustaw nowe hasło.",
      ],
      bodyHtml,
      footerReason: `Dostajesz ten e-mail, bo na ten adres poproszono o reset hasła w ${ONTIME_APP_NAME}.`,
    }),
  };
}
