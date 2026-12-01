import { renderPasswordResetOtpEmail } from "@/lib/email/password-reset-email";
import {
  renderBoardQuestionReplyEmail,
  renderDeliveryArrivedEmail,
  renderInformacjaArrivedEmail,
  renderProcurementCancelEmail,
  renderRequestNoteUpdateEmail,
} from "@/lib/email/sales-email-templates";

/**
 * Przykładowe dane każdego rodzaju maila systemowego — do podglądu (`npm run email:preview`)
 * i testów, że każdy wariant się renderuje. Dane są fikcyjne.
 */
export type EmailPreview = {
  id: string;
  /** Kiedy system wysyła ten mail. */
  when: string;
  subject: string;
  html: string;
};

const NAME = "Anna Kowalska";

export function buildEmailPreviews(): EmailPreview[] {
  const previews: Omit<EmailPreview, "subject" | "html">[] = [];
  const rendered: { subject: string; html: string }[] = [];
  const add = (id: string, when: string, email: { subject: string; html: string }) => {
    previews.push({ id, when });
    rendered.push(email);
  };

  add(
    "dostawa-1-pozycja",
    "Magazyn przyjął całe zamówienie indywidualne - towar na regale.",
    renderDeliveryArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "delivery",
          orderId: "preview-1",
          supplierName: "Ivoclar Vivadent",
          products: "IPS e.max CAD LT A2 C14, 5 szt.",
          symbol: "602581",
          clientName: "Pracownia Protetyczna Dent-Art",
          orderedQty: 5,
          deliveredQty: 5,
          deliveryKind: "complete",
        },
      ],
    })
  );

  add(
    "dostawa-kilka-pozycji",
    "Kilka dostaw tego samego dnia - jeden zbiorczy mail, w tym jedna dostawa częściowa.",
    renderDeliveryArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "delivery",
          orderId: "preview-2",
          supplierName: "GC Europe",
          products: "Initial LiSi Press HT A1",
          symbol: "GC-901234",
          clientName: "Laboratorium Smile",
          orderedQty: 10,
          deliveredQty: 4,
          deliveryKind: "partial",
        },
        {
          kind: "delivery",
          orderId: "preview-3",
          supplierName: "Ivoclar Vivadent",
          products: "Programat CS6 - tygiel ceramiczny",
          symbol: "IV-778812",
          clientName: null,
          orderedQty: 1,
          deliveredQty: 1,
          deliveryKind: "complete",
        },
        {
          kind: "delivery",
          orderId: "preview-4",
          supplierName: "Ivoclar Vivadent",
          products: "OptraGate Regular, 40 szt.",
          symbol: "IV-640123",
          clientName: "Gabinet dr Nowak",
          orderedQty: 2,
          deliveredQty: 2,
          deliveryKind: "complete",
        },
      ],
    })
  );

  add(
    "dostawa-czesciowa",
    "Dotarła tylko część zamówionej ilości.",
    renderDeliveryArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "delivery",
          orderId: "preview-5",
          supplierName: "Kulzer",
          products: "Pala Premium 8 - zęby przednie górne",
          symbol: "KU-66012",
          clientName: "Technik Jan Wiśniewski",
          orderedQty: 6,
          deliveredQty: 2,
          deliveryKind: "partial",
        },
      ],
    })
  );

  add(
    "zeby-do-odbioru",
    "Dotarły zęby - magazyn przekazuje je osobiście, nie na regał.",
    renderDeliveryArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "delivery",
          orderId: "preview-6",
          supplierName: "Ivoclar Vivadent",
          products: "SR Phonares II Typ Anterior A2 S64",
          symbol: "IV-PH-S64-A2",
          clientName: "Pracownia Protetyczna Dent-Art",
          orderedQty: 4,
          deliveredQty: 4,
          deliveryKind: "complete",
          isTeeth: true,
        },
      ],
    })
  );

  add(
    "zeby-i-towar",
    "Ten sam dzień przyniósł i zęby, i towar z regału - jeden mail, każdy rodzaj potwierdza się osobno.",
    renderDeliveryArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "delivery",
          orderId: "preview-7",
          supplierName: "Ivoclar Vivadent",
          products: "SR Vivodent S PE A3 S21",
          symbol: "IV-VD-S21-A3",
          clientName: "Laboratorium Smile",
          orderedQty: 3,
          deliveredQty: 3,
          deliveryKind: "complete",
          isTeeth: true,
        },
        {
          kind: "delivery",
          orderId: "preview-8",
          supplierName: "Renfert",
          products: "Silent compact - odciąg stanowiskowy",
          symbol: "RF-29342000",
          clientName: "Laboratorium Smile",
          orderedQty: 1,
          deliveredQty: 1,
          deliveryKind: "complete",
        },
      ],
    })
  );

  add(
    "informacja-magazyn",
    "Prośba o informację - magazyn potwierdził, że towar jest na półce.",
    renderInformacjaArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "informacja",
          orderId: "preview-9",
          supplierName: "Shofu",
          products: "Ceramage Up - zestaw startowy",
          symbol: "SH-1890",
          clientName: "Gabinet dr Nowak",
          arrivedSource: "manual",
        },
      ],
    })
  );

  add(
    "informacja-subiekt",
    "Prośba o informację - OnTime sam wykrył stan w Subiekcie.",
    renderInformacjaArrivedEmail({
      recipientName: NAME,
      items: [
        {
          kind: "informacja",
          orderId: "preview-10",
          supplierName: "Zhermack",
          products: "Elite HD+ Light Body Fast Set",
          symbol: "ZH-C203040",
          clientName: null,
          arrivedSource: "stock_auto",
        },
        {
          kind: "informacja",
          orderId: "preview-11",
          supplierName: "Zhermack",
          products: "Hydrogum 5, 453 g",
          symbol: "ZH-C302070",
          clientName: "Klinika Uśmiech",
          arrivedSource: "stock_auto",
        },
      ],
    })
  );

  add(
    "anulowanie",
    "Dział zakupów anulował prośbę i podał powód.",
    renderProcurementCancelEmail({
      recipientName: NAME,
      items: [
        {
          kind: "procurement_cancel",
          orderId: "preview-12",
          supplierName: "Kulzer",
          products: "Palavit G - proszek 1 kg, kolor różowy",
          symbol: "KU-64707",
          clientName: "Technik Jan Wiśniewski",
          procurementCancelNote:
            "Produkt wycofany przez producenta. Zamiennik: Palavit G 1 kg (KU-64709) - dostępny od ręki, mogę zamówić po Twoim potwierdzeniu.",
        },
      ],
    })
  );

  add(
    "anulowanie-kilka-bez-powodu",
    "Anulowano kilka próśb, przy jednej nie ma powodu.",
    renderProcurementCancelEmail({
      recipientName: NAME,
      items: [
        {
          kind: "procurement_cancel",
          orderId: "preview-13",
          supplierName: "Dentsply Sirona",
          products: "Cercon xt ML A2 98 mm, 18 mm",
          symbol: "DS-5368181",
          clientName: "Laboratorium Smile",
          procurementCancelNote: "Klient zamówił bezpośrednio u przedstawiciela.",
        },
        {
          kind: "procurement_cancel",
          orderId: "preview-14",
          supplierName: "Dentsply Sirona",
          products: "Celtra Press LT A1, 5 x 3 g",
          symbol: "DS-5370112",
          clientName: null,
          procurementCancelNote: null,
        },
      ],
    })
  );

  add(
    "anulowanie-nowa-wiadomosc",
    "Dział zakupów zmienił wiadomość przy już anulowanej prośbie.",
    renderProcurementCancelEmail({
      recipientName: NAME,
      noteUpdated: true,
      items: [
        {
          kind: "procurement_cancel",
          orderId: "preview-12",
          supplierName: "Kulzer",
          products: "Palavit G - proszek 1 kg, kolor różowy",
          symbol: "KU-64707",
          clientName: "Technik Jan Wiśniewski",
          procurementCancelNote:
            "Aktualizacja: zamiennik KU-64709 też chwilowo niedostępny, wraca w 2. tygodniu stycznia.",
        },
      ],
    })
  );

  add(
    "nowe-uwagi",
    "Dział zakupów zmienił uwagi przy prośbie w realizacji.",
    renderRequestNoteUpdateEmail({
      recipientName: NAME,
      items: [
        {
          kind: "request_note_update",
          orderId: "preview-15",
          supplierName: "Ivoclar Vivadent",
          products: "IPS Style Ceram Dentin A2, 20 g",
          symbol: "IV-676512",
          clientName: "Pracownia Protetyczna Dent-Art",
          requestNote:
            "Dostawca przesunął wysyłkę - towar będzie w czwartek, nie we wtorek.\nCena bez zmian.",
        },
      ],
    })
  );

  add(
    "tablica-odpowiedz",
    "Dział zakupów odpowiedział na pytanie handlowca na Tablicy.",
    renderBoardQuestionReplyEmail({
      recipientName: NAME,
      threadId: "preview-watek",
      questionTitle: "Termin dostawy Initial LiSi Block?",
      questionBody: "Klient pyta, czy zdąży na przyszły piątek. Potrzebuje 6 bloczków A2.",
      productSymbol: "GC-901777",
      productName: "Initial LiSi Block HT A2, 5 szt.",
      replyBody:
        "Mamy potwierdzenie od GC: wysyłka w poniedziałek, u nas w środę.\nNa piątek zdąży - zarezerwowałam 6 szt. na Twojego klienta.",
    })
  );

  add(
    "reset-hasla",
    "Użytkownik poprosił o reset hasła na ekranie logowania.",
    renderPasswordResetOtpEmail({ recipientName: NAME, code: "482915", validMinutes: 10 })
  );

  return previews.map((p, i) => ({ ...p, ...rendered[i]! }));
}
