import { ModelError } from "./gemini.js";

export const DEFAULT_FISH_MODEL = "fish-audio/s3-pro:free";

/**
 * Fish Audio voices by their Fish voice ids. Fish publishes no voice list on OpenRouter,
 * so if the service refuses a voice id the clip is made again with Fish's default voice.
 */
export const FISH_VOICES = {
  female: "933563129e564b19a115bedd57b7406a", // Aria
  male: "536d3a5e000945adb7038665781a4aca", // Ethan
  deep: "c5f56a6cc2ec4fa8920cb4c5889a3fb7", // Atlas
};

/**
 * Free Fish Audio S3 Pro voice through OpenRouter's speech endpoint. Uses the same OPENROUTER_API_KEY
 * as the script step. Returns an MP3 data URL; the browser turns it into a WAV before the video step.
 */
export function createFishTts({ apiKey, model = DEFAULT_FISH_MODEL, fetchImpl = fetch } = {}) {
  async function call(script, voiceId) {
    const body = { model, input: script, response_format: "mp3", provider: { only: ["fish-audio"] } };
    if (voiceId) body.voice = voiceId;
    return fetchImpl("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://talkreel-ai.vercel.app",
        "X-Title": "TalkReel AI",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  }

  async function reasonOf(res) {
    const detail = await res.text().catch(() => "");
    try {
      return JSON.parse(detail)?.error?.message ?? "";
    } catch {
      return detail.slice(0, 160);
    }
  }

  async function textToSpeech(script, voice = "female") {
    let res;
    try {
      res = await call(script, FISH_VOICES[voice] ?? FISH_VOICES.female);
      // A refused voice id: try once more with Fish's own default voice.
      if (res.status === 400 || res.status === 404 || res.status === 422) {
        console.warn("Fish voice id refused, trying the default voice", res.status, await reasonOf(res));
        res = await call(script, undefined);
      }
    } catch (err) {
      console.error("Fish Audio call failed", String(err?.message ?? err).slice(0, 200));
      throw new ModelError("The free Fish Audio voice did not answer in time.", 503);
    }
    if (!res.ok) {
      const why = await reasonOf(res);
      console.error("Fish Audio call failed", { status: res.status, why });
      if (res.status === 401 || res.status === 403) throw new ModelError("OpenRouter rejected the API key for the Fish Audio voice.", 502);
      if (res.status === 429) throw new ModelError("The free Fish Audio limit on OpenRouter was reached for now.", 429);
      throw new ModelError(`The free Fish Audio voice is not available right now (${res.status}${why ? `: ${why.slice(0, 160)}` : ""}).`, 503);
    }
    const mp3 = Buffer.from(await res.arrayBuffer());
    if (mp3.length < 1000) throw new ModelError("The free Fish Audio voice returned no audio.", 503);
    const type = (res.headers.get("content-type") || "audio/mpeg").split(";")[0];
    return `data:${type.startsWith("audio/") ? type : "audio/mpeg"};base64,${mp3.toString("base64")}`;
  }
  textToSpeech.providerName = () => "Fish Audio S3 Pro";
  return { textToSpeech };
}
