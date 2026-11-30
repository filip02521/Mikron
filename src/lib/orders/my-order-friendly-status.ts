import { MY_ORDER_STATUS_TITLE } from "@/lib/orders/my-order-status-titles";
import { PROCUREMENT_TEAM_LABEL_TITLE } from "@/lib/orders/procurement-copy";
/** Przystępne etykiety statusów w /moje — bez żargonu panelu dziennego. */
const FRIENDLY_STATUS: Record<string, string> = {
  "W dziale dostaw": "Sprawdzamy Twoją prośbę",
  "Dopasowujemy dostawcę": "Szukamy właściwego dostawcy",
  "Uzupełnianie danych": "Uzupełniamy brakujące dane",
  "Przed zamówieniem": "Czeka, aż zamówimy u dostawcy",
  Zamówione: "Zamówione - czekamy na dostawę",
  // Resztę Subiekt przenosi do ZD „braki” — dostawca jej nie przysłał, termin nie jest pewny.
  "Częściowo na magazynie": "Część dotarła - na resztę czekamy u dostawcy",
  "Do odbioru": "Gotowe do odbioru z magazynu",
  "Informacja o dostępności": "Magazyn sprawdza dostępność",
  "Oczekuje na magazyn": "Magazyn sprawdza dostępność",
  "Czekamy na zamówienie u dostawcy": "Zamówimy u dostawcy, gdy będzie potrzeba",
  "Zamówione - czekamy na magazyn": "Zamówione u dostawcy - czekamy na magazyn",
  Dostępne: "Towar dostępny u dostawcy",
  Anulowano: "Prośba anulowana",
  Anulowane: "Prośba anulowana",
  "Rezygnacja - towar w drodze": "Rezygnacja - towar w drodze od dostawcy",
  "Rezygnacja - towar na magazynie": "Rezygnacja - towar czeka na magazynie",
};

export function myOrderFriendlyStatusLabel(statusTitle: string): string {
  return FRIENDLY_STATUS[statusTitle] ?? statusTitle;
}

export function myOrderFriendlyStatusHint(statusTitle: string): string | null {
  switch (statusTitle) {
    case "W dziale dostaw":
    case "Dopasowujemy dostawcę":
    case "Uzupełnianie danych":
      return "Nie musisz nic robić - damy znać, gdy będzie postęp.";
    case MY_ORDER_STATUS_TITLE.beforeOrder:
      return `${PROCUREMENT_TEAM_LABEL_TITLE} złoży zamówienie u dostawcy.`;
    case MY_ORDER_STATUS_TITLE.ordered:
      return "Towar jest w drodze od dostawcy.";
    case "Informacja o dostępności":
    case "Oczekuje na magazyn":
      return "Sprawdzamy, czy mamy towar na stanie.";
    default:
      return null;
  }
}
