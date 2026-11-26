CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.recipes (
  id integer PRIMARY KEY,
  name text NOT NULL,
  description text,
  minutes integer NOT NULL CHECK (minutes > 0),
  ingredients text[] NOT NULL,
  normalized_ingredients text[],
  steps text[] NOT NULL,
  tags text[] NOT NULL,
  n_ingredients integer,
  n_steps integer,
  difficulty_estimate text,
  embedding_text text,
  source_url text,
  source_dataset text,
  embedding_model text NOT NULL,
  embedding_hash text,
  embedding vector(1536) NOT NULL
);

-- Add fields to installations created before preprocessing was expanded.
ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS normalized_ingredients text[],
  ADD COLUMN IF NOT EXISTS n_ingredients integer,
  ADD COLUMN IF NOT EXISTS n_steps integer,
  ADD COLUMN IF NOT EXISTS difficulty_estimate text,
  ADD COLUMN IF NOT EXISTS embedding_text text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS source_dataset text,
  ADD COLUMN IF NOT EXISTS embedding_hash text;

CREATE INDEX IF NOT EXISTS recipes_embedding_model_minutes_idx
  ON public.recipes (embedding_model, minutes);
