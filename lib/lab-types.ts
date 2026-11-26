import type { RecipeRequest } from "./recipe-types";

export const LAB_MODEL = "gpt-4.1-mini-2025-04-14";
export const LAB_CONTEXT_WINDOW = 1_047_576;
export const LAB_MAX_OUTPUT = 4_000;
export const LAB_PRICING = { input: 0.4, cached: 0.1, output: 1.6, embedding: 0.02 } as const;
export const LAB_MODES = { A: "LLM Only", B: "Full Context", C: "Basic RAG", D: "Enhanced RAG" } as const;
export type LabMode = keyof typeof LAB_MODES;
export type LabCorpus = 30 | 1000 | 5000;

export type LabRecipe = {
  sourceId: number | null;
  name: string;
  minutes: number;
  ingredients: string[];
  steps: string[];
  reason: string;
};

export type LabEvaluation = {
  matched: number;
  needed: number;
  timePass: boolean;
  excludedMatches: string[];
  evidence: "not-applicable" | "match" | "mismatch" | "missing";
  mismatches: string[];
  sampleNameMatch: boolean | null;
};

export type LabRun = {
  mode: LabMode;
  recipes: (LabRecipe & { evaluation: LabEvaluation })[];
  candidates: { id: number; name: string; cosine: number | null; score?: number }[];
  passedToModel: number[];
  searchMs: number | null;
  totalMs: number;
  estimatedContextTokens: number | null;
  usage: { input: number; cached: number; output: number; embedding: number } | null;
  usd: number | null;
  error?: string;
};

export type LabResult = {
  request: RecipeRequest;
  corpus: LabCorpus;
  model: string;
  corpusCheckMs: number;
  runs: LabRun[];
};
