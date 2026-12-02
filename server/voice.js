import { createElevenLabsClient } from "./elevenlabs.js";
import { createGeminiTts } from "./gemini-tts.js";
import { ModelError } from "./gemini.js";

/**
 * Voice chain: ElevenLabs first (the tool the brief names), Gemini TTS as the backup.
 * Returns which provider spoke, and why the backup was needed, so the screen can say so.
 */
export function createVoiceChain(providers) {
  async function speak(script, voice) {
    let reason = "";
    let lastErr;
    for (const p of providers) {
      try {
        const audio = await p.textToSpeech(script, voice);
        return { audio, provider: p.textToSpeech.providerName?.() ?? "", fallback: reason };
      } catch (err) {
        lastErr = err;
        reason = err.message;
        console.warn("Voice provider failed, trying the next one", p.textToSpeech.providerName?.(), err.message);
      }
    }
    throw lastErr ?? new ModelError("No voice provider is configured.", 500);
  }
  return { speak };
}

export function createDefaultVoiceChain(env = process.env) {
  const providers = [];
  if (env.ELEVENLABS_API_KEY) providers.push(createElevenLabsClient({ apiKey: env.ELEVENLABS_API_KEY }));
  if (env.GEMINI_API_KEY) providers.push(createGeminiTts({ apiKey: env.GEMINI_API_KEY }));
  return createVoiceChain(providers);
}
