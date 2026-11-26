import "server-only";
import { openAI } from "./rag/openai.ts";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;

export function serializeEmbedding(vector: unknown): string {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS ||
      !vector.every(value => typeof value === "number" && Number.isFinite(value)) ||
      !vector.some(value => value !== 0)) {
    throw new Error("Invalid embedding vector");
  }
  return JSON.stringify(vector);
}

export async function embedQuery(text: string, onUsage?: (tokens: number) => void): Promise<string> {
  const response = await openAI().embeddings.create({
    model: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    encoding_format: "float",
    input: text,
  });
  onUsage?.(response.usage.prompt_tokens);
  if (response.model !== EMBEDDING_MODEL || response.data.length !== 1 || response.data[0].index !== 0) {
    throw new Error("Unexpected query embedding response");
  }
  return serializeEmbedding(response.data[0].embedding);
}
