import { Client, handle_file } from "@gradio/client";

/**
 * Free talking-photo generation: SadTalker running on Hugging Face Spaces (ZeroGPU).
 *
 * The browser calls the Space directly instead of going through our server, because a run takes
 * one to several minutes (longer than a hosting request should stay open) and the free GPU quota
 * is counted per visitor. Both Spaces below take the same 8 inputs in the same order (checked
 * against each Space's /gradio_api/info); the second is used if the first is down or busy.
 */
export const SPACES = [
  { id: "UnitedK/my-sadtalker", endpoint: "/generate_video" },
  { id: "MaxMind/SadTalker", endpoint: "/generate" },
];

export type Progress = { message: string };

/** Data URL (from the photo/voice steps) to a named file the Space can store. */
async function toFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: blob.type });
}

/** Gradio returns a video as a FileData object, sometimes wrapped as { video, subtitles }. */
function videoUrl(data: unknown): string | null {
  const first = Array.isArray(data) ? data[0] : data;
  if (!first) return null;
  if (typeof first === "string") return first;
  const f = first as { url?: string; video?: { url?: string } };
  return f.video?.url ?? f.url ?? null;
}

/** Turn Gradio's error into something a person can act on. */
function explain(err: unknown): string {
  const raw = (err as { message?: string })?.message ?? (typeof err === "string" ? err : JSON.stringify(err));
  if (/quota|ZeroGPU|exceeded your GPU/i.test(raw)) return "The free GPU time for today is used up on this network. Try again later, or from another network.";
  if (/(detect|find|no)\b.*\bface\b|\bface\b.*not (found|detected)/i.test(raw)) return "No clear face was found in the photo. Use a front-facing, well lit photo with one face.";
  return raw.slice(0, 240) || "The video model returned an error.";
}

/** Run SadTalker on one Space and resolve with the finished video's URL. */
async function runOnSpace(space: (typeof SPACES)[number], photo: File, audio: File, onProgress: (p: Progress) => void): Promise<string> {
  onProgress({ message: "Connecting to the free video model…" });
  const client = await Client.connect(space.id);
  // Order: image, audio, preprocess, still mode, face enhancer, batch size, resolution, pose style.
  const job = client.submit(space.endpoint, [handle_file(photo), handle_file(audio), "full", true, false, 2, 256, 0]);
  try {
    for await (const msg of job) {
      if (msg.type === "status") {
        if (msg.stage === "error") throw new Error(typeof msg.message === "string" ? msg.message : "The video model returned an error.");
        if (msg.stage === "pending" && msg.queue && typeof msg.position === "number") {
          onProgress({ message: `Waiting in the free GPU queue: position ${msg.position + 1}${msg.eta ? `, about ${Math.ceil(msg.eta)} s` : ""}.` });
        } else if (msg.stage === "generating" || msg.stage === "pending") {
          onProgress({ message: "Matching the face to the voice. This usually takes one to three minutes." });
        }
      }
      if (msg.type === "data") {
        const url = videoUrl(msg.data);
        if (url) return url;
      }
    }
  } finally {
    client.close();
  }
  throw new Error("The video model finished without returning a video.");
}

/** Try each Space in turn; a face/photo problem is final, anything else moves to the backup Space. */
export async function makeTalkingVideo(photoDataUrl: string, audioDataUrl: string, onProgress: (p: Progress) => void): Promise<string> {
  const [photo, audio] = await Promise.all([toFile(photoDataUrl, "photo.jpg"), toFile(audioDataUrl, "voice.wav")]);
  let last = "";
  for (const space of SPACES) {
    try {
      return await runOnSpace(space, photo, audio, onProgress);
    } catch (err) {
      last = explain(err);
      console.warn("Talking-video Space failed", space.id, err);
      if (/No clear face|GPU time/.test(last)) break; // the backup Space would fail the same way
      onProgress({ message: "The first video model is busy. Trying the backup…" });
    }
  }
  throw new Error(last);
}
