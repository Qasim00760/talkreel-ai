import { ModelError } from "./gemini.js";

export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-v4.1-flash-1214:free";
const URL = "https://openrouter.ai/api/v1/chat/completions";

/** Free providers do not all support strict JSON schemas, so ask for a JSON object and spell the shape out. */
function shapeNote(schema) {
  const keys = Object.keys(schema?.properties ?? {});
  return `\n\nAnswer with one JSON object only, no other text, with ${keys.length === 1 ? "the key" : "the keys"} ${keys.map((k) => `"${k}"`).join(", ")}.`;
}

/** Some models wrap JSON in a code fence; take the object out. */
export function parseJsonObject(raw) {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
}

/**
 * DeepSeek (V4.1 Flash, December 2026 update) through OpenRouter's free tier, an OpenAI-compatible API.
 * Any other OpenRouter model can be used by setting OPENROUTER_MODEL.
 */
export function createOpenRouterGenerator({
  apiKey = process.env.OPENROUTER_API_KEY,
  model = process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL,
  fetchImpl = fetch,
} = {}) {
  async function generate({ system, prompt, schema, temperature }) {
    if (!apiKey) throw new ModelError("The server has no OPENROUTER_API_KEY.", 500);
    let res;
    try {
      res = await fetchImpl(URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Title": "TalkReel AI" },
        body: JSON.stringify({
          model,
          temperature,
          messages: [
            { role: "system", content: system + shapeNote(schema) },
            { role: "user", content: prompt },
          ],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(90_000),
      });
    } catch {
      throw new ModelError("Could not reach OpenRouter. Try again in a moment.", 503);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      console.error("OpenRouter call failed", { status: res.status, model, detail });
      if (res.status === 401 || res.status === 403) throw new ModelError("OpenRouter rejected the API key. Check OPENROUTER_API_KEY.", 502);
      if (res.status === 429) throw new ModelError("The free DeepSeek limit on OpenRouter was reached. Wait a minute and try again.", 429);
      // OpenRouter explains itself, e.g. a free model that needs a privacy setting, or a key credit limit.
      let why = "";
      try {
        why = JSON.parse(detail)?.error?.message ?? "";
      } catch {
        /* not JSON */
      }
      throw new ModelError(`DeepSeek on OpenRouter is not available right now (${res.status}${why ? `: ${why.slice(0, 160)}` : ""}).`, res.status >= 500 ? 503 : 502);
    }
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content;
    if (!raw) throw new ModelError("DeepSeek returned an empty answer. Try again.", 503);
    try {
      return parseJsonObject(raw);
    } catch {
      throw new ModelError("DeepSeek returned malformed JSON. Try again.", 503);
    }
  }
  generate.modelName = () => `openrouter/${model}`;
  return generate;
}
