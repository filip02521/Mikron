import {
  PROCUREMENT_TEAM_LABEL,
  PROCUREMENT_TEAM_LABEL_GENITIVE,
  PROCUREMENT_TEAM_LABEL_TITLE,
} from "@/lib/orders/procurement-copy";
import { getAppUrl } from "@/lib/env/app-config";
import { orderUnit, orderUnitGenitive } from "@/lib/orders/individual";
import { salesBoardQuestionHref } from "@/lib/data/department-board-shared";
import { MOJE_FOCUS_ORDERS_PARAM } from "@/lib/orders/moje-order-focus";
import {
  MOJE_COPY_AVAILABILITY_ACK_BUTTON,
  MOJE_COPY_DISMISS_ACK_BUTTON,
  MOJE_COPY_NOTES_ACK_BUTTON,
} from "@/lib/orders/my-order-moje-copy";
import {
  MY_ORDER_PICKUP_ACK_LABEL,
  MY_ORDER_TEETH_ACK_LABEL,
} from "@/lib/orders/my-order-pickup-ack-copy";
import { escapeHtml } from "@/lib/security/escape-html";
import type {
  SalesDeliveryNotificationItem,
  SalesInformacjaNotificationItem,
  SalesProcurementCancelNotificationItem,
  SalesRequestNoteUpdateNotificationItem,
} from "@/lib/email/sales-notification-types";
import { polishPozycjeLabel, polishPlural } from "@/lib/email/polish-plural";
import {
  emailDocument,
  emailItemCard,
  emailLink,
  emailMessageBlock,
  emailProgress,
  emailSectionHeading,
  type EmailTone,
} from "@/lib/email/sales-email-layout";

/*
 * Maile do handlowca. Każdy rodzaj ma własny ton, znak i temat zaczynający się od tego,
 * co się stało („Do odbioru z regału: …”, „Anulowano prośbę: …”), żeby było to widać
 * już na liście w skrzynce. Nazwy przycisków w krokach są dokładnie te z /moje.
 */

const SUBJECT_MAX = 78;
/** Tyle ID mieści się wygodnie w linku; reszta i tak jest na liście /moje. */
const FOCUS_IDS_MAX = 20;
/** Od tylu pozycji powtarzamy przycisk pod listą. */
const REPEAT_CTA_FROM = 3;

const SALES_FOOTER_REASON =
  "Dostajesz ten e-mail, bo jesteś handlowcem przypisanym do tej prośby w OnTime.";

function appBase(): string {
  return getAppUrl().replace(/\/$/, "");
}

function tablicaUrl(): string {
  return `${appBase()}/tablica`;
}

function salesFooterHelpHtml(): string {
  return `Pytanie do ${escapeHtml(PROCUREMENT_TEAM_LABEL_GENITIVE)}? Zadaj je na ${emailLink(tablicaUrl(), "Tablicy w OnTime")}.`;
}

/** Link do /moje, który przewija do tych pozycji i je podświetla. */
export function mojeFocusUrl(orderIds: (string | undefined | null)[]): string {
  const ids = [...new Set(orderIds.map((id) => id?.trim()).filter(Boolean) as string[])].slice(
    0,
    FOCUS_IDS_MAX
  );
  const base = `${appBase()}/moje`;
  if (!ids.length) return base;
  const params = new URLSearchParams({ [MOJE_FOCUS_ORDERS_PARAM]: ids.join(",") });
  return `${base}?${params.toString()}`;
}

function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

/** „Cześć Anna, przyjęliśmy…” — bez imienia zdanie zaczyna się wielką literą. */
function withGreeting(fullName: string, sentenceHtml: string): string {
  const name = firstName(fullName);
  if (name) return `Cześć ${escapeHtml(name)}, ${sentenceHtml}`;
  return sentenceHtml.charAt(0).toUpperCase() + sentenceHtml.slice(1);
}

function truncate(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Przycisk z /moje w treści kroku: „kliknij „Potwierdź odbiór””. */
function uiButton(label: string): string {
  return `<strong>„${escapeHtml(label)}”</strong>`;
}

type ItemBase = {
  supplierName: string;
  clientName: string | null;
  products: string;
  orderId?: string;
};

function sortItems<T extends ItemBase>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const bySupplier = a.supplierName.localeCompare(b.supplierName, "pl");
    if (bySupplier !== 0) return bySupplier;
    const byClient = (a.clientName ?? "").localeCompare(b.clientName ?? "", "pl");
    if (byClient !== 0) return byClient;
    return a.products.localeCompare(b.products, "pl");
  });
}

function uniqueSuppliers(items: { supplierName: string }[]): string[] {
  return [...new Set(items.map((i) => i.supplierName.trim()).filter(Boolean))];
}

/** „Ivoclar”, „Ivoclar, GC”, „Ivoclar, GC +2”. */
function suppliersSummary(items: { supplierName: string }[]): string {
  const names = uniqueSuppliers(items);
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** Temat: „<co się stało>: <produkt> · <dostawca>” albo „<co>: 3 pozycje · A, B”. */
function itemsSubject(label: string, items: ItemBase[]): string {
  if (items.length === 1) {
    const item = items[0]!;
    const supplier = truncate(item.supplierName, 28);
    const room = Math.max(16, SUBJECT_MAX - label.length - supplier.length - 5);
    return `${label}: ${truncate(item.products, room)} · ${supplier}`;
  }
  return truncate(`${label}: ${polishPozycjeLabel(items.length)} · ${suppliersSummary(items)}`, SUBJECT_MAX);
}

/** Podgląd w skrzynce: konkret, którego nie ma w temacie. */
function itemsPreheader(items: ItemBase[], tail: string): string {
  if (items.length === 1) {
    const item = items[0]!;
    const client = item.clientName ? `Klient: ${item.clientName}. ` : "";
    return truncate(`${client}${tail}`, 140);
  }
  return truncate(`${polishPozycjeLabel(items.length)} od: ${uniqueSuppliers(items).join(", ")}. ${tail}`, 140);
}

function position(index: number, total: number): string | undefined {
  return total > 1 ? `Pozycja ${index + 1} z ${total}` : undefined;
}

function detailsHeading(count: number): string {
  return emailSectionHeading(count === 1 ? "Której prośby dotyczy" : "Których próśb dotyczy", polishPozycjeLabel(count));
}

function baseRows(item: ItemBase): [string, string][] {
  return [
    ["Dostawca", item.supplierName],
    ["Klient", item.clientName ?? ""],
  ];
}

/* ───────────────────────────── Dostawa (towar / zęby) ───────────────────────────── */

function deliveredQuantityRow(item: SalesDeliveryNotificationItem): string {
  const { orderedQty: ordered, deliveredQty: delivered, isTeeth } = item;
  if (ordered != null && delivered != null) {
    const remaining = Math.max(0, ordered - delivered);
    if (remaining === 0) return `${delivered} ${orderUnit(delivered, isTeeth)} - komplet`;
    return `${delivered} z ${ordered} ${orderUnitGenitive(ordered, isTeeth)} - brakuje ${remaining} ${orderUnitGenitive(remaining, isTeeth)}`;
  }
  if (delivered != null && delivered > 0) return `${delivered} ${orderUnit(delivered, isTeeth)}`;
  if (ordered != null) return `${ordered} ${orderUnit(ordered, isTeeth)}`;
  return "";
}

function renderDeliveryCard(
  item: SalesDeliveryNotificationItem,
  index: number,
  total: number
): string {
  const partial = item.deliveryKind === "partial";
  const chip = partial
    ? { label: "Częściowo", tone: "attention" as const }
    : item.isTeeth
      ? { label: "Zęby - odbiór od magazynu", tone: "success" as const }
      : { label: "Na regale", tone: "success" as const };

  const progress =
    partial && item.orderedQty != null && item.deliveredQty != null
      ? emailProgress({
          label: `Dotarło ${Math.round((item.deliveredQty / Math.max(1, item.orderedQty)) * 100)}% zamówienia - reszta jest w drodze, dostaniesz osobny e-mail`,
          done: item.deliveredQty,
          total: item.orderedQty,
          tone: "attention",
        })
      : "";

  return emailItemCard({
    chip,
    position: position(index, total),
    title: item.products,
    code: item.symbol,
    rows: [...baseRows(item), ["Ilość", deliveredQuantityRow(item)]],
    afterRowsHtml: progress,
  });
}

export function renderDeliveryArrivedEmail(params: {
  recipientName: string;
  items: SalesDeliveryNotificationItem[];
}): { subject: string; html: string } {
  const items = sortItems(params.items);
  const count = items.length;
  const teeth = items.filter((i) => i.isTeeth);
  const shelf = items.filter((i) => !i.isTeeth);
  const partialCount = items.filter((i) => i.deliveryKind === "partial").length;
  const allPartial = partialCount === count;
  const hasTeeth = teeth.length > 0;
  const hasShelf = shelf.length > 0;
  const suppliers = uniqueSuppliers(items);

  /** „dostawę od <Ivoclar>” albo „dostawy od 3 dostawców”. */
  const from =
    suppliers.length === 1
      ? `dostawę od <strong>${escapeHtml(suppliers[0]!)}</strong>`
      : `dostawy od ${suppliers.length} dostawców`;

  let eyebrow: string;
  let headline: string;
  let intro: string;
  let subjectLabel: string;
  const steps: string[] = [];

  if (hasTeeth && hasShelf) {
    eyebrow = "Do odbioru";
    headline = "Twój towar i zęby są gotowe do odbioru";
    intro = `przyjęliśmy ${from}. Towar leży na regale, a zęby magazyn przekaże Ci osobiście.`;
    subjectLabel = "Do odbioru";
    steps.push(
      "Odbierz towar z regału, a zęby osobiście od magazynu.",
      `W OnTime potwierdź każdy rodzaj osobno: ${uiButton(MY_ORDER_PICKUP_ACK_LABEL)} przy towarze i ${uiButton(MY_ORDER_TEETH_ACK_LABEL)} przy zębach.`
    );
  } else if (hasTeeth) {
    eyebrow = allPartial ? "Zęby - częściowa dostawa" : "Zęby do odbioru";
    headline = allPartial ? "Dotarła część zamówionych zębów" : "Twoje zęby są gotowe do odbioru";
    intro = `przyjęliśmy ${from}. Zęby nie trafiają na regał - magazyn przekaże je Ci osobiście.`;
    subjectLabel = allPartial ? "Zęby - częściowa dostawa" : "Zęby do odbioru";
    steps.push(
      "Odbierz zęby osobiście od magazynu.",
      `W OnTime kliknij ${uiButton(MY_ORDER_TEETH_ACK_LABEL)} - pozycja zniknie z listy.`
    );
  } else {
    eyebrow = allPartial ? "Częściowa dostawa" : "Do odbioru z regału";
    headline = allPartial
      ? count === 1
        ? "Dotarła część Twojego zamówienia"
        : "Dotarły części Twoich zamówień"
      : "Twój towar czeka na regale";
    intro = allPartial
      ? `przyjęliśmy ${from}, ale nie wszystko dotarło. To, co jest, możesz już odebrać z regału - na resztę wciąż czekamy.`
      : `przyjęliśmy ${from}. Towar leży na regale i czeka na Ciebie.`;
    subjectLabel = allPartial ? "Częściowa dostawa" : "Do odbioru z regału";
    steps.push(
      allPartial ? "Odbierz z regału to, co już dotarło." : "Odbierz towar z regału.",
      `W OnTime kliknij ${uiButton(MY_ORDER_PICKUP_ACK_LABEL)} - pozycja zniknie z listy.`
    );
  }

  if (partialCount > 0 && !allPartial) {
    intro += ` ${partialCount === 1 ? "Jedna pozycja dotarła" : `${polishPozycjeLabel(partialCount)} dotarły`} tylko częściowo - resztę dowieziemy, dostaniesz osobny e-mail.`;
  } else if (allPartial) {
    intro += " Gdy dotrze reszta, dostaniesz osobny e-mail.";
  }

  const tone: EmailTone = allPartial ? "attention" : "success";
  const cards = items.map((item, i) => renderDeliveryCard(item, i, count)).join("");

  const preheaderTail = allPartial
    ? "Część zamówienia do odbioru, reszta w drodze."
    : hasTeeth && !hasShelf
      ? "Odbierz zęby od magazynu i potwierdź odbiór w OnTime."
      : "Odbierz towar i potwierdź odbiór w OnTime.";

  return {
    subject: itemsSubject(subjectLabel, items),
    html: emailDocument({
      preheader: itemsPreheader(items, preheaderTail),
      status: {
        tone,
        glyph: allPartial ? "◐" : "✓",
        icon: allPartial ? "czesciowa" : hasTeeth && !hasShelf ? "zeby" : "dostawa",
        eyebrow,
        headline,
      },
      introHtml: withGreeting(params.recipientName, intro),
      steps,
      cta: {
        href: mojeFocusUrl(items.map((i) => i.orderId)),
        label: count === 1 ? "Otwórz pozycję w OnTime" : "Otwórz pozycje w OnTime",
      },
      bodyHtml: detailsHeading(count) + cards,
      repeatCtaAfterBody: count >= REPEAT_CTA_FROM,
      footerReason: SALES_FOOTER_REASON,
      footerHelpHtml: salesFooterHelpHtml(),
    }),
  };
}

/* ─────────────────────────── Informacja o dostępności ─────────────────────────── */

function renderInformacjaCard(
  item: SalesInformacjaNotificationItem,
  index: number,
  total: number
): string {
  const auto = item.arrivedSource === "stock_auto";
  return emailItemCard({
    chip: auto
      ? { label: "Na stanie w Subiekcie", tone: "info" }
      : { label: "Na magazynie", tone: "info" },
    position: position(index, total),
    title: item.products,
    code: item.symbol,
    rows: [
      ...baseRows(item),
      [
        "Skąd wiemy",
        auto
          ? "OnTime sam sprawdził stan magazynowy w Subiekcie"
          : "Magazyn potwierdził, że towar jest na półce",
      ],
    ],
  });
}

export function renderInformacjaArrivedEmail(params: {
  recipientName: string;
  items: SalesInformacjaNotificationItem[];
}): { subject: string; html: string } {
  const items = sortItems(params.items);
  const count = items.length;
  const allAuto = items.every((i) => i.arrivedSource === "stock_auto");

  const headline = allAuto
    ? "Towar, o który pytałeś/aś, jest na stanie"
    : "Towar, o który pytałeś/aś, jest u nas";

  const intro = `to odpowiedź na Twoją prośbę <strong>o informację</strong> - niczego nie zamawialiśmy u dostawcy, towar ${
    allAuto ? "jest już na stanie magazynowym w Subiekcie" : "leży na naszym magazynie"
  }.`;

  const cards = items.map((item, i) => renderInformacjaCard(item, i, count)).join("");

  return {
    subject: itemsSubject(allAuto ? "Towar na stanie" : "Towar dostępny", items),
    html: emailDocument({
      preheader: itemsPreheader(items, "Odpowiedź na prośbę o informację - możesz dać znać klientowi."),
      status: {
        tone: "info",
        glyph: "i",
        icon: "informacja",
        eyebrow: "Informacja o dostępności",
        headline,
      },
      introHtml: withGreeting(params.recipientName, intro),
      steps: [
        "Przekaż informację klientowi albo odbierz towar z magazynu.",
        `W OnTime kliknij ${uiButton(MOJE_COPY_AVAILABILITY_ACK_BUTTON)} - prośba zniknie z listy.`,
      ],
      cta: {
        href: mojeFocusUrl(items.map((i) => i.orderId)),
        label: count === 1 ? "Otwórz prośbę w OnTime" : "Otwórz prośby w OnTime",
      },
      bodyHtml: detailsHeading(count) + cards,
      repeatCtaAfterBody: count >= REPEAT_CTA_FROM,
      footerReason: SALES_FOOTER_REASON,
      footerHelpHtml: salesFooterHelpHtml(),
    }),
  };
}

/* ─────────────────────────────── Anulowanie prośby ─────────────────────────────── */

function renderProcurementCancelCard(
  item: SalesProcurementCancelNotificationItem,
  index: number,
  total: number,
  noteUpdated: boolean
): string {
  const message = item.procurementCancelNote
    ? emailMessageBlock({
        label: noteUpdated
          ? `Nowa wiadomość od ${PROCUREMENT_TEAM_LABEL_GENITIVE}`
          : `Wiadomość od ${PROCUREMENT_TEAM_LABEL_GENITIVE}`,
        text: item.procurementCancelNote,
        tone: "danger",
      })
    : emailMessageBlock({
        label: "Powód",
        text: `${PROCUREMENT_TEAM_LABEL_TITLE} nie podał powodu. Jeśli go potrzebujesz, zapytaj na Tablicy.`,
        emphasis: false,
      });
  return emailItemCard({
    chip: { label: "Anulowano", tone: "danger" },
    position: position(index, total),
    title: item.products,
    code: item.symbol,
    rows: baseRows(item),
    afterRowsHtml: message,
  });
}

export function renderProcurementCancelEmail(params: {
  recipientName: string;
  items: SalesProcurementCancelNotificationItem[];
  /** Zakupy zmieniły wiadomość do już anulowanej prośby. */
  noteUpdated?: boolean;
}): { subject: string; html: string } {
  const items = sortItems(params.items);
  const count = items.length;
  const noteUpdated = params.noteUpdated ?? false;
  const anyNote = items.some((i) => i.procurementCancelNote);

  const headline = noteUpdated
    ? count === 1
      ? `${PROCUREMENT_TEAM_LABEL_TITLE} zmienił wiadomość do anulowanej prośby`
      : `${PROCUREMENT_TEAM_LABEL_TITLE} zmienił wiadomości do anulowanych próśb`
    : count === 1
      ? `${PROCUREMENT_TEAM_LABEL_TITLE} anulował Twoją prośbę`
      : `${PROCUREMENT_TEAM_LABEL_TITLE} anulował ${polishPozycjeLabel(count)}`;

  const intro = noteUpdated
    ? `${count === 1 ? "prośba pozostaje anulowana" : "prośby pozostają anulowane"} - zmieniła się tylko wiadomość od ${PROCUREMENT_TEAM_LABEL_GENITIVE}. Nowa treść jest poniżej.`
    : `${count === 1 ? "ta prośba nie zostanie zrealizowana" : "te prośby nie zostaną zrealizowane"} - towar nie będzie zamówiony. ${
        anyNote
          ? `Wiadomość od ${PROCUREMENT_TEAM_LABEL_GENITIVE} jest ${count === 1 ? "przy pozycji" : "przy pozycjach"} poniżej.`
          : `${PROCUREMENT_TEAM_LABEL_TITLE} nie podał powodu.`
      }`;

  const steps = noteUpdated
    ? [
        "Przeczytaj nową wiadomość poniżej.",
        `Jeśli prośba jest jeszcze na Twojej liście, kliknij ${uiButton(MOJE_COPY_DISMISS_ACK_BUTTON)}.`,
      ]
    : [
        "Przeczytaj powód i w razie potrzeby poinformuj klienta.",
        `W OnTime kliknij ${uiButton(MOJE_COPY_DISMISS_ACK_BUTTON)} - to zamyka sprawę.`,
      ];

  const cards = items
    .map((item, i) => renderProcurementCancelCard(item, i, count, noteUpdated))
    .join("");

  const firstNote = count === 1 ? items[0]!.procurementCancelNote : null;
  const preheaderTail = firstNote
    ? `${noteUpdated ? "Nowa wiadomość" : "Powód"}: ${firstNote}`
    : noteUpdated
      ? "Nowa wiadomość od działu zakupów."
      : count === 1
        ? "Prośba nie zostanie zrealizowana."
        : "Prośby nie zostaną zrealizowane.";

  return {
    subject: itemsSubject(
      noteUpdated ? "Nowa wiadomość do anulowanej prośby" : count === 1 ? "Anulowano prośbę" : "Anulowano prośby",
      items
    ),
    html: emailDocument({
      preheader: itemsPreheader(items, preheaderTail),
      status: {
        tone: "danger",
        glyph: noteUpdated ? "✎" : "✕",
        icon: "anulowano",
        eyebrow: noteUpdated ? "Anulowana prośba - nowa wiadomość" : "Prośba anulowana",
        headline,
      },
      introHtml: withGreeting(params.recipientName, intro),
      steps,
      cta: {
        href: mojeFocusUrl(items.map((i) => i.orderId)),
        label: count === 1 ? "Otwórz prośbę w OnTime" : "Otwórz prośby w OnTime",
      },
      bodyHtml: detailsHeading(count) + cards,
      repeatCtaAfterBody: count >= REPEAT_CTA_FROM,
      footerReason: SALES_FOOTER_REASON,
      footerHelpHtml: salesFooterHelpHtml(),
    }),
  };
}

/* ──────────────────────────────── Uwagi od zakupów ──────────────────────────────── */

function renderRequestNoteUpdateCard(
  item: SalesRequestNoteUpdateNotificationItem,
  index: number,
  total: number
): string {
  const note = item.requestNote
    ? emailMessageBlock({ label: "Uwagi", text: item.requestNote, tone: "info" })
    : emailMessageBlock({
        label: "Uwagi",
        text: `${PROCUREMENT_TEAM_LABEL_TITLE} usunął uwagi z tej prośby.`,
        emphasis: false,
      });
  return emailItemCard({
    chip: { label: "Nowe uwagi", tone: "info" },
    position: position(index, total),
    title: item.products,
    code: item.symbol,
    rows: baseRows(item),
    afterRowsHtml: note,
  });
}

export function renderRequestNoteUpdateEmail(params: {
  recipientName: string;
  items: SalesRequestNoteUpdateNotificationItem[];
}): { subject: string; html: string } {
  const items = sortItems(params.items);
  const count = items.length;

  const headline =
    count === 1
      ? `${PROCUREMENT_TEAM_LABEL_TITLE} zmienił uwagi przy Twojej prośbie`
      : `${PROCUREMENT_TEAM_LABEL_TITLE} zmienił uwagi przy ${polishPlural(count, "prośbie", "prośbach", "prośbach")}`;

  const intro = `${count === 1 ? "treść uwag jest" : "treść uwag jest przy każdej pozycji"} poniżej. Prośba dalej jest w realizacji - to tylko informacja od ${PROCUREMENT_TEAM_LABEL_GENITIVE}.`;

  const cards = items.map((item, i) => renderRequestNoteUpdateCard(item, i, count)).join("");
  const firstNote = count === 1 ? items[0]!.requestNote : null;

  return {
    subject: itemsSubject("Nowe uwagi od zakupów", items),
    html: emailDocument({
      preheader: itemsPreheader(items, firstNote ? `Uwagi: ${firstNote}` : "Przeczytaj uwagi od działu zakupów."),
      status: {
        tone: "info",
        glyph: "✎",
        icon: "uwagi",
        eyebrow: "Nowe uwagi do prośby",
        headline,
      },
      introHtml: withGreeting(params.recipientName, intro),
      steps: [
        "Przeczytaj uwagi poniżej.",
        `W OnTime kliknij ${uiButton(MOJE_COPY_NOTES_ACK_BUTTON)} przy uwagach - sygnał zniknie ze Startu dnia.`,
      ],
      cta: {
        href: mojeFocusUrl(items.map((i) => i.orderId)),
        label: count === 1 ? "Otwórz prośbę w OnTime" : "Otwórz prośby w OnTime",
      },
      bodyHtml: detailsHeading(count) + cards,
      repeatCtaAfterBody: count >= REPEAT_CTA_FROM,
      footerReason: SALES_FOOTER_REASON,
      footerHelpHtml: salesFooterHelpHtml(),
    }),
  };
}

/* ───────────────────────────── Odpowiedź na Tablicy ───────────────────────────── */

function tablicaQuestionUrl(threadId: string): string {
  return `${appBase()}${salesBoardQuestionHref(threadId)}`;
}

/** E-mail: dział zakupów odpowiedział na pytanie handlowca na Tablicy. */
export function renderBoardQuestionReplyEmail(params: {
  recipientName: string;
  threadId: string;
  questionTitle: string;
  questionBody?: string | null;
  productSymbol?: string | null;
  productName?: string | null;
  replyBody: string;
}): { subject: string; html: string } {
  const title = params.questionTitle.trim() || "Twoje pytanie";
  const reply = params.replyBody.trim();
  const productName = params.productName?.trim() ?? "";
  const productSymbol = params.productSymbol?.trim() ?? "";

  const replyBlock = emailMessageBlock({
    label: `Odpowiedź ${PROCUREMENT_TEAM_LABEL_GENITIVE}`,
    text: reply,
    tone: "info",
  });
  const questionBlock = emailMessageBlock({
    label: "Twoje pytanie",
    text: params.questionBody?.trim() ? `${title}\n${params.questionBody.trim()}` : title,
    emphasis: false,
  });

  const productCard =
    productName || productSymbol
      ? emailItemCard({
          title: productName || productSymbol,
          code: productName ? productSymbol : null,
          rows: [],
        })
      : "";

  const body = [
    emailSectionHeading("Rozmowa"),
    replyBlock,
    questionBlock,
    productCard ? `<div style="margin-top:16px;">${emailSectionHeading("Produkt z pytania")}${productCard}</div>` : "",
  ].join("");

  return {
    subject: truncate(`Odpowiedź na Tablicy: ${title}`, SUBJECT_MAX),
    html: emailDocument({
      preheader: truncate(reply || title, 140),
      status: {
        tone: "info",
        glyph: "↩",
        icon: "tablica",
        eyebrow: "Tablica - odpowiedź",
        headline: "Masz odpowiedź na swoje pytanie",
      },
      introHtml: withGreeting(
        params.recipientName,
        `${escapeHtml(PROCUREMENT_TEAM_LABEL)} odpowiedział na Twoje pytanie <strong>„${escapeHtml(truncate(title, 90))}”</strong>.`
      ),
      steps: [
        "Przeczytaj odpowiedź poniżej.",
        "Masz dopytanie? Odpisz w wątku na Tablicy - nie na ten e-mail.",
      ],
      cta: { href: tablicaQuestionUrl(params.threadId), label: "Otwórz rozmowę na Tablicy" },
      bodyHtml: body,
      footerReason: "Dostajesz ten e-mail, bo zadałeś/aś to pytanie na Tablicy w OnTime.",
    }),
  };
}
