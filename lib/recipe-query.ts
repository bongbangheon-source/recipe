import { database } from "./db.ts";
import type { Recipe } from "./recipe-types";

export async function findSimilarRecipes(
  sql: ReturnType<typeof database>,
  vector: string,
  model: string,
  minutes: number,
  excluded: string[],
) {
  // Sorting by similarity keeps the scan exact even if an HNSW index exists.
  const rows = await sql`
    SELECT id, name, minutes, ingredients, steps, tags,
           1 - (embedding <=> ${vector}::vector) AS cosine_similarity
    FROM public.recipes
    WHERE minutes <= ${minutes}
      AND embedding_model = ${model}
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(ingredients || COALESCE(normalized_ingredients, ARRAY[]::text[])) AS i(ingredient)
        CROSS JOIN jsonb_array_elements_text(${JSON.stringify(excluded)}::jsonb) AS e(term)
        WHERE strpos(lower(i.ingredient), lower(e.term)) > 0
      )
    ORDER BY cosine_similarity DESC NULLS LAST, id
    LIMIT 5
  `;
  return rows as (Recipe & { cosine_similarity: number })[];
}
