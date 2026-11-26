import { ENHANCED_DEFAULTS, skillLevels, type EnhancedOptions, type IngredientCorrection, type RagTrace, type RecipeRequest, type RecommendationResponse, type StandardIngredients } from "../../../lib/recipe-types.ts";
import { generateRecommendation, GenerationFormatError } from "../../../lib/generation.ts";
import { buildRecipeQuery, retrieveRecipes, type RetrievalPhase } from "../../../lib/retrieval.ts";
import { EmbeddingResponseError } from "../../../lib/embeddings.ts";
import { OpenAIConfigurationError } from "../../../lib/rag/openai.ts";
import { prepareEnhancedQuery, retrieveEnhanced } from "../../../lib/enhanced-retrieval.ts";
import { ingredientMappings, mappedTerms } from "../../../lib/ingredients.ts";

type RequestOptions = {
  mode?: unknown;
  candidateLimit?: unknown;
  semanticWeight?: unknown;
  corrections?: unknown;
};

const knownProviderCodes = new Set([
  "invalid_api_key", "insufficient_quota", "model_not_found", "rate_limit_exceeded",
  "project_spend_limit_exceeded", "organization_spend_limit_exceeded",
]);

function reportFailure(phase: RetrievalPhase | "generation", error: unknown) {
  const requestId = crypto.randomUUID();
  const provider = error instanceof OpenAI.APIError ? error : undefined;
  const dbCode = phase === "database" && error && typeof error === "object" && "code" in error &&
    typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : undefined;
  const code = provider?.code && knownProviderCodes.has(provider.code) ? provider.code
    : dbCode ?? (
      error instanceof OpenAIConfigurationError ? "openai_key_missing_or_malformed" :
      error instanceof OpenAI.APIConnectionTimeoutError ? "openai_timeout" :
      error instanceof OpenAI.APIConnectionError ? "openai_connection_failed" :
      error instanceof EmbeddingResponseError ? "invalid_embedding_response" :
      error instanceof GenerationFormatError ? "invalid_model_response" : "unclassified"
    );
  console.warn(JSON.stringify({ event: "recommendation_failed", requestId, phase, code, status: provider?.status }));
  return { requestId, phase };
}

function isCorrection(value: unknown): value is IngredientCorrection {
  if (!value || typeof value !== "object") return false;
  const { term, english } = value as Partial<IngredientCorrection>;
  return typeof term === "string" && term.length > 0 && term.length <= 500 &&
    typeof english === "string" && english.length <= 80;
}

function isRecipeRequest(value: unknown): value is RecipeRequest & RequestOptions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { ingredients, minutes, skill, preferences, excluded } = value as Partial<RecipeRequest>;
  return typeof ingredients === "string" && ingredients.trim().length > 0 && ingredients.length <= 500
    && typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440
    && skill !== undefined && skillLevels.includes(skill)
    && typeof preferences === "string" && preferences.length <= 500
    && typeof excluded === "string" && excluded.length <= 500;
}

export async function POST(request: Request) {
  let input: unknown;
  try {
    input = await readJson(request);
  } catch (error) {
    if (error instanceof RequestBodyError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "입력 형식을 확인해 주세요." }, { status: 400 });
  }
  if (!isRecipeRequest(input)) {
    return Response.json({ error: "재료, 조리 시간과 요리 실력을 확인해 주세요." }, { status: 400 });
  }
  const mode = input.mode === undefined ? "basic" : input.mode;
  if (mode !== "basic" && mode !== "enhanced") {
    return Response.json({ error: "Basic 또는 Enhanced 검색 모드를 선택해 주세요." }, { status: 400 });
  }
  const recipeRequest = {
    ingredients: input.ingredients.trim(), minutes: input.minutes, skill: input.skill,
    preferences: input.preferences.trim(), excluded: input.excluded.trim(),
  };
  let options: EnhancedOptions = ENHANCED_DEFAULTS;
  let standard: StandardIngredients | undefined;
  if (mode === "enhanced") {
    const candidateLimit = input.candidateLimit ?? ENHANCED_DEFAULTS.candidateLimit;
    const semanticWeight = input.semanticWeight ?? ENHANCED_DEFAULTS.semanticWeight;
    const corrections = input.corrections ?? [];
    if (typeof candidateLimit !== "number" || !Number.isInteger(candidateLimit) || candidateLimit < 5 || candidateLimit > 100 ||
        typeof semanticWeight !== "number" || !Number.isFinite(semanticWeight) || semanticWeight < 0 || semanticWeight > 1 ||
        !Array.isArray(corrections) || !corrections.every(isCorrection) ||
        new Set(corrections.map(({ term }) => term)).size !== corrections.length) {
      return Response.json({ error: "후보 수, 가중치 또는 재료 확인 정보를 확인해 주세요." }, { status: 400 });
    }
    options = { candidateLimit, semanticWeight };
    const pantry = ingredientMappings(recipeRequest.ingredients, corrections);
    const excluded = ingredientMappings(recipeRequest.excluded, corrections);
    const unresolved = [...pantry, ...excluded].filter(({ standard }) => standard === null);
    if (unresolved.length) {
      return Response.json({ error: "확인이 필요한 재료의 영어 이름을 입력해 주세요.", unresolved }, { status: 422 });
    }
    standard = { pantry: mappedTerms(pantry), excluded: mappedTerms(excluded) };
    if (!standard.pantry.length) return Response.json({ error: "보유 재료를 추가해 주세요." }, { status: 400 });
  }
  const reservation = reserveRequest("recommendation");
  if (reservation.response) return reservation.response;
  const failureContext: { phase: RetrievalPhase | "generation" } = { phase: "database" };
  const onPhase = (phase: RetrievalPhase) => { failureContext.phase = phase; };
  try {
    const topK = 5;
    const enhanced = standard
      ? await retrieveEnhanced(prepareEnhancedQuery(recipeRequest, standard), options, topK, { onPhase })
      : undefined;
    const candidates = enhanced?.candidates ?? await retrieveRecipes(recipeRequest, { topK, onPhase });
    failureContext.phase = "generation";
    const { llmInput, ...result } = await generateRecommendation(recipeRequest, candidates, standard);
    const trace: RagTrace = {
      mode, query: enhanced?.trace.input.semanticQuery ?? buildRecipeQuery(recipeRequest), topK,
      candidates: candidates.map(({ id, name, minutes, cosine_similarity }) => ({ id, name, minutes, cosine_similarity })),
      llmInput, selectedIds: result.recommendations.map(recipe => recipe.id),
      enhanced: enhanced?.trace,
    };
    const response: RecommendationResponse = {
      ...result, trace,
    };
    return Response.json(response);
  } catch (error) {
    const failure = reportFailure(failureContext.phase, error);
    if (error instanceof OpenAI.RateLimitError) {
      return Response.json({ error: "추천 제공자의 호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.", ...failure }, { status: 429 });
    }
    if (error instanceof GenerationFormatError) {
      return Response.json({ error: "추천 응답 형식을 확인하지 못했습니다. 다시 시도해 주세요.", ...failure }, { status: 502 });
    }
    const message = { database: "레시피 DB 조회에 실패했습니다.", embedding: "검색어 임베딩에 실패했습니다.", generation: "추천 생성에 실패했습니다." };
    return Response.json({ error: message[failure.phase], ...failure }, { status: 503 });
  } finally {
    reservation.release();
  }
}
import { readJson, RequestBodyError, reserveRequest } from "../../../lib/api-guard.ts";
import OpenAI from "openai";
