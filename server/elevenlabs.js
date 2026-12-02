import { ModelError } from "./gemini.js";
import { VOICE_IDS } from "./schemas.js";

const URL_BASE = "https://api.elevenlabs.io/v1/text-to-speech";

/**
 * Turn an approved script into speech with ElevenLabs. Returns a base64 data URL
 * (small clips only — a 45-70s script stays well under serverless response limits).
 */
export function createElevenLabsClient({ apiKey = process.env.ELEVENLABS_API_KEY, fetchImpl = fetch } = {}) {
  async function textToSpeech(script, voiceKey = "rachel-warm") {
    if (!apiKey) throw new ModelError("The server has no ELEVENLABS_API_KEY. Add it in the hosting settings.", 500);
    const voiceId = VOICE_IDS[voiceKey] || VOICE_IDS["rachel-warm"];
    let res;
    try {
      res = await fetchImpl(`${URL_BASE}/${voiceId}`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          text: script,
          model_id: "eleven_turbo_v2_5",
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ModelError("Could not reach ElevenLabs. Try again in a moment.", 503);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      console.error("ElevenLabs call failed", { status: res.status, detail });
      if (res.status === 401) throw new ModelError("ElevenLabs rejected the API key. Check ELEVENLABS_API_KEY.", 502);
      if (res.status === 429) throw new ModelError("The ElevenLabs free tier limit was reached for this account. Try a different key or wait for next month.", 429);
      throw new ModelError(`ElevenLabs is not available right now (${res.status}).`, res.status >= 500 ? 503 : 502);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:audio/mpeg;base64,${buf.toString("base64")}`;
  }
  return { textToSpeech };
}
