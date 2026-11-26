import "server-only";
import OpenAI from "openai";

export function openAI() {
  return new OpenAI({ timeout: 25_000, maxRetries: 1, logLevel: "off" });
}
