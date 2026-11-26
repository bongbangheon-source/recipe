import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { setTimeout } from "node:timers/promises";
import { getEncoding } from "js-tiktoken";
import OpenAI from "openai";
import { database } from "../lib/db.ts";
import { EMBEDDING_DIMENSIONS as DIMENSIONS, EMBEDDING_MODEL as MODEL, serializeEmbedding } from "../lib/embeddings.ts";
import { findSimilarRecipes } from "../lib/recipe-query.ts";
import type { Recipe } from "../lib/recipe-types";

const BATCH_SIZE = 32;
const DEFAULT_INPUT = "data/processed/recipes_sample.json";

type InputRecipe = Recipe & {
  description: string | null;
  normalized_ingredients: string[];
  n_ingredients: number;
  n_steps: number;
  difficulty_estimate: string;
  embedding_text: string;
  source_url: string | null;
  source_dataset: string;
};
type Prepared = InputRecipe & { embedding_hash: string };
type Database = ReturnType<typeof database>;

function idsJson(batch: Prepared[]) {
  return JSON.stringify(batch.map(({ id }) => id));
}

async function retryDb<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const issue = error as { code?: string; sourceError?: unknown };
      const transient = Boolean(issue.sourceError) ||
        /^(08...|40001|40P01|53300|57P0[123])$/.test(issue.code ?? "");
      if (!transient || attempt === 3) throw error;
      await setTimeout(500 * 2 ** (attempt - 1));
    }
  }
}

async function loadStored(sql: Database, batch: Prepared[]) {
  return retryDb(() => sql`
    SELECT id, embedding_model, embedding_hash, embedding::text AS vector
    FROM public.recipes
    WHERE id IN (SELECT value::integer FROM jsonb_array_elements_text(${idsJson(batch)}::jsonb))
  `);
}

async function saveBatch(sql: Database, rows: (Prepared & { vector: string })[]) {
  await retryDb(() => sql`
    INSERT INTO public.recipes (
      id, name, description, ingredients, normalized_ingredients, minutes, steps, tags,
      n_ingredients, n_steps, difficulty_estimate, embedding_text, source_url, source_dataset,
      embedding_model, embedding_hash, embedding
    )
    SELECT id, name, description, ingredients, normalized_ingredients, minutes, steps, tags,
      n_ingredients, n_steps, difficulty_estimate, embedding_text, source_url, source_dataset,
      ${MODEL}, embedding_hash, vector::vector(1536)
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      id integer, name text, description text, ingredients text[], normalized_ingredients text[],
      minutes integer, steps text[], tags text[], n_ingredients integer, n_steps integer,
      difficulty_estimate text, embedding_text text, source_url text, source_dataset text,
      embedding_hash text, vector text
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, description = EXCLUDED.description, minutes = EXCLUDED.minutes,
      ingredients = EXCLUDED.ingredients, normalized_ingredients = EXCLUDED.normalized_ingredients,
      steps = EXCLUDED.steps, tags = EXCLUDED.tags, n_ingredients = EXCLUDED.n_ingredients,
      n_steps = EXCLUDED.n_steps, difficulty_estimate = EXCLUDED.difficulty_estimate,
      embedding_text = EXCLUDED.embedding_text, source_url = EXCLUDED.source_url,
      source_dataset = EXCLUDED.source_dataset, embedding_model = EXCLUDED.embedding_model,
      embedding_hash = EXCLUDED.embedding_hash, embedding = EXCLUDED.embedding
  `);
}

async function verify(sql: Database, recipes: Prepared[]) {
  const stored = await loadStored(sql, recipes);
  const byId = new Map(stored.map(row => [row.id, row]));
  const metadataRows = await retryDb(() => sql`
    SELECT id, to_jsonb(r) - 'embedding' AS metadata
    FROM public.recipes AS r
    WHERE id IN (SELECT value::integer FROM jsonb_array_elements_text(${idsJson(recipes)}::jsonb))
  `);
  const metadataById = new Map(metadataRows.map(row => [row.id, row.metadata]));
  for (const recipe of recipes) {
    const row = byId.get(recipe.id);
    if (row?.embedding_model !== MODEL || row.embedding_hash !== recipe.embedding_hash) {
      throw new Error("Stored embedding metadata mismatch");
    }
    serializeEmbedding(JSON.parse(row.vector));
    const metadata = metadataById.get(recipe.id);
    if (Object.entries(recipe).some(([key, value]) =>
      JSON.stringify(metadata?.[key]) !== JSON.stringify(value))) {
      throw new Error("Stored recipe metadata mismatch");
    }
  }

  const anchor = recipes[0];
  const vector = byId.get(anchor.id)?.vector as string;
  const matches = await findSimilarRecipes(sql, vector, MODEL, anchor.minutes, []);
  const self = matches.find(row => row.id === anchor.id);
  if (!self || self.cosine_similarity < 0.99999 ||
      matches.some(row => row.minutes > anchor.minutes)) {
    throw new Error("Vector or time filter verification failed");
  }
  const term = anchor.ingredients[0].trim().toLowerCase();
  const filtered = await findSimilarRecipes(sql, vector, MODEL, anchor.minutes, [term]);
  if (filtered.some(row => row.id === anchor.id ||
      row.ingredients.some(ingredient => ingredient.toLowerCase().includes(term)))) {
    throw new Error("Exclusion filter verification failed");
  }
  console.log(JSON.stringify({
    verifiedRows: stored.length, dimensions: DIMENSIONS, anchorId: anchor.id,
    cosineSimilarity: self.cosine_similarity, neighbors: matches.map(row => row.id),
    metadata: "passed", timeFilter: "passed", exclusionFilter: "passed",
  }));
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { estimate: { type: "boolean" }, verify: { type: "boolean" } },
  });
  if (positionals.length > 1 || (values.estimate && values.verify)) throw new Error("Invalid arguments");
  const positional = positionals[0];
  // Preserve the previous db:import numeric limit; filenames select the new input files.
  const limit = positional && /^\d+$/.test(positional) ? Number(positional) : undefined;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error("Invalid limit");
  const file = limit === undefined ? positional ?? DEFAULT_INPUT : "data/processed/recipes.json";
  const input = JSON.parse(await readFile(file, "utf8")) as InputRecipe[];
  if (!Array.isArray(input) || !input.length) throw new Error("Input must be a nonempty array");

  const encoding = getEncoding("cl100k_base");
  const seen = new Set<number>();
  let estimatedTokens = 0;
  const recipes: Prepared[] = input.slice(0, limit).map(recipe => {
    if (!Number.isSafeInteger(recipe.id) || recipe.id < 1 || seen.has(recipe.id) ||
        typeof recipe.embedding_text !== "string" || !recipe.embedding_text.trim()) {
      throw new Error("Invalid or duplicate recipe ID or missing embedding_text");
    }
    const tokens = encoding.encode(recipe.embedding_text, [], []).length;
    if (tokens > 8192) throw new Error(`Recipe ${recipe.id} exceeds the model input limit`);
    estimatedTokens += tokens;
    seen.add(recipe.id);
    return { ...recipe, embedding_hash: createHash("sha256").update(recipe.embedding_text).digest("hex") };
  });
  if (values.estimate) {
    console.log(JSON.stringify({
      model: MODEL, recipes: recipes.length, estimatedTokens,
      usdPerMillionTokens: 0.02, estimatedUsd: estimatedTokens * 0.02 / 1_000_000,
    }));
    return;
  }

  const sql = database();
  let openai: OpenAI | undefined;
  const totals = { total: recipes.length, processed: 0, embedded: 0, reused: 0, failed: 0, apiInputTokens: 0 };
  for (let index = 0; index < recipes.length; index += BATCH_SIZE) {
    const batch = recipes.slice(index, index + BATCH_SIZE);
    let stage = "read";
    try {
      const existing = new Map((await loadStored(sql, batch)).map(row => [row.id, row]));
      const vectors = new Map<number, string>();
      const pending = batch.filter(recipe => {
        const row = existing.get(recipe.id);
        if (row?.embedding_model !== MODEL || row.embedding_hash !== recipe.embedding_hash) return true;
        vectors.set(recipe.id, serializeEmbedding(JSON.parse(row.vector)));
        return false;
      });
      if (pending.length) {
        stage = "embed";
        openai ??= new OpenAI({ maxRetries: 4, timeout: 30_000, logLevel: "off" });
        const response = await openai.embeddings.create({
          model: MODEL, dimensions: DIMENSIONS, encoding_format: "float",
          input: pending.map(recipe => recipe.embedding_text),
        });
        totals.apiInputTokens += response.usage.prompt_tokens;
        if (response.model !== MODEL || response.data.length !== pending.length) {
          throw new Error("Unexpected embedding response");
        }
        const indices = new Set<number>();
        for (const item of response.data) {
          const recipe = pending[item.index];
          if (!recipe || indices.has(item.index)) throw new Error("Invalid embedding index");
          indices.add(item.index);
          vectors.set(recipe.id, serializeEmbedding(item.embedding));
        }
      }
      stage = "write";
      await saveBatch(sql, batch.map(recipe => ({ ...recipe, vector: vectors.get(recipe.id)! })));
      totals.embedded += pending.length;
      totals.reused += batch.length - pending.length;
    } catch (error) {
      totals.failed += batch.length;
      const status = error instanceof OpenAI.APIError ? error.status : undefined;
      console.error(JSON.stringify({ failedAt: stage, recipeIds: batch.map(({ id }) => id), status }));
    }
    totals.processed += batch.length;
    console.log(JSON.stringify(totals));
  }
  if (totals.failed) process.exitCode = 1;
  else if (values.verify) await verify(sql, recipes);
}

main().catch(error => {
  console.error(error instanceof Error && /^(Invalid or duplicate|Recipe \d+ exceeds|Input must)/.test(error.message)
    ? error.message
    : "Embedding command failed. Check the input, credentials, or verification options.");
  process.exitCode = 1;
});
