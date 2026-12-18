import { createElevenLabsClient } from "./elevenlabs.js";
import { createEdgeTts } from "./edge-tts.js";
import { createFishTts } from "./fish-tts.js";
import { createGeminiTts } from "./gemini-tts.js";
import { ModelError } from "./gemini.js";

/**
 * Voice chain: ElevenLabs first (the tool the brief names), then the free Fish Audio voice on OpenRouter,
 * then Gemini TTS, then the free Microsoft Edge voices.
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
        reason ||= err.message; // the first provider's reason is the one the screen reports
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
  if (env.OPENROUTER_API_KEY && env.FISH_TTS !== "off") providers.push(createFishTts({ apiKey: env.OPENROUTER_API_KEY, model: env.FISH_TTS_MODEL || undefined }));
  if (env.GEMINI_API_KEY) providers.push(createGeminiTts({ apiKey: env.GEMINI_API_KEY }));
  if (env.EDGE_TTS !== "off") providers.push(createEdgeTts()); // needs no key; EDGE_TTS=off turns it off
  return createVoiceChain(providers);
}
