import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { ModelError } from "./gemini.js";

/**
 * Free backup voice with no API key: the neural voices behind Microsoft Edge's Read Aloud feature.
 * The service only sends MP3, so the browser turns the clip into a 16 kHz WAV before the video step
 * (see src/lib/wav.ts); SadTalker does not read MP3.
 */
export const EDGE_VOICES = {
  female: "en-US-JennyNeural",
  male: "en-US-GuyNeural",
  deep: "en-US-ChristopherNeural",
};

/** The script goes inside SSML, so characters that mean something in XML must be escaped. */
export const escapeXml = (s) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);

export function createEdgeTts({ createClient = () => new MsEdgeTTS({ connectionTimeoutMs: 15_000, synthesisTimeoutMs: 60_000 }) } = {}) {
  async function textToSpeech(script, voice = "female") {
    const tts = createClient();
    try {
      await tts.setMetadata(EDGE_VOICES[voice] ?? EDGE_VOICES.female, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(escapeXml(script));
      const chunks = [];
      for await (const chunk of audioStream) chunks.push(Buffer.from(chunk));
      const mp3 = Buffer.concat(chunks);
      if (mp3.length < 1000) throw new Error("no audio returned");
      return `data:audio/mpeg;base64,${mp3.toString("base64")}`;
    } catch (err) {
      console.error("Edge TTS failed", String(err?.message ?? err).slice(0, 200));
      throw new ModelError("The free backup voice (Microsoft Edge) is not available right now.", 503);
    } finally {
      try {
        tts.close();
      } catch {
        /* already closed */
      }
    }
  }
  textToSpeech.providerName = () => "Microsoft Edge voice";
  return { textToSpeech };
}
