import { ModelError } from "./gemini.js";

const MODEL = "cjwbw/sadtalker";
const API = "https://api.replicate.com/v1";

/**
 * Submits a photo + voice recording to SadTalker (hosted on Replicate) and returns a job id.
 * Uses the model's "latest version" endpoint so a stale, hardcoded version hash never breaks the app.
 * Generation takes roughly 1-3 minutes, so this never blocks a serverless function: the client polls
 * checkStatus() every few seconds instead.
 */
export function createReplicateClient({ apiKey = process.env.REPLICATE_API_TOKEN, fetchImpl = fetch } = {}) {
  function headers() {
    if (!apiKey) throw new ModelError("The server has no REPLICATE_API_TOKEN. Add it in the hosting settings.", 500);
    return { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  }

  async function submit({ photo, audio }) {
    let res;
    try {
      res = await fetchImpl(`${API}/models/${MODEL}/predictions`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          input: {
            source_image: photo,
            driven_audio: audio,
            preprocess: "full", // keep head and shoulders in frame, not just a tight face crop
            still: true, // natural, mostly-still body with a talking face — matches the brief
            enhancer: "gfpgan",
          },
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ModelError("Could not reach Replicate. Try again in a moment.", 503);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("Replicate submit failed", { status: res.status, data });
      if (res.status === 401) throw new ModelError("Replicate rejected the API token. Check REPLICATE_API_TOKEN.", 502);
      if (res.status === 402 || res.status === 429) throw new ModelError("Replicate's free credits are used up for this account. Try a different token.", 429);
      throw new ModelError(data?.detail || `Replicate is not available right now (${res.status}).`, res.status >= 500 ? 503 : 502);
    }
    return { jobId: data.id, status: data.status };
  }

  async function checkStatus(jobId) {
    let res;
    try {
      res = await fetchImpl(`${API}/predictions/${jobId}`, { headers: headers(), signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new ModelError("Could not reach Replicate. Try again in a moment.", 503);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ModelError(data?.detail || `Replicate is not available right now (${res.status}).`, res.status >= 500 ? 503 : 502);
    if (data.status === "failed") throw new ModelError(`The talking-video model failed: ${data.error || "unknown error"}.`, 502);
    return { status: data.status, output: typeof data.output === "string" ? data.output : null };
  }

  return { submit, checkStatus };
}
