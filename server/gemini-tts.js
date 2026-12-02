import { GoogleGenAI } from "@google/genai";
import { pcmToWav, resamplePcm, TARGET_RATE, wavDataUrl } from "./audio.js";
import { ModelError } from "./gemini.js";

/** Gemini prebuilt voices that match the three voice choices in the app. */
const GEMINI_VOICES = { female: "Aoede", male: "Charon", deep: "Orus" };
const FALLBACK_MODELS = ["gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];

const statusOf = (err) => err?.status ?? err?.code;

/** Newest Flash TTS model first. TTS model names change between releases, so they are discovered, not hardcoded. */
export function rankTtsModels(names) {
  const v = (n) => (n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? "0").split(".").map(Number);
  return [...new Set(names.map((n) => n.replace(/^models\//, "")))]
    .filter((n) => n.startsWith("gemini-") && n.includes("tts") && n.includes("flash"))
    .sort((a, b) => v(b)[0] - v(a)[0] || (v(b)[1] ?? 0) - (v(a)[1] ?? 0) || Number(a.includes("preview")) - Number(b.includes("preview")));
}

/**
 * Backup voice: Gemini text-to-speech on the same GEMINI_API_KEY. Used only when ElevenLabs refuses
 * (free tier limit, plan restriction, or an "unusual activity" block on shared hosting IPs).
 */
export function createGeminiTts({ apiKey = process.env.GEMINI_API_KEY, client: injected } = {}) {
  let client = injected;
  let models = null;

  async function candidates() {
    if (models) return models;
    const names = [];
    try {
      for await (const m of await client.models.list({ config: { pageSize: 100 } })) names.push(m.name);
    } catch (err) {
      console.error("Could not list Gemini TTS models", statusOf(err));
    }
    models = [...new Set([...rankTtsModels(names), ...FALLBACK_MODELS])];
    return models;
  }

  async function textToSpeech(script, voice = "female") {
    if (!apiKey && !injected) throw new ModelError("The server has no GEMINI_API_KEY for the backup voice.", 500);
    client ??= new GoogleGenAI({ apiKey });
    let lastErr;
    for (const model of (await candidates()).slice(0, 3)) {
      try {
        const res = await client.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: script }] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_VOICES[voice] ?? GEMINI_VOICES.female } } },
            abortSignal: AbortSignal.timeout(90_000),
          },
        });
        const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (!part) throw new ModelError("Gemini returned no audio.");
        const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? "")?.[1]) || 24_000;
        const pcm = resamplePcm(Buffer.from(part.inlineData.data, "base64"), rate, TARGET_RATE);
        if (models[0] !== model) models = [model, ...models.filter((m) => m !== model)];
        return wavDataUrl(pcmToWav(pcm, TARGET_RATE));
      } catch (err) {
        lastErr = err;
        console.error("Gemini TTS failed", { model, status: statusOf(err), message: String(err?.message).slice(0, 200) });
        if (statusOf(err) === 401 || statusOf(err) === 403) break;
      }
    }
    if (statusOf(lastErr) === 429) throw new ModelError("The Gemini free voice limit was reached too. Wait a minute and try again.", 429);
    throw new ModelError("The backup voice (Gemini) is not available right now.", 503);
  }

  textToSpeech.providerName = () => "Gemini TTS";
  return { textToSpeech };
}
