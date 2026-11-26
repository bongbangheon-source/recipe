import assert from "node:assert/strict";
import { test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { POST as recommend } from "../app/api/recommend/route.ts";
import { POST as experiment } from "../app/api/experiments/route.ts";
import { reserveRequest } from "../lib/api-guard.ts";
import { embedQuery } from "../lib/embeddings.ts";

const potato = {
  id: 1, name: "Fixture potatoes", minutes: 24, description: null,
  ingredients: ["red potatoes", "olive oil", "garlic", "salt"],
  normalized_ingredients: ["red potato", "olive oil", "garlic", "salt"],
  steps: ["Roast the potatoes."], tags: [],
  difficulty_estimate: "intermediate", source_url: null, source_dataset: "https://data.example.test",
  cosine_similarity: 0.4,
};
const chicken = {
  ...potato, id: 2, name: "Fixture chicken", ingredients: ["chicken", "soy sauce"],
  normalized_ingredients: ["chicken", "soy sauce"], steps: ["Cook the chicken."], cosine_similarity: 0.8,
};
const recipes = [potato, chicken, ...Array.from({ length: 28 }, (_, index) => ({
  ...potato, id: index + 3, name: `Fixture recipe ${index + 3}`,
  ingredients: ["ginger"], normalized_ingredients: ["ginger"], steps: ["Grate the ginger."], cosine_similarity: 0.9,
}))];
const key = "fixture-key-never-sent-over-network";
const dbUrl = "postgresql://fixture:fixture-password@db.example.test/fridge";
const calls = [];
let scenario = "normal";

function sqlRows(rows) {
  const keys = Object.keys(rows[0] ?? {});
  return Response.json({
    fields: keys.map(name => ({ name, dataTypeID: 114 })),
    rows: rows.map(row => keys.map(key => JSON.stringify(row[key]))),
  });
}

function fakeResponse(output, usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 0 } }) {
  return Response.json({
    object: "response", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: output }] }],
    output_text: output, usage,
  });
}

const options = { headers: { "Content-Type": "application/json" }, method: "POST" };
const query = { ingredients: "빨간 감자, 올리브유, 마늘, 소금", minutes: 60, skill: "중급", preferences: "바삭한 감자", excluded: "간장" };
const post = (handler, body) => handler(new Request("http://localhost/api/test", { ...options, body: JSON.stringify(body) }));

test("offline integration and boundary checks", async t => {
  const originalFetch = globalThis.fetch;
  const oldNeonFetch = neonConfig.fetchFunction;
  const oldEnvironment = Object.fromEntries(["DATABASE_URL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "LAB_CORPUS_30_IDS"].map(name => [name, process.env[name]]));
  process.env.DATABASE_URL = dbUrl;
  process.env.OPENAI_API_KEY = key;
  process.env.OPENAI_BASE_URL = "https://openai.example.test/v1";
  process.env.LAB_CORPUS_30_IDS = recipes.map(row => row.id).join(",");
  const offline = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body = JSON.parse(options?.body ?? await input.text());
    calls.push({ host: url.hostname, path: url.pathname, body });
    if (url.hostname === "openai.example.test") {
      if (scenario === "auth") return Response.json({ error: { message: key } }, { status: 401 });
      if (scenario === "rate") return Response.json({ error: { message: key } }, { status: 429, headers: { "x-should-retry": "false" } });
      if (url.pathname.endsWith("/embeddings")) return Response.json({
        model: "text-embedding-3-small", usage: { prompt_tokens: 7 },
        data: [{ index: 0, embedding: Array.from({ length: scenario === "bad-vector" ? 1535 : 1536 }, (_, index) => index === 0 ? 1 : 0) }],
      });
      const prompt = JSON.parse(body.input);
      if (scenario === "bad-output") return fakeResponse(JSON.stringify({ selections: [{ id: -1, reason: "Invalid", suggestions: [] }] }));
      if ("eligibleIds" in prompt) return fakeResponse(JSON.stringify({
        selections: [{ id: potato.id, reason: "재료와 조리 시간이 맞습니다.", suggestions: [] }],
      }));
      const { id, name, minutes, ingredients, steps } = potato;
      return fakeResponse(JSON.stringify({ recipes: [{
        sourceId: prompt.recipes ? id : null, name, minutes, ingredients, steps, reason: "조건에 맞습니다.",
      }] }));
    }
    assert.ok(url.hostname.endsWith(".example.test"), "Unexpected external network target");
    const { query, params } = body;
    assert.match(query, /SELECT/i);
    assert.ok(params.length > 0);
    if (query.includes("after_filter")) {
      const noResults = scenario === "empty";
      return sqlRows([{ before_filter: 30, after_filter: noResults ? 0 : 2,
        candidates: noResults ? [] : [recipes[2], potato] }]);
    }
    if (query.includes("AS count")) return sqlRows([{ count: 30 }]);
    if (query.includes("<=>")) return sqlRows([potato, chicken]);
    return sqlRows(recipes);
  };
  globalThis.fetch = offline;
  neonConfig.fetchFunction = offline;
  try {
    await t.test("request media type, size, JSON and input validation", async () => {
      assert.equal((await recommend(new Request("http://localhost", { method: "POST", body: "{}" }))).status, 415);
      assert.equal((await recommend(new Request("http://localhost", { ...options, body: " ".repeat(13000) }))).status, 413);
      assert.equal((await recommend(new Request("http://localhost", { ...options, body: "{" }))).status, 400);
      assert.equal((await post(recommend, { ...query, minutes: 0 })).status, 400);
      assert.equal((await post(recommend, { ...query, mode: "enhanced", excluded: "미등록재료" })).status, 422);
      assert.equal((await post(experiment, { query, topK: 10, candidateLimit: 5 })).status, 400);
      assert.equal(calls.length, 0);
    });
    await t.test("embedding dimensions and Basic source integrity", async () => {
      scenario = "bad-vector";
      await assert.rejects(embedQuery("감자"), /Invalid embedding vector/);
      scenario = "normal";
      const response = await post(recommend, query);
      assert.equal(response.status, 200);
      const { recommendations, trace } = await response.json();
      assert.equal(trace.mode, "basic");
      assert.equal(trace.candidates.length, 2);
      assert.equal(recommendations[0].id, potato.id);
      assert.deepEqual(recommendations[0].steps, potato.steps);
      assert.deepEqual(recommendations[0].ingredients, potato.ingredients);
      assert.deepEqual(recommendations[0].source, { url: potato.source_url, dataset: potato.source_dataset });
      const generation = calls.find(call => call.path.endsWith("/responses"));
      assert.deepEqual(JSON.parse(generation.body.input).eligibleIds, [potato.id]);
    });
    await t.test("Enhanced bound SQL, Korean terms, normalization, rank change and empty filter", async () => {
      const excluded = "간장, chef's salt";
      const response = await post(recommend, { ...query, mode: "enhanced", excluded, minutes: 45 });
      assert.equal(response.status, 200);
      const { trace } = await response.json();
      assert.deepEqual(trace.enhanced.input.pantry, ["red potato", "olive oil", "garlic", "salt"]);
      assert.equal(trace.enhanced.reranked[0].id, potato.id);
      assert.equal(trace.enhanced.reranked[0].ingredientMatch, 1);
      assert.equal(trace.enhanced.reranked[0].vectorRank, 2);
      assert.ok(Math.abs(trace.enhanced.reranked[0].finalScore - 0.82) < 1e-12);
      const sql = calls.find(call => call.body.query?.includes("after_filter")).body;
      assert.match(sql.query, /minutes <= \$\d+/);
      assert.match(sql.query, /NOT EXISTS/);
      assert.match(sql.query, /~ \$\d+::text/);
      assert.ok(!sql.query.includes("chef") && !sql.query.includes("soy sauce"));
      assert.ok(sql.params.some(value => /chef s.*salt|salt.*chef s/.test(String(value)) && String(value).includes("soy sauce")));
      scenario = "empty";
      const empty = await (await post(recommend, { ...query, mode: "enhanced" })).json();
      assert.deepEqual(empty.recommendations, []);
      assert.equal(empty.trace.llmInput, null);
      scenario = "normal";
    });
    await t.test("safe upstream and malformed output errors", async () => {
      for (const [value, status] of [["bad-output", 502], ["auth", 503], ["rate", 429]]) {
        scenario = value;
        const response = await post(recommend, query);
        assert.equal(response.status, status);
        const body = await response.text();
        assert.ok(!body.includes(key) && !body.includes(dbUrl));
        const report = JSON.parse(body);
        assert.match(report.requestId, /^[0-9a-f-]{36}$/);
        assert.equal(report.phase, value === "bad-output" ? "generation" : "embedding");
      }
      scenario = "normal";
    });
    await t.test("Lab A/B/C/D context, usage, costs and quota", async () => {
      const response = await post(experiment, { query });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.deepEqual(result.runs.map(row => row.mode), ["A", "B", "C", "D"]);
      assert.equal(result.runs[0].recipes[0].evaluation.evidence, "not-applicable");
      assert.equal(result.runs[1].passedToModel.length, 30);
      assert.equal(result.runs[1].recipes[0].evaluation.evidence, "match");
      assert.equal(result.runs[2].usage.embedding, 7);
      assert.equal(result.runs[2].usd, (100 * 0.4 + 20 * 1.6 + 7 * 0.02) / 1e6);
      const hold = reserveRequest("experiment");
      assert.ok(hold.release);
      const limited = await post(experiment, { query });
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("Retry-After")) > 0);
      hold.release();
    });
  } finally {
    globalThis.fetch = originalFetch;
    neonConfig.fetchFunction = oldNeonFetch;
    for (const [name, value] of Object.entries(oldEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
