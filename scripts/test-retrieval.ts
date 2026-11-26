import assert from "node:assert/strict";
import { buildRecipeQuery, retrieveRecipes, RETRIEVAL_NOTICE } from "../lib/retrieval.ts";

const queries = [
  {
    label: "Korean potatoes, default Top-K",
    query: { ingredients: "감자, 올리브유", preferences: "바삭한 감자 구이", minutes: 25, skill: "초급", excluded: "" },
    count: 5,
  },
  {
    label: "English potatoes, Top-K 3",
    query: { ingredients: "potatoes, olive oil", preferences: "crispy roasted potatoes", minutes: 25, skill: "beginner", excluded: "" },
    topK: 3,
    count: 3,
  },
  {
    label: "Korean beef, time and exclusion as semantic hints",
    query: { ingredients: "소고기, 간장", preferences: "데리야키 소고기", minutes: 1, skill: "초급", excluded: "soy sauce" },
    count: 5,
  },
];

async function main() {
  await assert.rejects(retrieveRecipes(queries[0].query, { topK: 0 }), RangeError);
  console.log(RETRIEVAL_NOTICE);
  for (const { label, query, topK, count } of queries) {
    const text = buildRecipeQuery(query);
    for (const value of [query.ingredients, query.preferences, String(query.minutes), query.skill, query.excluded]) {
      assert.ok(text.includes(value), "A query condition was lost");
    }
    const rows = await retrieveRecipes(query, { topK });
    assert.equal(rows.length, count);
    assert.equal(new Set(rows.map(row => row.id)).size, count);
    assert.ok(rows.every((row, index) =>
      Number.isInteger(row.id) && row.name.length > 0 && row.minutes > 0 &&
      Number.isFinite(row.cosine_similarity) && Math.abs(row.cosine_similarity) <= 1 &&
      (index === 0 || rows[index - 1].cosine_similarity >= row.cosine_similarity) &&
      Array.isArray(row.ingredients) && Array.isArray(row.steps) && Array.isArray(row.tags) &&
      "description" in row && "source_url" in row && "source_dataset" in row));
    console.log(JSON.stringify({
      label, query: text,
      hits: rows.map(({ id, name, minutes, cosine_similarity }) => ({ id, name, minutes, cosine_similarity })),
      exceedsTime: rows.filter(row => row.minutes > query.minutes).length,
      containsExcludedTerm: query.excluded ? rows.filter(row =>
        row.ingredients.some(ingredient => ingredient.toLowerCase().includes(query.excluded))).length : 0,
    }));
  }
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : "Retrieval test failed. Check OpenAI and Neon connectivity.");
  process.exitCode = 1;
});
