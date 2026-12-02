export class ApiError extends Error {}

async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status}).`);
  return data as T;
}

export type ScriptResponse = { script: string; model: string; fallback: string };
export const generateScript = (topic: string, previousScript?: string) =>
  postJSON<ScriptResponse>("/api/script", { topic, previousScript });

export type VoiceId = "rachel-warm" | "adam-confident" | "bella-energetic";
export const VOICES: { id: VoiceId; label: string }[] = [
  { id: "rachel-warm", label: "Rachel — warm & clear" },
  { id: "adam-confident", label: "Adam — confident & deep" },
  { id: "bella-energetic", label: "Bella — upbeat & energetic" },
];

export const generateVoice = (script: string, voice: VoiceId) => postJSON<{ audio: string }>("/api/voice", { script, voice });

export const submitVideo = (photo: string, audio: string) => postJSON<{ jobId: string; status: string }>("/api/video", { photo, audio });

export type VideoStatus = { status: string; output: string | null };
export async function checkVideoStatus(jobId: string): Promise<VideoStatus> {
  const res = await fetch(`/api/video/status/${jobId}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status}).`);
  return data as VideoStatus;
}
