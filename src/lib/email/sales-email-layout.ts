import { emailIconCid, type EmailIcon } from "@/lib/email/email-icons";
import { escapeHtml } from "@/lib/security/escape-html";
import {
  ONTIME_APP_NAME,
  ONTIME_COMPANY,
  ONTIME_LOGO_MONOGRAM,
  ONTIME_TAGLINE_SHORT,
} from "@/lib/ui/ontime-brand";

/**
 * Szkielet maili systemowych OnTime.
 *
 * Każdy mail odpowiada na trzy pytania w tej kolejności:
 * 1. Co się stało — pasek w kolorze rodzaju, znak, etykieta i nagłówek.
 * 2. Co mam zrobić — ramka „Co teraz zrobić” z krokami i przyciskiem.
 * 3. Których pozycji to dotyczy — karty ze szczegółami.
 *
 * Klienci poczty (Outlook, Gmail) nie znają CSS variables ani flexa: tabele, style inline,
 * kolory wprost z palety DESIGN.md.
 */

/** Paleta z DESIGN.md (light). */
export const EMAIL_THEME = {
  canvas: "#f3f5f7",
  card: "#ffffff",
  well: "#f6f7f9",
  line: "#e1e4e9",
  lineSoft: "#eef0f3",
  graphite: "#151920",
  graphiteSoft: "#363c46",
  inkSecondary: "#4a515c",
  inkMuted: "#626a76",
  petrol: "#0f7380",
  petrolPressed: "#0f4b53",
  petrolMist: "#edf7f8",
} as const;

/**
 * Ton = znaczenie maila. Zielony: coś czeka na Ciebie. Bursztyn: tylko część.
 * Czerwony: prośba nie zostanie zrealizowana. Petrol: informacja / wiadomość.
 */
export type EmailTone = "success" | "attention" | "danger" | "info";

export const EMAIL_TONES: Record<
  EmailTone,
  { accent: string; ink: string; surface: string; border: string }
> = {
  success: { accent: "#059669", ink: "#065f46", surface: "#ecfdf5", border: "#a7f3d0" },
  attention: { accent: "#d97706", ink: "#78350f", surface: "#fffbeb", border: "#fde68a" },
  danger: { accent: "#dc2626", ink: "#b91c1c", surface: "#fef2f2", border: "#fecaca" },
  info: { accent: "#0f7380", ink: "#0f4b53", surface: "#edf7f8", border: "#aadbe0" },
};

const FONT_STACK =
  "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,'Helvetica Neue',Arial,sans-serif";
const MONO_STACK = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/** Wymusza tekstowy (nie emoji) wariant znaku na iOS/macOS. */
const TEXT_PRESENTATION = "︎";

export type EmailStatus = {
  tone: EmailTone;
  /** Jeden znak w kółku — rozpoznawalny bez czytania (✓, ◐, i, ✕, ✎, ↩). Gdy jest `icon`, nie jest rysowany. */
  glyph: string;
  /** Ilustracja rodzaju maila (obrazek inline) zamiast znaku w kółku. */
  icon?: EmailIcon;
  /** Rodzaj powiadomienia — krótko, wersalikami w mailu („Do odbioru”). */
  eyebrow: string;
  /** Co się stało — pełne zdanie. */
  headline: string;
};

export type EmailCta = { href: string; label: string };

export type EmailDocumentParams = {
  /** Tekst podglądu w skrzynce (obok tematu). */
  preheader: string;
  status: EmailStatus;
  /** Akapit pod nagłówkiem — gotowy HTML (wartości escapowane przez wywołującego). */
  introHtml: string;
  /** Kroki „Co teraz zrobić” — gotowy HTML; pusta lista = brak ramki. */
  steps?: string[];
  stepsTitle?: string;
  cta?: EmailCta;
  /** Szczegóły pod przyciskiem (karty pozycji, kod, wiadomość). */
  bodyHtml?: string;
  /** Drugi przycisk pod długą listą pozycji. */
  repeatCtaAfterBody?: boolean;
  /** Dlaczego ta osoba dostaje mail. */
  footerReason: string;
  /** Dodatkowe zdanie w stopce (gotowy HTML), np. gdzie zadać pytanie. */
  footerHelpHtml?: string;
};

function hiddenPreheader(text: string): string {
  // Wypełniacz odsuwa resztę treści maila od podglądu w skrzynce.
  const filler = "&#847;&zwnj;&nbsp;".repeat(60);
  return `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(text)}${filler}</div>`;
}

function brandRow(): string {
  return `<tr>
  <td style="padding:0 4px 14px;">
    <table role="presentation" cellpadding="0" cellspacing="0">
      <tr>
        <td width="28" height="28" bgcolor="${EMAIL_THEME.petrol}" style="width:28px;height:28px;border-radius:7px;background-color:${EMAIL_THEME.petrol};text-align:center;font-family:${FONT_STACK};font-size:11px;font-weight:700;line-height:28px;color:#ffffff;letter-spacing:0.04em;">${escapeHtml(ONTIME_LOGO_MONOGRAM)}</td>
        <td style="padding-left:10px;font-family:${FONT_STACK};font-size:15px;font-weight:700;color:${EMAIL_THEME.graphite};letter-spacing:-0.01em;">${escapeHtml(ONTIME_APP_NAME)}<span style="font-weight:400;color:${EMAIL_THEME.inkMuted};"> · ${escapeHtml(ONTIME_COMPANY)}</span></td>
      </tr>
    </table>
  </td>
</tr>`;
}

const ICON_SIZE = 64;

function statusMark(status: EmailStatus): string {
  const tone = EMAIL_TONES[status.tone];
  if (status.icon) {
    return `<td width="${ICON_SIZE}" valign="middle" style="width:${ICON_SIZE}px;"><img src="cid:${emailIconCid(status.icon)}" width="${ICON_SIZE}" height="${ICON_SIZE}" alt="" style="display:block;width:${ICON_SIZE}px;height:${ICON_SIZE}px;border:0;outline:none;text-decoration:none;" /></td>`;
  }
  return `<td width="36" height="36" bgcolor="${tone.accent}" style="width:36px;height:36px;border-radius:999px;background-color:${tone.accent};text-align:center;font-family:${FONT_STACK};font-size:18px;font-weight:700;line-height:36px;color:#ffffff;">${escapeHtml(status.glyph)}${TEXT_PRESENTATION}</td>`;
}

function statusBlock(status: EmailStatus, introHtml: string): string {
  const tone = EMAIL_TONES[status.tone];
  return `<tr>
  <td class="ot-px" style="padding:${status.icon ? 22 : 26}px 32px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0">
      <tr>
        ${statusMark(status)}
        <td style="padding-left:${status.icon ? 14 : 12}px;font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${tone.ink};">${escapeHtml(status.eyebrow)}</td>
      </tr>
    </table>
    <h1 class="ot-headline" style="margin:18px 0 0;font-family:${FONT_STACK};font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.015em;color:${EMAIL_THEME.graphite};">${escapeHtml(status.headline)}</h1>
    <p style="margin:10px 0 0;font-family:${FONT_STACK};font-size:15px;line-height:1.55;color:${EMAIL_THEME.inkSecondary};">${introHtml}</p>
  </td>
</tr>`;
}

function stepsBlock(tone: EmailTone, title: string, steps: string[]): string {
  const t = EMAIL_TONES[tone];
  const rows = steps
    .map(
      (step, i) => `<tr>
        <td width="30" valign="top" style="padding:${i === 0 ? "0" : "10px"} 0 0;">
          <div style="width:22px;height:22px;border-radius:999px;background-color:${t.accent};text-align:center;font-family:${FONT_STACK};font-size:12px;font-weight:700;line-height:22px;color:#ffffff;">${i + 1}</div>
        </td>
        <td valign="top" style="padding:${i === 0 ? "1px" : "11px"} 0 0;font-family:${FONT_STACK};font-size:15px;line-height:1.45;color:${EMAIL_THEME.graphite};">${step}</td>
      </tr>`
    )
    .join("");
  return `<tr>
  <td class="ot-px" style="padding:22px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${t.surface};border:1px solid ${t.border};border-radius:8px;">
      <tr>
        <td style="padding:16px 18px 18px;">
          <div style="margin:0 0 12px;font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${t.ink};">${escapeHtml(title)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
}

export function emailButton(href: string, label: string): string {
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label);
  // Bez target=_blank — w klientach poczty _blank + rewrite linków często kończy się about:blank.
  return `<table role="presentation" cellpadding="0" cellspacing="0" class="ot-btn">
    <tr>
      <td bgcolor="${EMAIL_THEME.petrol}" style="border-radius:6px;background-color:${EMAIL_THEME.petrol};">
        <a href="${safeHref}" style="display:inline-block;padding:13px 24px;font-family:${FONT_STACK};font-size:15px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:6px;">${safeLabel} &rarr;</a>
      </td>
    </tr>
  </table>`;
}

function ctaRow(cta: EmailCta, top: number): string {
  return `<tr>
  <td class="ot-px" style="padding:${top}px 32px 0;">${emailButton(cta.href, cta.label)}</td>
</tr>`;
}

function footer(reason: string, helpHtml?: string): string {
  const help = helpHtml ? ` ${helpHtml}` : "";
  return `<tr>
  <td style="padding:20px 16px 0;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${EMAIL_THEME.inkMuted};text-align:center;">
    ${escapeHtml(reason)}<br />
    To wiadomość automatyczna - odpowiedź na nią do nikogo nie trafi.${help}
    <div style="margin-top:12px;color:${EMAIL_THEME.inkSecondary};"><strong style="color:${EMAIL_THEME.graphiteSoft};">${escapeHtml(ONTIME_APP_NAME)}</strong> · ${escapeHtml(ONTIME_COMPANY)} · ${escapeHtml(ONTIME_TAGLINE_SHORT)}</div>
  </td>
</tr>`;
}

export function emailDocument(params: EmailDocumentParams): string {
  const tone = EMAIL_TONES[params.status.tone];
  const title = escapeHtml(params.status.headline);
  const steps = params.steps?.filter(Boolean) ?? [];
  const body = params.bodyHtml?.trim() ?? "";

  const rows = [
    `<tr><td height="4" bgcolor="${tone.accent}" style="height:4px;background-color:${tone.accent};border-radius:10px 10px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>`,
    statusBlock(params.status, params.introHtml),
    steps.length
      ? stepsBlock(params.status.tone, params.stepsTitle ?? "Co teraz zrobić", steps)
      : "",
    params.cta ? ctaRow(params.cta, 22) : "",
    body
      ? `<tr><td class="ot-px" style="padding:28px 32px 0;">${body}</td></tr>`
      : "",
    params.cta && params.repeatCtaAfterBody ? ctaRow(params.cta, 8) : "",
    `<tr><td style="height:30px;font-size:0;line-height:0;">&nbsp;</td></tr>`,
  ].join("");

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light only" />
  <title>${title}</title>
  <style>
    @media only screen and (max-width: 620px) {
      .ot-outer { padding: 16px 8px !important; }
      .ot-px { padding-left: 20px !important; padding-right: 20px !important; }
      .ot-headline { font-size: 21px !important; }
      .ot-btn, .ot-btn td, .ot-btn a { display: block !important; width: 100% !important; text-align: center !important; box-sizing: border-box; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_THEME.canvas};-webkit-text-size-adjust:100%;">
  ${hiddenPreheader(params.preheader)}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${EMAIL_THEME.canvas}" style="background-color:${EMAIL_THEME.canvas};">
    <tr>
      <td align="center" class="ot-outer" style="padding:28px 12px 36px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
          ${brandRow()}
          <tr>
            <td>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${EMAIL_THEME.card}" style="background-color:${EMAIL_THEME.card};border:1px solid ${EMAIL_THEME.line};border-radius:10px;">
                ${rows}
              </table>
            </td>
          </tr>
          ${footer(params.footerReason, params.footerHelpHtml)}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Nagłówek sekcji szczegółów: „Szczegóły · 3 pozycje”. */
export function emailSectionHeading(label: string, meta?: string): string {
  const metaHtml = meta
    ? `<span style="font-weight:400;letter-spacing:0;text-transform:none;color:${EMAIL_THEME.inkMuted};"> · ${escapeHtml(meta)}</span>`
    : "";
  return `<div style="margin:0 0 12px;padding-top:20px;border-top:1px solid ${EMAIL_THEME.lineSoft};font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${EMAIL_THEME.inkSecondary};">${escapeHtml(label)}${metaHtml}</div>`;
}

export function emailChip(label: string, tone: EmailTone): string {
  const t = EMAIL_TONES[tone];
  return `<span style="display:inline-block;padding:3px 10px;border-radius:999px;border:1px solid ${t.border};background-color:${t.surface};font-family:${FONT_STACK};font-size:12px;font-weight:600;line-height:1.4;color:${t.ink};">${escapeHtml(label)}</span>`;
}

/** Pasek „dostarczono X z Y” — tabela, bo Outlook nie zna szerokości procentowej na div. */
export function emailProgress(params: {
  label: string;
  done: number;
  total: number;
  tone: EmailTone;
}): string {
  const t = EMAIL_TONES[params.tone];
  const ratio = params.total > 0 ? params.done / params.total : 0;
  const pct = Math.min(100, Math.max(4, Math.round(ratio * 100)));
  const rest =
    pct < 100
      ? `<td bgcolor="${EMAIL_THEME.lineSoft}" style="background-color:${EMAIL_THEME.lineSoft};font-size:0;line-height:0;">&nbsp;</td>`
      : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">
    <tr><td style="padding:0 0 6px;font-family:${FONT_STACK};font-size:13px;color:${EMAIL_THEME.inkSecondary};">${escapeHtml(params.label)}</td></tr>
    <tr>
      <td>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;">
          <tr>
            <td width="${pct}%" height="8" bgcolor="${t.accent}" style="height:8px;background-color:${t.accent};border-radius:999px 0 0 999px;font-size:0;line-height:0;">&nbsp;</td>
            ${rest}
          </tr>
        </table>
      </td>
    </tr>
  </table>`;
}

function escapeMultiline(text: string): string {
  return escapeHtml(text.trim()).replace(/\r\n|\r|\n/g, "<br />");
}

/**
 * Wiadomość od człowieka (powód anulowania, uwagi, odpowiedź na Tablicy) — z kreską
 * po lewej, jak cytat. `emphasis` dla treści, o którą chodzi w mailu.
 */
export function emailMessageBlock(params: {
  label: string;
  text: string;
  tone?: EmailTone;
  emphasis?: boolean;
}): string {
  const body = escapeMultiline(params.text);
  if (!body) return "";
  const t = EMAIL_TONES[params.tone ?? "info"];
  const emphasis = params.emphasis ?? true;
  const bg = emphasis ? t.surface : EMAIL_THEME.well;
  const bar = emphasis ? t.accent : EMAIL_THEME.line;
  const labelColor = emphasis ? t.ink : EMAIL_THEME.inkMuted;
  const textStyle = emphasis
    ? `font-size:15px;color:${EMAIL_THEME.graphite};`
    : `font-size:14px;color:${EMAIL_THEME.inkSecondary};`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">
    <tr>
      <td width="3" bgcolor="${bar}" style="width:3px;background-color:${bar};border-radius:3px 0 0 3px;font-size:0;line-height:0;">&nbsp;</td>
      <td bgcolor="${bg}" style="padding:12px 14px;background-color:${bg};border-radius:0 6px 6px 0;">
        <div style="margin:0 0 4px;font-family:${FONT_STACK};font-size:12px;font-weight:700;letter-spacing:0.04em;color:${labelColor};">${escapeHtml(params.label)}</div>
        <div style="font-family:${FONT_STACK};line-height:1.55;word-break:break-word;${textStyle}">${body}</div>
      </td>
    </tr>
  </table>`;
}

export type EmailItemCardParams = {
  chip?: { label: string; tone: EmailTone };
  /** „Pozycja 2 z 5” — tylko przy kilku pozycjach. */
  position?: string;
  /** Nazwa produktu — najważniejsza linia karty. */
  title: string;
  /** Symbol produktu (monospace). */
  code?: string | null;
  /** Pary etykieta / wartość — zwykły tekst. */
  rows: [string, string][];
  /** Dodatkowy HTML pod tabelą (pasek postępu, wiadomość). */
  afterRowsHtml?: string;
};

export function emailItemCard(params: EmailItemCardParams): string {
  const head =
    params.chip || params.position
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;">
          <tr>
            <td>${params.chip ? emailChip(params.chip.label, params.chip.tone) : ""}</td>
            <td align="right" style="font-family:${FONT_STACK};font-size:12px;color:${EMAIL_THEME.inkMuted};white-space:nowrap;">${params.position ? escapeHtml(params.position) : ""}</td>
          </tr>
        </table>`
      : "";
  const code = params.code?.trim()
    ? `<div style="margin-top:3px;font-family:${MONO_STACK};font-size:13px;color:${EMAIL_THEME.inkMuted};word-break:break-all;">${escapeHtml(params.code.trim())}</div>`
    : "";
  const rows = params.rows
    .filter(([, value]) => value.trim())
    .map(
      ([label, value]) => `<tr>
        <td width="92" valign="top" style="width:92px;padding:8px 12px 0 0;font-family:${FONT_STACK};font-size:13px;color:${EMAIL_THEME.inkMuted};">${escapeHtml(label)}</td>
        <td valign="top" style="padding:8px 0 0;font-family:${FONT_STACK};font-size:14px;line-height:1.45;color:${EMAIL_THEME.graphite};word-break:break-word;">${escapeHtml(value)}</td>
      </tr>`
    )
    .join("");
  const rowsTable = rows
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid ${EMAIL_THEME.lineSoft};">${rows}</table>`
    : "";

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;border:1px solid ${EMAIL_THEME.line};border-radius:8px;background-color:${EMAIL_THEME.card};">
    <tr>
      <td style="padding:16px 18px;">
        ${head}
        <div style="font-family:${FONT_STACK};font-size:16px;font-weight:600;line-height:1.35;color:${EMAIL_THEME.graphite};word-break:break-word;">${escapeHtml(params.title)}</div>
        ${code}
        ${rowsTable}
        ${params.afterRowsHtml ?? ""}
      </td>
    </tr>
  </table>`;
}

/** Duży kod (reset hasła) — monospace, z odstępami między cyframi. */
export function emailCodeBlock(code: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" bgcolor="${EMAIL_THEME.well}" style="padding:22px 12px;background-color:${EMAIL_THEME.well};border:1px solid ${EMAIL_THEME.line};border-radius:8px;">
        <div style="font-family:${MONO_STACK};font-size:34px;font-weight:700;letter-spacing:0.3em;color:${EMAIL_THEME.graphite};">${escapeHtml(code)}</div>
      </td>
    </tr>
  </table>`;
}

/** Zwykły akapit pod szczegółami — gotowy HTML. */
export function emailNote(html: string): string {
  return `<p style="margin:16px 0 0;font-family:${FONT_STACK};font-size:14px;line-height:1.55;color:${EMAIL_THEME.inkSecondary};">${html}</p>`;
}

/** Pogrubienie w treści w kolorze grafitu. */
export function emailStrong(text: string): string {
  return `<strong style="color:${EMAIL_THEME.graphite};">${escapeHtml(text)}</strong>`;
}

/** Link w treści (stopka, akapit). */
export function emailLink(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="color:${EMAIL_THEME.petrol};font-weight:600;text-decoration:underline;">${escapeHtml(label)}</a>`;
}
