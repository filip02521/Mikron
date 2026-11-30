-- Ankiety kierowników: kierownik handlowców może wysłać ankietę tylko do swojego zespołu.
-- NULL = cały dział handlowy (jak dotychczasowe ankiety zakupów); lista = handlowcy z tych grup
-- (grupy kierownika zapisane w chwili zapisu ankiety). Kto jest autorem — created_by.

ALTER TABLE public.sales_surveys
  ADD COLUMN IF NOT EXISTS audience_group_ids uuid[] NULL;
