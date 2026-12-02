export class ApiError extends Error {}

async function readJson(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  // A bare 504/502 from the host has no JSON body, so explain it instead of showing a code.
  if (res.status === 504) throw new ApiError("The server took too long to answer. Try again in a moment.");
  if (res.status === 413) throw new ApiError("The photo and voice clip are too large together. Use a smaller photo.");
  throw new ApiError(data?.error || `Request failed (${res.status}).`);
}

async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return readJson(res) as Promise<T>;
}

export type ScriptResponse = { script: string; model: string; fallback: string };
export const generateScript = (topic: string, previousScript?: string) => postJSON<ScriptResponse>("/api/script", { topic, previousScript });

export type VoiceId = "female" | "male" | "deep";
export const VOICES: { id: VoiceId; label: string }[] = [
  { id: "female", label: "Female — clear and friendly" },
  { id: "male", label: "Male — warm and confident" },
  { id: "deep", label: "Male — deep and calm" },
];

export type VoiceResponse = { audio: string; provider: string; fallback: string };
export const generateVoice = (script: string, voice: VoiceId) => postJSON<VoiceResponse>("/api/voice", { script, voice });

export const submitVideo = (photo: string, audio: string) => postJSON<{ jobId: string; status: string }>("/api/video", { photo, audio });

export type VideoStatus = { status: string; output: string | null };
export const checkVideoStatus = async (jobId: string): Promise<VideoStatus> => readJson(await fetch(`/api/video/status/${jobId}`));

/** Save the finished video as a file. Falls back to opening it if the video host blocks cross-site downloads. */
export async function downloadVideo(url: string, name = "talkreel-video.mp4") {
  try {
    const blob = await (await fetch(url)).blob();
    const href = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}
