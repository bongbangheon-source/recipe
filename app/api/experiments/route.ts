import { LabSetupError, runLab } from "../../../lib/experiment.ts";
import { ingredientMappings, mappedTerms } from "../../../lib/ingredients.ts";
import { ENHANCED_DEFAULTS, skillLevels, type RecipeRequest } from "../../../lib/recipe-types.ts";
import type { LabCorpus } from "../../../lib/lab-types";

function parseQuery(input: unknown): RecipeRequest | null {
  if (!input || typeof input !== "object") return null;
  const { ingredients, minutes, skill, preferences, excluded } = input as Partial<RecipeRequest>;
  if (typeof ingredients !== "string" || !ingredients.trim() || ingredients.length > 500 ||
      typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440 ||
      !skill || !skillLevels.includes(skill) ||
      typeof preferences !== "string" || preferences.length > 500 ||
      typeof excluded !== "string" || excluded.length > 500) return null;
  return { ingredients: ingredients.trim(), minutes, skill, preferences: preferences.trim(), excluded: excluded.trim() };
}

export const maxDuration = 120;

export async function POST(request: Request) {
  let values: Record<string, unknown>;
  try {
    const input = await readJson(request);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid request");
    values = input as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RequestBodyError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "입력 형식을 확인해 주세요." }, { status: 400 });
  }
  const query = parseQuery(values.query);
  const { corpus = 30, topK = 5, candidateLimit = ENHANCED_DEFAULTS.candidateLimit, semanticWeight = ENHANCED_DEFAULTS.semanticWeight } = values;
  if (!query || ![30, 1000, 5000].includes(corpus as LabCorpus) ||
      typeof topK !== "number" || !Number.isInteger(topK) || topK < 1 || topK > 20 ||
      typeof candidateLimit !== "number" || !Number.isInteger(candidateLimit) || candidateLimit < topK || candidateLimit > 100 ||
      typeof semanticWeight !== "number" || !Number.isFinite(semanticWeight) || semanticWeight < 0 || semanticWeight > 1) {
    return Response.json({ error: "재료, 시간, 난이도 및 검색 설정을 확인해 주세요." }, { status: 400 });
  }
  const pantry = ingredientMappings(query.ingredients);
  const excluded = ingredientMappings(query.excluded);
  const unresolved = [...pantry, ...excluded].filter(item => !item.standard);
  if (unresolved.length || !pantry.length) {
    return Response.json({ error: "비교에 사용할 미확인 재료를 영어 이름으로 바꿔 주세요.", terms: unresolved.map(item => item.term) }, { status: 422 });
  }
  const reservation = reserveRequest("experiment");
  if (reservation.response) return reservation.response;
  try {
    return Response.json(await runLab(query, { pantry: mappedTerms(pantry), excluded: mappedTerms(excluded) },
      corpus as LabCorpus, topK, { candidateLimit, semanticWeight }));
  } catch (error) {
    if (error instanceof LabSetupError) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: "실험 데이터에 연결하지 못했습니다." }, { status: 503 });
  } finally {
    reservation.release();
  }
}
import { readJson, RequestBodyError, reserveRequest } from "../../../lib/api-guard.ts";
