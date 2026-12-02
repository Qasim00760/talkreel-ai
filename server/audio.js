/**
 * Small audio helpers. Both voice providers return raw 16-bit PCM; SadTalker only accepts .wav (not .mp3),
 * so every clip is wrapped in a WAV header before it leaves the server.
 */

export const TARGET_RATE = 16_000; // speech stays clear and a 70s clip stays under the hosting body-size limit

/** Wrap mono 16-bit little-endian PCM in a WAV container. */
export function pcmToWav(pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM header size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Linear resample of mono 16-bit PCM. Good enough for speech. */
export function resamplePcm(pcm, fromRate, toRate) {
  if (fromRate === toRate) return pcm;
  const input = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const outLength = Math.floor((input.length * toRate) / fromRate);
  const out = new Int16Array(outLength);
  const step = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const pos = i * step;
    const j = Math.floor(pos);
    const frac = pos - j;
    const a = input[j] ?? 0;
    const b = input[j + 1] ?? a;
    out[i] = Math.round(a + (b - a) * frac);
  }
  return Buffer.from(out.buffer);
}

export const wavDataUrl = (wav) => `data:audio/wav;base64,${wav.toString("base64")}`;

/** Decode a base64 data URL into its bytes and mime type. */
export function parseDataUrl(dataUrl) {
  const m = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error("Not a base64 data URL");
  return { mime: m[1], bytes: Buffer.from(m[2], "base64") };
}
