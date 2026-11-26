import "server-only";
import { database } from "./db.ts";
import { EMBEDDING_MODEL, embedQuery } from "./embeddings.ts";
import { exclusionPattern, normalizeIngredient } from "./ingredients.ts";
import { buildRecipeQuery, type RetrievalScope } from "./retrieval.ts";
import type { EnhancedOptions, EnhancedQuery, RecipeRequest, RetrievalCandidate, ScoredCandidate, StandardIngredients } from "./recipe-types.ts";

export function prepareEnhancedQuery(request: RecipeRequest, standard: StandardIngredients): EnhancedQuery {
  return {
    ...standard,
    maxMinutes: request.minutes,
    preferredDifficulty: request.skill,
    preferences: request.preferences,
    semanticQuery: buildRecipeQuery({
      ...request, ingredients: standard.pantry.join(", "), excluded: standard.excluded.join(", "),
    }),
  };
}

export async function retrieveEnhanced(input: EnhancedQuery, options: EnhancedOptions, topK: number, scope: RetrievalScope = {}) {
  const sql = database();
  scope.onPhase?.("embedding");
  const vector = await embedQuery(input.semanticQuery, scope.onEmbeddingUsage);
  scope.onPhase?.("database");
  const pattern = exclusionPattern(input.excluded);
  const ids = scope.corpusIds ? JSON.stringify(scope.corpusIds) : null;
  const [result] = await sql`
    WITH corpus AS (
      SELECT *
      FROM public.recipes
      WHERE embedding_model = ${EMBEDDING_MODEL}
        AND (${ids}::jsonb IS NULL OR id IN (SELECT value::integer FROM jsonb_array_elements_text(${ids}::jsonb)))
    ), eligible AS MATERIALIZED (
      SELECT id, name, description, ingredients, normalized_ingredients, minutes, steps, tags,
             difficulty_estimate, source_url, source_dataset, embedding
      FROM corpus
      WHERE minutes <= ${input.maxMinutes}
        AND NOT EXISTS (
          SELECT 1
          FROM unnest(ingredients || COALESCE(normalized_ingredients, ARRAY[]::text[])) AS terms(ingredient)
          WHERE ${pattern}::text IS NOT NULL
            AND btrim(regexp_replace(lower(normalize(ingredient, NFKC)), '[^[:alnum:]]+', ' ', 'g')) ~ ${pattern}::text
        )
    ), ranked AS (
      SELECT id, name, description, ingredients, normalized_ingredients, minutes, steps, tags,
             difficulty_estimate, source_url, source_dataset,
             1 - (embedding <=> ${vector}::vector) AS cosine_similarity
      FROM eligible
      ORDER BY cosine_similarity DESC NULLS LAST, id
      LIMIT ${options.candidateLimit}
    )
    SELECT (SELECT count(*)::integer FROM corpus) AS before_filter,
           (SELECT count(*)::integer FROM eligible) AS after_filter,
           COALESCE((SELECT jsonb_agg(to_jsonb(ranked) ORDER BY cosine_similarity DESC NULLS LAST, id) FROM ranked), '[]'::jsonb) AS candidates
  `;
  const candidates = result.candidates as RetrievalCandidate[];
  const pantry = new Set(input.pantry);
  const scored = candidates.map((recipe, index) => {
    const needed = new Set(recipe.ingredients.map((ingredient, ingredientIndex) =>
      normalizeIngredient(recipe.normalized_ingredients?.[ingredientIndex] || ingredient)).filter(Boolean));
    const matchedIngredients = [...needed].filter(ingredient => pantry.has(ingredient)).length;
    const ingredientMatch = needed.size ? matchedIngredients / needed.size : 0;
    const semanticScore = (recipe.cosine_similarity + 1) / 2;
    const finalScore = options.semanticWeight * semanticScore + (1 - options.semanticWeight) * ingredientMatch;
    return { recipe, vectorRank: index + 1, semanticScore, ingredientMatch, finalScore, matchedIngredients, requiredIngredients: needed.size };
  }).sort((a, b) => b.finalScore - a.finalScore || a.vectorRank - b.vectorRank);

  const reranked: ScoredCandidate[] = scored.map(({ recipe, ...score }, index) => ({
    id: recipe.id, name: recipe.name, minutes: recipe.minutes, cosine_similarity: recipe.cosine_similarity,
    ...score, rerankedRank: index + 1,
  }));
  return {
    candidates: scored.slice(0, topK).map(({ recipe }) => recipe),
    trace: { input, options, beforeFilter: result.before_filter as number, afterFilter: result.after_filter as number, reranked },
  };
}
