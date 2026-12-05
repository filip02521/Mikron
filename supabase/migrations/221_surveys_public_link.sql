-- Ankiety przez link: prowadzący włącza link (np. do wklejenia na Slacku), każdy z linkiem odpowiada bez konta.
-- public_token NULL = link wyłączony; nowy token przy ponownym włączeniu unieważnia stary link.
-- link_only = ankieta nie trafia do handlowców w OnTime, tylko do osób z linkiem.
-- Odpowiedź z linku nie ma karty handlowca: rozpoznajemy ją po skrócie klucza z ciasteczka przeglądarki
-- (ta sama przeglądarka może zmienić odpowiedź do zakończenia ankiety).

ALTER TABLE public.sales_surveys
  ADD COLUMN IF NOT EXISTS public_token text NULL,
  ADD COLUMN IF NOT EXISTS link_only boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS sales_surveys_public_token_key ON public.sales_surveys (public_token);

ALTER TABLE public.sales_survey_responses
  ALTER COLUMN sales_person_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS public_respondent_key text NULL,
  ADD COLUMN IF NOT EXISTS respondent_name text NULL CHECK (respondent_name IS NULL OR char_length(respondent_name) <= 120);

-- Pełny unikalny indeks (nie częściowy), żeby upsert mógł go wskazać w ON CONFLICT; NULL-e handlowców się nie zderzają.
CREATE UNIQUE INDEX IF NOT EXISTS sales_survey_responses_public_key_unique
  ON public.sales_survey_responses (survey_id, public_respondent_key);

-- Zwykły SQL zamiast bloku DO: migracja powtarzalna bez plpgsql.
ALTER TABLE public.sales_survey_responses
  DROP CONSTRAINT IF EXISTS sales_survey_responses_who,
  ADD CONSTRAINT sales_survey_responses_who CHECK (sales_person_id IS NOT NULL OR public_respondent_key IS NOT NULL);
