import { describe, expect, it } from "vitest";
import {
  mojeFocusUrl,
  renderDeliveryArrivedEmail,
  renderInformacjaArrivedEmail,
  renderProcurementCancelEmail,
  renderRequestNoteUpdateEmail,
  renderBoardQuestionReplyEmail,
} from "@/lib/email/sales-email-templates";
import type { SalesDeliveryNotificationItem } from "@/lib/email/sales-notification-types";

function delivery(over: Partial<SalesDeliveryNotificationItem> = {}): SalesDeliveryNotificationItem {
  return {
    kind: "delivery",
    supplierName: "Dostawca",
    products: "Produkt",
    symbol: null,
    clientName: null,
    orderedQty: 2,
    deliveredQty: 2,
    deliveryKind: "complete",
    ...over,
  };
}

describe("sales email templates", () => {
  it("dostawa: temat zaczyna się od tego, co się stało, HTML escapowany, link do pozycji", () => {
    const { html, subject } = renderDeliveryArrivedEmail({
      recipientName: "Jan Kowalski",
      items: [
        delivery({
          orderId: "ord-1",
          supplierName: "Ivoclar",
          products: "<b>Wkręt</b>",
          symbol: "ABC",
          clientName: "Firma & Co",
          orderedQty: 10,
          deliveredQty: 10,
        }),
      ],
    });
    expect(subject).toBe("Do odbioru z regału: <b>Wkręt</b> · Ivoclar");
    expect(html).toContain("Twój towar czeka na regale");
    expect(html).toContain("Cześć Jan,");
    expect(html).toContain("&lt;b&gt;Wkręt&lt;/b&gt;");
    expect(html).toContain("Firma &amp; Co");
    expect(html).toContain("/moje?focusOrders=ord-1");
    expect(html).toContain("„Potwierdź odbiór”");
    expect(html).toContain("cid:ontime-ikona-dostawa");
  });

  it("zęby: liczone w klapkach, odbiór od magazynu, przycisk „Potwierdź odbiór zębów”", () => {
    const { html, subject } = renderDeliveryArrivedEmail({
      recipientName: "Jan",
      items: [
        delivery({
          products: "Zęby akrylowe",
          orderedQty: 4,
          deliveredQty: 2,
          deliveryKind: "partial",
          isTeeth: true,
        }),
      ],
    });
    expect(subject).toContain("Zęby - częściowa dostawa");
    expect(html).toContain("2 z 4 klapek - brakuje 2 klapek");
    expect(html).toContain("magazyn przekaże je Ci osobiście");
    expect(html).toContain("„Potwierdź odbiór zębów”");
    expect(html).not.toContain("szt.");
  });

  it("zęby i towar w jednym mailu: każdy rodzaj potwierdzany osobno", () => {
    const { html, subject } = renderDeliveryArrivedEmail({
      recipientName: "Jan",
      items: [delivery({ isTeeth: true, supplierName: "A" }), delivery({ supplierName: "B" })],
    });
    expect(subject).toBe("Do odbioru: 2 pozycje · A, B");
    expect(html).toContain("Twój towar i zęby są gotowe do odbioru");
    expect(html).toContain("„Potwierdź odbiór”");
    expect(html).toContain("„Potwierdź odbiór zębów”");
  });

  it("dostawa częściowa: ton bursztynowy, pasek postępu, zapowiedź kolejnego maila", () => {
    const partial = renderDeliveryArrivedEmail({
      recipientName: "Jan",
      items: [delivery({ orderedQty: 5, deliveredQty: 2, deliveryKind: "partial" })],
    });
    expect(partial.subject).toMatch(/^Częściowa dostawa:/);
    expect(partial.html).toContain("Dotarło 40% zamówienia");
    expect(partial.html).toContain("cid:ontime-ikona-czesciowa");

    const complete = renderDeliveryArrivedEmail({ recipientName: "Jan", items: [delivery()] });
    expect(complete.html).not.toContain("Dotarło");
    expect(complete.html).not.toContain("tylko częściowo");
  });

  it("kilka pozycji: numeracja, lista dostawców w temacie, drugi przycisk pod listą", () => {
    const { html, subject } = renderDeliveryArrivedEmail({
      recipientName: "Jan",
      items: [
        delivery({ supplierName: "C", orderId: "3" }),
        delivery({ supplierName: "A", orderId: "1" }),
        delivery({ supplierName: "B", orderId: "2", deliveryKind: "partial", orderedQty: 4, deliveredQty: 1 }),
      ],
    });
    expect(subject).toBe("Do odbioru z regału: 3 pozycje · A, B +1");
    expect(html).toContain("Pozycja 1 z 3");
    expect(html).toContain("Pozycja 3 z 3");
    expect(html).toContain("tylko częściowo");
    expect(html.match(/Otwórz pozycje w OnTime/g)).toHaveLength(2);
    expect(html).toContain("focusOrders=1%2C2%2C3");
  });

  it("informacja: odpowiedź na prośbę o informację, przycisk „Potwierdź powiadomienie”", () => {
    const { html, subject } = renderInformacjaArrivedEmail({
      recipientName: "Anna",
      items: [
        { kind: "informacja", supplierName: "X", products: "Produkt", symbol: null, clientName: null },
      ],
    });
    expect(subject).toBe("Towar dostępny: Produkt · X");
    expect(html).toContain("prośbę <strong>o informację</strong>");
    expect(html).toContain("Magazyn potwierdził");
    expect(html).toContain("„Potwierdź powiadomienie”");
  });

  it("informacja ze stanu Subiekta: inne źródło, bez „magazyn potwierdził”", () => {
    const { html, subject } = renderInformacjaArrivedEmail({
      recipientName: "Anna",
      items: [
        {
          kind: "informacja",
          supplierName: "X",
          products: "Produkt",
          symbol: null,
          clientName: null,
          arrivedSource: "stock_auto",
        },
      ],
    });
    expect(subject).toMatch(/^Towar na stanie:/);
    expect(html).toContain("Na stanie w Subiekcie");
    expect(html).toContain("OnTime sam sprawdził stan");
    expect(html).not.toContain("Magazyn potwierdził");
  });

  it("anulowanie: powód od działu zakupów, przycisk „Usuń z listy”, bez „dział dostaw”", () => {
    const { html, subject } = renderProcurementCancelEmail({
      recipientName: "Jan Kowalski",
      items: [
        {
          kind: "procurement_cancel",
          supplierName: "Dostawca",
          products: "Wkręt",
          symbol: "ABC",
          clientName: "Firma",
          procurementCancelNote: "Brak na stanie",
        },
      ],
    });
    expect(subject).toBe("Anulowano prośbę: Wkręt · Dostawca");
    expect(html).toContain("Brak na stanie");
    expect(html).toContain("Wiadomość od działu zakupów");
    expect(html).toContain("„Usuń z listy”");
    expect(html).not.toContain("dział dostaw");
    expect(html).toContain("cid:ontime-ikona-anulowano");
  });

  it("anulowanie bez powodu mówi to wprost", () => {
    const { html } = renderProcurementCancelEmail({
      recipientName: "Jan",
      items: [
        {
          kind: "procurement_cancel",
          supplierName: "D",
          products: "P",
          symbol: null,
          clientName: null,
          procurementCancelNote: null,
        },
      ],
    });
    expect(html).toContain("nie podał powodu");
  });

  it("anulowanie - nowa wiadomość", () => {
    const { html, subject } = renderProcurementCancelEmail({
      recipientName: "Anna",
      noteUpdated: true,
      items: [
        {
          kind: "procurement_cancel",
          supplierName: "X",
          products: "Produkt",
          symbol: null,
          clientName: null,
          procurementCancelNote: "Nowa treść",
        },
      ],
    });
    expect(subject).toMatch(/^Nowa wiadomość do anulowanej prośby:/);
    expect(html).toContain("zmienił wiadomość do anulowanej prośby");
    expect(html).toContain("Nowa wiadomość od działu zakupów");
    expect(html).toContain("Nowa treść");
  });

  it("nowe uwagi: treść uwag, przycisk „Przeczytałem/am”", () => {
    const { html, subject } = renderRequestNoteUpdateEmail({
      recipientName: "Anna",
      items: [
        {
          kind: "request_note_update",
          orderId: "n-1",
          supplierName: "Mikran",
          products: "Zestaw A",
          symbol: "SYM-1",
          clientName: "Klient",
          requestNote: "Termin na piątek",
        },
      ],
    });
    expect(subject).toBe("Nowe uwagi od zakupów: Zestaw A · Mikran");
    expect(html).toContain("zmienił uwagi przy Twojej prośbie");
    expect(html).toContain("Termin na piątek");
    expect(html).toContain("„Przeczytałem/am”");
    expect(html).toContain("/moje?focusOrders=n-1");
  });

  it("odpowiedź na Tablicy: odpowiedź, pytanie, link do wątku, bez Moje zamówienia", () => {
    const { html, subject } = renderBoardQuestionReplyEmail({
      recipientName: "Jan Kowalski",
      threadId: "q-42",
      questionTitle: "Termin <dostawy>?",
      questionBody: "Kiedy będzie & produkt?",
      productSymbol: "ABC",
      productName: "Produkt X",
      replyBody: "W czwartek.\nPotwierdzone.",
    });
    expect(subject).toBe("Odpowiedź na Tablicy: Termin <dostawy>?");
    expect(html).toContain("Masz odpowiedź na swoje pytanie");
    expect(html).toContain("Odpowiedź działu zakupów");
    expect(html).toContain("W czwartek.<br />Potwierdzone.");
    expect(html).toContain("Termin &lt;dostawy&gt;?");
    expect(html).toContain("Kiedy będzie &amp; produkt?");
    expect(html).toContain("ABC");
    expect(html).toContain("/tablica?watek=q-42");
    expect(html).toContain("Otwórz rozmowę na Tablicy");
    expect(html).not.toContain("/moje");
    expect(html).not.toContain("Moje zamówienia");
  });

  it("bez imienia zdanie zaczyna się wielką literą", () => {
    const { html } = renderDeliveryArrivedEmail({ recipientName: "  ", items: [delivery()] });
    expect(html).not.toContain("Cześć");
    expect(html).toContain("Przyjęliśmy dostawę");
  });

  it("mojeFocusUrl: bez ID prowadzi na /moje, bez duplikatów", () => {
    expect(mojeFocusUrl([undefined, ""])).toMatch(/\/moje$/);
    expect(mojeFocusUrl(["a", "a", "b"])).toMatch(/\/moje\?focusOrders=a%2Cb$/);
  });
});
