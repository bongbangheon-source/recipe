import "server-only";
import { database } from "./db.ts";
import { EMBEDDING_MODEL, embedQuery } from "./embeddings.ts";
import type { RecipeRequest, RetrievalCandidate } from "./recipe-types";

const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 100;
export const RETRIEVAL_NOTICE =
  "검색 후보는 의미 유사도 순입니다. 조리 시간이나 제외 재료 등 필수 조건을 충족하는지 확인해 주세요.";

export type RetrievalQuery = Omit<RecipeRequest, "skill"> & { skill: string };

export type RetrievedRecipe = RetrievalCandidate;
export type RetrievalPhase = "database" | "embedding";
export type RetrievalScope = {
  corpusIds?: number[];
  onEmbeddingUsage?: (tokens: number) => void;
  onPhase?: (phase: RetrievalPhase) => void;
};

export function buildRecipeQuery(request: RetrievalQuery): string {
  const preferences = request.preferences.trim();
  const excluded = request.excluded.trim();
  return [
    `Find a recipe I can make with ${request.ingredients.trim()}.`,
    `I have up to ${request.minutes} minutes and my cooking skill level is ${request.skill.trim()}.`,
    preferences && `I prefer ${preferences}.`,
    excluded && `I want to avoid ${excluded}.`,
  ].filter(Boolean).join(" ");
}

export async function retrieveRecipes(
  request: RetrievalQuery,
  { topK = DEFAULT_TOP_K, corpusIds, onEmbeddingUsage, onPhase }: { topK?: number } & RetrievalScope = {},
): Promise<RetrievedRecipe[]> {
  if (!Number.isInteger(topK) || topK < 1 || topK > MAX_TOP_K) {
    throw new RangeError(`topK must be an integer from 1 to ${MAX_TOP_K}`);
  }
  const sql = database();
  onPhase?.("embedding");
  const vector = await embedQuery(buildRecipeQuery(request), onEmbeddingUsage);
  onPhase?.("database");
  const scope = corpusIds ? JSON.stringify(corpusIds) : null;
  // Sorting the similarity expression keeps the search exact even if an HNSW index exists.
  const rows = await sql`
    SELECT id, name, description, ingredients, normalized_ingredients, minutes, steps, tags,
           difficulty_estimate, source_url, source_dataset,
           1 - (embedding <=> ${vector}::vector) AS cosine_similarity
    FROM public.recipes
    WHERE embedding_model = ${EMBEDDING_MODEL}
      AND (${scope}::jsonb IS NULL OR id IN (
        SELECT value::integer FROM jsonb_array_elements_text(${scope}::jsonb)
      ))
    ORDER BY cosine_similarity DESC NULLS LAST, id
    LIMIT ${topK}
  `;
  return rows as RetrievedRecipe[];
}
