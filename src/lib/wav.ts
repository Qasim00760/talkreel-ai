/** Sample rate the video models are fed; matches the server's WAV clips. */
export const WAV_RATE = 16_000;

/** Mono 16-bit PCM samples (-1..1 floats) to a WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = WAV_RATE): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([buf], { type: "audio/wav" });
}

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * The free backup voice arrives as MP3, but SadTalker only reads WAV. Decode it in the browser and
 * re-encode it as a 16 kHz mono WAV. A clip that is already WAV is returned unchanged.
 */
export async function ensureWav(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith("data:audio/wav")) return dataUrl;
  const bytes = await (await fetch(dataUrl)).arrayBuffer();
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(bytes);
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * WAV_RATE), WAV_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return await blobToDataUrl(encodeWav(rendered.getChannelData(0)));
  } finally {
    void ctx.close();
  }
}
