import Replicate from "replicate";
import { parseDataUrl } from "./audio.js";
import { ModelError } from "./gemini.js";

/**
 * SadTalker is a community model, so it must be called by version id (the model-name endpoint only
 * works for Replicate's "official" models). Pinned to a version whose inputs are documented; override
 * with REPLICATE_SADTALKER_VERSION if Replicate retires it.
 */
export const SADTALKER_VERSION = "a519cc0cfebaaeade068b23899165a11ec76aaa1d2b313d40d214f204ec957a3";

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/wav": "wav", "audio/x-wav": "wav" };

/** Turn a data URL into a named file, because SadTalker picks how to read a file from its extension. */
function toFile(dataUrl, base) {
  const { mime, bytes } = parseDataUrl(dataUrl);
  const ext = EXT[mime];
  if (!ext) throw new ModelError(`Unsupported file type for the video model: ${mime}.`, 400);
  return new File([bytes], `${base}.${ext}`, { type: mime });
}

function explain(err) {
  const status = err?.response?.status;
  const detail = String(err?.message ?? "").slice(0, 300);
  console.error("Replicate call failed", { status, detail });
  if (status === 401) return new ModelError("Replicate rejected the API token. Check REPLICATE_API_TOKEN.", 502);
  if (status === 402) return new ModelError("Replicate has no credit on this account. Buy prepaid credit at replicate.com/account/billing (a card alone is not enough).", 402);
  if (status === 429) return new ModelError("Replicate is rate limiting this account. Wait a minute and try again.", 429);
  if (status === 404 || status === 422) return new ModelError(`Replicate could not run SadTalker (${status}). ${detail}`, 502);
  return new ModelError("Could not reach Replicate. Try again in a moment.", 503);
}

/**
 * Submits a photo + voice clip to SadTalker on Replicate and returns a job id. Generation takes 1-3 minutes,
 * so the browser polls checkStatus() instead of a serverless function waiting.
 */
export function createReplicateClient({ apiKey = process.env.REPLICATE_API_TOKEN, version = process.env.REPLICATE_SADTALKER_VERSION || SADTALKER_VERSION, client: injected } = {}) {
  let client = injected;
  const get = () => {
    if (!apiKey && !injected) throw new ModelError("The server has no REPLICATE_API_TOKEN.", 500);
    return (client ??= new Replicate({ auth: apiKey, fileEncodingStrategy: "upload" }));
  };

  async function submit({ photo, audio }) {
    const replicate = get();
    const input = {
      source_image: toFile(photo, "photo"),
      driven_audio: toFile(audio, "voice"),
      preprocess: "full", // keep head and shoulders, not a tight face crop
      still_mode: true, // natural, mostly still head; recommended with "full"
      use_enhancer: false, // faster and cheaper; face enhancement adds a lot of run time
      use_eyeblink: true,
      size_of_image: 256,
    };
    try {
      const p = await replicate.predictions.create({ version, input });
      return { jobId: p.id, status: p.status };
    } catch (err) {
      if (err instanceof ModelError) throw err;
      throw explain(err);
    }
  }

  async function checkStatus(jobId) {
    let p;
    try {
      p = await get().predictions.get(jobId);
    } catch (err) {
      throw explain(err);
    }
    if (p.status === "failed") throw new ModelError(`The talking-video model failed: ${String(p.error ?? "unknown error").slice(0, 300)}`, 502);
    if (p.status === "canceled") throw new ModelError("The video job was canceled.", 502);
    const output = typeof p.output === "string" ? p.output : Array.isArray(p.output) ? p.output.at(-1) : null;
    return { status: p.status, output: p.status === "succeeded" ? output : null };
  }

  return { submit, checkStatus };
}
