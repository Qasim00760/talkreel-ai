import { createGeminiGenerator, ModelError } from "./gemini.js";
import { createGroqGenerator } from "./groq.js";
import { createOpenRouterGenerator } from "./openrouter.js";

/** Errors where another provider may still succeed: quota, overload, network, bad output. */
const worthFallback = (err) => !(err instanceof ModelError) || err.status !== 400;

/**
 * Try each provider in order. When one's free quota runs out or it is overloaded,
 * the same request goes to the next. The provider that answered is reported in the result.
 */
export function createFallbackGenerator(providers, { cooldownMs = 60_000, now = Date.now } = {}) {
  let last = providers[0];
  let reason = "";
  const restingUntil = new Map(); // provider -> time; skip a provider that just hit its quota
  async function generate(req, opts) {
    let lastErr;
    reason = "";
    const ready = providers.filter((p) => (restingUntil.get(p) ?? 0) <= now());
    for (const p of ready.length ? ready : providers) {
      try {
        const out = await p(req, opts);
        last = p;
        return out;
      } catch (err) {
        lastErr = err;
        if (!worthFallback(err)) throw err;
        if (err instanceof ModelError && (err.status === 429 || err.status === 503)) restingUntil.set(p, now() + cooldownMs);
        console.warn("Provider failed, trying the next one", p.modelName?.(), err.message);
        reason = `${p.modelName?.() || "first provider"}: ${err.message}`;
      }
    }
    throw lastErr;
  }
  generate.modelName = () => last?.modelName?.() ?? "";
  /** Why the backup answered the last request, or "" when the first provider did. */
  generate.fallbackReason = () => reason;
  return generate;
}

/** Use every provider that has a key: DeepSeek (via OpenRouter) first, then Gemini, then Groq. */
export function createDefaultGenerator(env = process.env) {
  const providers = [];
  if (env.OPENROUTER_API_KEY) providers.push(createOpenRouterGenerator({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || undefined }));
  if (env.GEMINI_API_KEY) providers.push(createGeminiGenerator({ apiKey: env.GEMINI_API_KEY, timeoutMs: Number(env.GEMINI_TIMEOUT_MS) || 20_000 }));
  if (env.GROQ_API_KEY) providers.push(createGroqGenerator({ apiKey: env.GROQ_API_KEY }));
  if (!providers.length) {
    const missing = async () => {
      throw new ModelError("The server has no AI key. Add OPENROUTER_API_KEY, GEMINI_API_KEY or GROQ_API_KEY to .env or to the hosting settings.", 500);
    };
    missing.modelName = () => "";
    return missing;
  }
  return providers.length === 1 ? providers[0] : createFallbackGenerator(providers);
}
