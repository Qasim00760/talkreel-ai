import { ModelError } from "./gemini.js";

export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const URL = "https://api.groq.com/openai/v1/chat/completions";

/** Groq strict mode wants the schema as zod writes it, minus the $schema line. */
function strictSchema(schema) {
  const { $schema, ...rest } = schema;
  return rest;
}

/**
 * Send one prompt to Groq (OpenAI compatible API) and return parsed JSON.
 * Used as the backup when Gemini is out of quota or overloaded.
 */
export function createGroqGenerator({
  apiKey = process.env.GROQ_API_KEY,
  model = process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
  fetchImpl = fetch,
} = {}) {
  async function generate({ system, prompt, schema, temperature }) {
    if (!apiKey) throw new ModelError("The server has no GROQ_API_KEY.", 500);
    let res;
    try {
      res = await fetchImpl(URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature,
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
          response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: strictSchema(schema) } },
          ...(model.startsWith("openai/gpt-oss") && { reasoning_effort: "low" }),
        }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new ModelError("Could not reach Groq. Try again in a moment.", 503);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      console.error("Groq call failed", { status: res.status, detail });
      if (res.status === 401 || res.status === 403) throw new ModelError("Groq rejected the API key. Check GROQ_API_KEY.", 502);
      if (res.status === 429) throw new ModelError("The Groq free tier limit was reached. Wait a minute and try again.", 429);
      throw new ModelError(`Groq is not available right now (${res.status}).`, res.status >= 500 ? 503 : 502);
    }
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content;
    if (!raw) throw new ModelError("Groq returned an empty answer. Try again.");
    try {
      return JSON.parse(raw);
    } catch {
      throw new ModelError("Groq returned malformed JSON. Try again.");
    }
  }
  generate.modelName = () => `groq/${model}`;
  return generate;
}
