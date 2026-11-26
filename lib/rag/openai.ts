import "server-only";
import OpenAI from "openai";

export class OpenAIConfigurationError extends Error {}

export function openAI() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || /[^!-~]/.test(apiKey)) throw new OpenAIConfigurationError();
  return new OpenAI({ apiKey, timeout: 25_000, maxRetries: 1, logLevel: "off" });
}
