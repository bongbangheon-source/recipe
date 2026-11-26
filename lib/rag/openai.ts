import "server-only";
import OpenAI from "openai";

export function openAI() {
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY?.trim(), timeout: 25_000, maxRetries: 1, logLevel: "off" });
}
