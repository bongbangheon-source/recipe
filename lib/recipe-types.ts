export const skillLevels = ["초급", "중급", "고급"] as const;

export type RecipeRequest = {
  ingredients: string;
  minutes: number;
  skill: (typeof skillLevels)[number];
  preferences: string;
  excluded: string;
};

export type RagMode = "basic" | "enhanced";

export const ENHANCED_DEFAULTS = { candidateLimit: 20, semanticWeight: 0.6 } as const;

export type EnhancedOptions = { candidateLimit: number; semanticWeight: number };
export type IngredientCorrection = { term: string; english: string };
export type StandardIngredients = { pantry: string[]; excluded: string[] };

export type IngredientMapping = {
  term: string;
  standard: string | null;
  status: "standard" | "mapped" | "confirmed" | "unconfirmed";
};

export type EnhancedQuery = StandardIngredients & {
  maxMinutes: number;
  preferredDifficulty: RecipeRequest["skill"];
  preferences: string;
  semanticQuery: string;
};

export type RecipeSource = { id: number; name: string; minutes: number };

export type Recipe = RecipeSource & {
  ingredients: string[];
  steps: string[];
  tags: string[];
};

export type RetrievalCandidate = Recipe & {
  cosine_similarity: number;
  description: string | null;
  normalized_ingredients: string[] | null;
  difficulty_estimate: string | null;
  source_url: string | null;
  source_dataset: string | null;
};

export type GenerationContext = {
  request: RecipeRequest;
  eligibleIds: number[];
  allowSuggestions: boolean;
  standardIngredients?: StandardIngredients;
  candidates: (RetrievalCandidate & { availableIngredients: string[]; missingIngredients: string[] })[];
};

export type RagTrace = {
  mode: RagMode;
  query: string;
  topK: number;
  candidates: (RecipeSource & { cosine_similarity: number })[];
  llmInput: GenerationContext | null;
  selectedIds: number[];
  enhanced?: {
    input: EnhancedQuery;
    options: EnhancedOptions;
    beforeFilter: number;
    afterFilter: number;
    reranked: ScoredCandidate[];
  };
};

export type ScoredCandidate = RecipeSource & {
  cosine_similarity: number;
  semanticScore: number;
  ingredientMatch: number;
  finalScore: number;
  vectorRank: number;
  rerankedRank: number;
  matchedIngredients: number;
  requiredIngredients: number;
};

export type IngredientSuggestion = {
  kind: "quantity" | "substitution";
  ingredient: string;
  suggestion: string;
};

export type RecommendedRecipe = RecipeSource & {
  reason: string;
  difficultyEstimate: "초급" | "중급" | "고급" | null;
  ingredients: string[];
  availableIngredients: string[];
  missingIngredients: string[];
  steps: string[];
  source: { url: string | null; dataset: string | null };
  aiSuggestions: IngredientSuggestion[];
};

export type Recommendation = {
  recommendations: RecommendedRecipe[];
  message: string;
  notice: string;
};

export type RecommendationResponse = Recommendation & { trace: RagTrace };
