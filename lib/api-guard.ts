import "server-only";

const MAX_BYTES = 12_288;
const MAX_CHARS = 4096;
const WINDOW_MS = 60_000;
const budgets = {
  recommendation: { perMinute: 12, concurrent: 3 },
  experiment: { perMinute: 2, concurrent: 1 },
};
type Endpoint = keyof typeof budgets;
const buckets = new Map<Endpoint, { resetAt: number; used: number; active: number }>();

export class RequestBodyError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new RequestBodyError("JSON 형식으로 요청해 주세요.", 415);
  }
  if (Number(request.headers.get("content-length")) > MAX_BYTES) {
    throw new RequestBodyError("입력 내용이 너무 깁니다.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestBodyError("입력 형식을 확인해 주세요.", 400);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new RequestBodyError("입력 내용이 너무 깁니다.", 413);
      raw += decoder.decode(value, { stream: true });
      if (raw.length > MAX_CHARS) throw new RequestBodyError("입력 내용이 너무 깁니다.", 413);
    }
    return JSON.parse(raw + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("입력 형식을 확인해 주세요.", 400);
  } finally {
    reader.releaseLock();
  }
}

export function reserveRequest(endpoint: Endpoint) {
  const now = Date.now();
  let bucket = buckets.get(endpoint);
  if (bucket === undefined) {
    bucket = { resetAt: now + WINDOW_MS, used: 0, active: 0 };
    buckets.set(endpoint, bucket);
  }
  if (now >= bucket.resetAt) {
    bucket.resetAt = now + WINDOW_MS;
    bucket.used = 0;
  }
  const { perMinute, concurrent } = budgets[endpoint];
  if (bucket.used >= perMinute || bucket.active >= concurrent) {
    const retryAfter = bucket.used >= perMinute ? Math.ceil((bucket.resetAt - now) / 1000) : 2;
    return { response: Response.json({ error: "요청이 많습니다. 잠시 후 다시 시도해 주세요." }, {
      status: 429, headers: { "Retry-After": String(retryAfter) },
    }) };
  }
  bucket.used += 1;
  bucket.active += 1;
  const reservation = bucket;
  return { release: () => { reservation.active -= 1; } };
}
