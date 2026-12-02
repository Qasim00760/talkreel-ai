import { pcmToWav, TARGET_RATE, wavDataUrl } from "./audio.js";
import { ModelError } from "./gemini.js";

const API = "https://api.elevenlabs.io/v1";

/**
 * Current ElevenLabs default voices. The older Rachel/Bella IDs are "legacy" voices that
 * free accounts can no longer use through the API (they return 402).
 */
export const ELEVEN_VOICES = {
  female: "EXAVITQu4vr4xnSDxMaL", // Sarah
  male: "JBFqnCBsd6RMkjVDRZzb", // George
  deep: "pNInz6obpgDQGcFmaJgB", // Adam
};

/** Pull ElevenLabs' own reason out of an error body, e.g. "paid_plan_required: ...". */
function reasonOf(body) {
  const d = body?.detail;
  if (!d) return "";
  if (typeof d === "string") return d;
  return [d.status, d.message].filter(Boolean).join(": ");
}

/**
 * Turn an approved script into speech with ElevenLabs. Returns a WAV data URL (SadTalker does not take MP3).
 * If the chosen voice is refused, it retries once with a default voice this account can actually use.
 */
export function createElevenLabsClient({ apiKey = process.env.ELEVENLABS_API_KEY, fetchImpl = fetch } = {}) {
  async function call(voiceId, script) {
    let res;
    try {
      res = await fetchImpl(`${API}/text-to-speech/${voiceId}?output_format=pcm_16000`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          text: script,
          model_id: "eleven_flash_v2_5", // cheapest model: half the credits per character
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ModelError("Could not reach ElevenLabs.", 503);
    }
    if (res.ok) return pcmToWav(Buffer.from(await res.arrayBuffer()), TARGET_RATE);
    const body = await res.json().catch(() => ({}));
    const reason = reasonOf(body);
    console.error("ElevenLabs call failed", { status: res.status, voiceId, reason });
    const err = new ModelError(`ElevenLabs refused the request (${res.status}${reason ? `: ${reason}` : ""}).`, res.status === 429 ? 429 : 502);
    err.providerStatus = res.status;
    throw err;
  }

  /** First default ("premade") voice the account can see, used when a hardcoded voice is refused. */
  async function firstDefaultVoice() {
    try {
      const res = await fetchImpl(`${API}/voices`, { headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return null;
      const data = await res.json();
      return data.voices?.find((v) => v.category === "premade")?.voice_id ?? null;
    } catch {
      return null;
    }
  }

  async function textToSpeech(script, voice = "female") {
    if (!apiKey) throw new ModelError("The server has no ELEVENLABS_API_KEY.", 500);
    const voiceId = ELEVEN_VOICES[voice] ?? ELEVEN_VOICES.female;
    try {
      return wavDataUrl(await call(voiceId, script));
    } catch (err) {
      // 402/404 can mean "this voice is not available on your plan"; try a voice the account lists as its own default.
      if (err.providerStatus === 402 || err.providerStatus === 404) {
        const fallbackId = await firstDefaultVoice();
        if (fallbackId && fallbackId !== voiceId) return wavDataUrl(await call(fallbackId, script));
      }
      throw err;
    }
  }

  textToSpeech.providerName = () => "ElevenLabs";
  return { textToSpeech };
}
