import { GoogleGenAI } from "@google/genai";

export const DEFAULT_MODEL = "gemini-flash-latest";

export class ModelError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

/** Gemini rejects a few JSON Schema keywords that zod adds. */
export function cleanSchema(schema) {
  if (Array.isArray(schema)) return schema.map(cleanSchema);
  if (schema && typeof schema === "object") {
    const out = {};
    for (const [k, v] of Object.entries(schema)) {
      if (k === "$schema" || k === "additionalProperties") continue;
      out[k] = cleanSchema(v);
    }
    return out;
  }
  return schema;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const versionOf = (name) => (name.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? "0").split(".").map(Number);
const newerFirst = (a, b) => {
  const [x, y] = [versionOf(a), versionOf(b)];
  return y[0] - x[0] || (y[1] ?? 0) - (x[1] ?? 0);
};

/**
 * Order the Flash models a key can use: newest plain Flash first, then older Flash,
 * then Flash Lite, then previews. Model names change often, so the app never relies on one.
 */
export function rankFlashModels(names) {
  const usable = [...new Set(names.map((n) => n.replace(/^models\//, "")).filter((n) => n.startsWith("gemini-")))];
  const plain = usable.filter((n) => /^gemini-[\d.]+-flash$/.test(n)).sort(newerFirst);
  const lite = usable.filter((n) => /^gemini-[\d.]+-flash-lite$/.test(n)).sort(newerFirst);
  const other = usable
    .filter((n) => n.includes("flash") && !plain.includes(n) && !lite.includes(n))
    .filter((n) => !/image|tts|live|audio|embed|thinking|exp/.test(n))
    .sort(newerFirst);
  return [...plain, ...lite, ...other];
}

export const pickFlashModel = (names) => rankFlashModels(names)[0] ?? null;

const statusOf = (err) => err?.status ?? err?.code ?? (err?.name === "TimeoutError" || err?.name === "AbortError" ? 504 : undefined);
const BUSY = new Set([429, 500, 503, 504]);
const MAX_MODELS = 4;

/**
 * Build a function that sends one prompt to Gemini and returns parsed JSON.
 * If a model is missing or overloaded it moves to the next Flash model and remembers the one that worked.
 */
export function createGeminiGenerator({
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || "",
  client: injected,
  retryDelayMs = 1500,
  timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS) || 45_000,
} = {}) {
  let client = injected;
  let candidates = model ? [model] : [];
  let listed = false;
  const noThinking = new Set(); // models that rejected the thinking setting

  async function listModels() {
    if (listed) return;
    listed = true;
    try {
      const names = [];
      for await (const m of await client.models.list({ config: { pageSize: 100 } })) {
        if (!m.supportedActions || m.supportedActions.includes("generateContent")) names.push(m.name);
      }
      candidates = [...new Set([...candidates, ...rankFlashModels(names)])];
    } catch (err) {
      console.error("Could not list Gemini models", statusOf(err));
    }
  }

  async function callOnce(modelName, { system, prompt, schema, temperature, thinkingLevel = "LOW" }) {
    // Gemini 3 and later think before answering. Low thinking keeps each call well inside the hosting time limit.
    const thinking = /^gemini-([3-9]|\d\d)/.test(modelName) && !noThinking.has(modelName);
    let res;
    try {
      res = await client.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          systemInstruction: system,
          temperature,
          responseMimeType: "application/json",
          responseJsonSchema: cleanSchema(schema),
          ...(thinking && { thinkingConfig: { thinkingLevel } }),
          // A stuck call must fail in time for the backup provider to answer.
          abortSignal: AbortSignal.timeout(timeoutMs),
        },
      });
    } catch (err) {
      if (thinking && statusOf(err) === 400 && /thinking/i.test(String(err?.message))) {
        noThinking.add(modelName);
        return callOnce(modelName, { system, prompt, schema, temperature, thinkingLevel });
      }
      throw err;
    }
    const raw = res.text;
    if (!raw) throw new ModelError("The model returned an empty answer. Try again.");
    try {
      return JSON.parse(raw);
    } catch {
      throw new ModelError("The model returned malformed JSON. Try again.");
    }
  }

  async function generate(req, { prefer } = {}) {
    if (!apiKey && !injected) throw new ModelError("The server has no GEMINI_API_KEY. Add it to .env or to the hosting settings.", 500);
    client ??= new GoogleGenAI({ apiKey });
    // A model that just worked for this user, sent back by the browser, saves a cold server from probing.
    if (prefer && /^gemini-[a-z0-9.-]+$/.test(prefer) && candidates[0] !== prefer) candidates = [prefer, ...candidates.filter((c) => c !== prefer)];
    if (!candidates.length) await listModels();
    if (!candidates.length) candidates = [DEFAULT_MODEL];

    let lastErr;
    let timedOut = false;
    for (let i = 0; i < Math.min(candidates.length, MAX_MODELS) && !timedOut; i++) {
      const name = candidates[i];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const out = await callOnce(name, req);
          if (i > 0) candidates = [name, ...candidates.filter((c) => c !== name)]; // keep using the one that worked
          return out;
        } catch (err) {
          if (err instanceof ModelError) throw err;
          lastErr = err;
          const status = statusOf(err);
          console.error("Gemini call failed", { model: name, status, message: String(err?.message).slice(0, 300) });
          if (err?.name === "TimeoutError" || err?.name === "AbortError") {
            timedOut = true; // Gemini is too slow right now; let the backup provider answer instead of waiting again
            break;
          }
          if (status === 400 || status === 401 || status === 403) {
            throw new ModelError(`Gemini rejected the request (${status}). Check the API key in the hosting settings.`, 502);
          }
          // Overloaded: retry once only if there is no other model to move to.
          if (BUSY.has(status) && attempt === 0 && i === candidates.length - 1 && listed) {
            await sleep(retryDelayMs);
            continue;
          }
          break; // missing, still busy or unknown: try the next model
        }
      }
      if (!timedOut && i === candidates.length - 1) await listModels();
    }

    const status = statusOf(lastErr);
    if (status === 429) throw new ModelError("The Gemini free tier limit was reached. Wait a minute and try again.", 429);
    if (BUSY.has(status)) throw new ModelError("Gemini is very busy right now. Wait a minute and try again.", 503);
    if (status === 404) throw new ModelError("No Gemini Flash model is available for this API key.", 502);
    throw new ModelError("Could not reach Gemini. Try again in a moment.");
  }

  generate.modelName = () => candidates[0] ?? "";
  return generate;
}
