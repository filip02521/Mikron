-- Ankiety przez link (221): prowadzący decyduje, czy osoby z linku zobaczą wyniki zbiorcze (bez nazwisk)
-- po zakończeniu ankiety — pod tym samym linkiem. Domyślnie nie (link mógł trafić szerzej niż dział).

ALTER TABLE public.sales_surveys
  ADD COLUMN IF NOT EXISTS link_results boolean NOT NULL DEFAULT false;
