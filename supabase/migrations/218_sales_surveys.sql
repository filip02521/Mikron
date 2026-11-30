-- Ankiety dla handlowców: zakupy układają pytania (jsonb), handlowcy odpowiadają raz na ankietę
-- (mogą zmienić odpowiedź do zamknięcia), wyniki po zamknięciu widzą handlowcy i zakupy.
-- Zamknięcie po terminie liczy aplikacja przy odczycie (status 'open' + closes_at w przeszłości) — bez crona.

CREATE TABLE IF NOT EXISTS public.sales_surveys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  intro text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 4000),
  questions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(questions) = 'array'),
  -- Anonimowa: wyniki nikomu nie pokazują, kto co odpowiedział (pilnuje warstwa odczytu).
  anonymous boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  closes_at timestamptz NULL,
  created_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz NULL,
  closed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sales_surveys_status_idx ON public.sales_surveys (status, closes_at);

CREATE TABLE IF NOT EXISTS public.sales_survey_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id uuid NOT NULL REFERENCES public.sales_surveys(id) ON DELETE CASCADE,
  sales_person_id uuid NOT NULL REFERENCES public.sales_people(id) ON DELETE CASCADE,
  profile_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object'),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (survey_id, sales_person_id)
);

CREATE INDEX IF NOT EXISTS sales_survey_responses_person_idx ON public.sales_survey_responses (sales_person_id);

ALTER TABLE public.sales_surveys DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_survey_responses DISABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'ontime_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_surveys TO ontime_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_survey_responses TO ontime_app;
  END IF;
END
$$;
