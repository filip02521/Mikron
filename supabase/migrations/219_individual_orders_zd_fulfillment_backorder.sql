-- Prośba dopasowana do ZD „braki” (reszta zamówienia, której dostawca nie przysłał).
-- Termin takiego ZD jest przepisany z formularza — /moje pokazuje „w brakach, termin niepewny”, nie datę.

ALTER TABLE individual_orders
  ADD COLUMN IF NOT EXISTS zd_fulfillment_backorder_of TEXT NULL;

COMMENT ON COLUMN individual_orders.zd_fulfillment_backorder_of IS
  'Numer poprzedniego ZD, gdy dopasowane ZD to „braki” (dok_DoDokId → ZD); NULL = zwykłe ZD albo brak dopasowania.';
