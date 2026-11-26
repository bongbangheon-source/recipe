import "server-only";
import { openAI } from "./rag/openai.ts";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;
export class EmbeddingResponseError extends Error {}

export function serializeEmbedding(vector: unknown): string {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS ||
      !vector.every(value => typeof value === "number" && Number.isFinite(value)) ||
      !vector.some(value => value !== 0)) {
    throw new EmbeddingResponseError("Invalid embedding vector");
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
  if (response?.model !== EMBEDDING_MODEL || !Array.isArray(response.data) ||
      response.data.length !== 1 || response.data[0]?.index !== 0) {
    throw new EmbeddingResponseError("Unexpected query embedding response");
  }
  if (response.usage) onUsage?.(response.usage.prompt_tokens);
  return serializeEmbedding(response.data[0].embedding);
}
