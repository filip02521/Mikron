-- ZK z maila — tryb cienia (docs/plans/zk-z-maila-gmail.md, sekcja 13).
-- OnTime analizuje maile handlowców z połączonym Gmailem (tylko odczyt), porównuje wynik z ZK, które handlowiec
-- wystawił w Subiekcie, i uczy się na różnicach. Bez treści maili: tylko wyciągnięte pozycje, adres nadawcy i temat;
-- wiersze starsze niż 90 dni usuwa cykl cienia.

CREATE TABLE IF NOT EXISTS public.zk_mail_shadow (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  gmail_message_id text NOT NULL,
  received_at timestamptz NOT NULL,
  -- Data zamówienia do szukania ZK: najnowsza data z nagłówków wątku albo data maila.
  order_date date NOT NULL,
  sender_email text NULL,
  subject text NOT NULL DEFAULT '',
  order_refs text[] NOT NULL DEFAULT '{}',
  code_version text NOT NULL,
  client_kh_id integer NULL,
  client_level text NOT NULL,
  client_candidates integer[] NOT NULL DEFAULT '{}',
  -- Pozycje z analizy: tekst linii, klucz nauki, ilość, poziom, wybrany towar i kandydaci (id, symbol, nazwa).
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'czeka' CHECK (status IN ('czeka', 'sparowany', 'bez_zk', 'pominiety')),
  skip_reason text NULL,
  zk_dok_id integer NULL,
  zk_number text NULL,
  truth_kh_id integer NULL,
  -- Ocena po sparowaniu: wyniki pozycji i klienta, jak w teście wstecznym.
  result jsonb NULL,
  analyzed_at timestamptz NOT NULL DEFAULT now(),
  paired_at timestamptz NULL,
  UNIQUE (user_id, gmail_message_id)
);

-- Ostatnia próba parowania: czekające wiersze idą po kolei od najdawniej sprawdzanego, nie zawsze od najstarszego maila.
ALTER TABLE public.zk_mail_shadow ADD COLUMN IF NOT EXISTS checked_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS zk_mail_shadow_status_idx ON public.zk_mail_shadow (status, order_date);
CREATE INDEX IF NOT EXISTS zk_mail_shadow_analyzed_idx ON public.zk_mail_shadow (analyzed_at);

-- Nauczone: z tego adresu maila ZK powstaje na tę kartę. „Pewne” od 2 potwierdzeń przy zerze sprzeczności.
CREATE TABLE IF NOT EXISTS public.zk_mail_client_links (
  sender_key text NOT NULL,
  kh_id integer NOT NULL,
  kh_name text NOT NULL DEFAULT '',
  kh_nip text NOT NULL DEFAULT '',
  kh_city text NOT NULL DEFAULT '',
  confirmations integer NOT NULL DEFAULT 0,
  contradictions integer NOT NULL DEFAULT 0,
  last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sender_key, kh_id)
);

-- Nauczone: ten klient tym tekstem (albo kodem) zamawia ten towar. kh_id = 0 zarezerwowane na słownik ogólny.
CREATE TABLE IF NOT EXISTS public.zk_mail_line_aliases (
  kh_id integer NOT NULL,
  alias_key text NOT NULL,
  tw_id integer NOT NULL,
  tw_symbol text NOT NULL DEFAULT '',
  tw_name text NOT NULL DEFAULT '',
  confirmations integer NOT NULL DEFAULT 0,
  contradictions integer NOT NULL DEFAULT 0,
  last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kh_id, alias_key, tw_id)
);

ALTER TABLE public.zk_mail_shadow DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.zk_mail_client_links DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.zk_mail_line_aliases DISABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'ontime_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.zk_mail_shadow TO ontime_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.zk_mail_client_links TO ontime_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.zk_mail_line_aliases TO ontime_app;
  END IF;
END
$$;
