-- 223_zd_policy_rate_mode.sql
-- Reguła tempa strategii automatu ZD per dostawca.
--   'max'   — jak dotąd: max(okno 30 d, średnia 90 d); każda górka ostatnich 30 dni idzie w cel.
--   'trend' — średnia 90 d jako podłoga, okno najwyżej do średniej 60 d (pełne okno przy wzroście / nowości
--             i po korekcie dni braku). Dostawca B 14.12.2026: silikon X 103 szt na 'max' vs ok. 50 na 'trend'.
-- rate_mode_since — od kiedy obowiązuje tryb; pamięć korekt bierze tylko decyzje od tej chwili
-- (korekty z poprzedniej reguły tempa liczyłyby się drugi raz).
ALTER TABLE public.zd_supplier_order_policy
  ADD COLUMN IF NOT EXISTS rate_mode text NOT NULL DEFAULT 'max',
  ADD COLUMN IF NOT EXISTS rate_mode_since timestamptz NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'zd_supplier_order_policy_rate_mode_check'
  ) THEN
    ALTER TABLE public.zd_supplier_order_policy
      ADD CONSTRAINT zd_supplier_order_policy_rate_mode_check CHECK (rate_mode IN ('max', 'trend'));
  END IF;
END $$;
