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
export type HfToken = `hf_${string}`;

/** A Hugging Face access token looks like hf_ followed by letters and digits. */
export const isHfToken = (t: string): t is HfToken => /^hf_[A-Za-z0-9]{20,}$/.test(t.trim());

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
  if (/GPU task aborted/i.test(raw)) {
    return "The free GPU time ran out while the video was being made. Add a free Hugging Face token on the Photo step for more time, or try a shorter script.";
  }
  if (/quota|exceeded your (free )?GPU/i.test(raw)) {
    // Hugging Face says how long until the quota frees up, e.g. "Try again in 2:10:33". Show it.
    const wait = /try again in ([\d:]+)/i.exec(raw)?.[1];
    const when = wait ? `It frees up again in ${wait} (hours:minutes:seconds).` : "It frees up 24 hours after the first video of the day.";
    return `The free GPU time for today is used up. ${when} You can also try from another network, or add a free Hugging Face token on the Photo step.`;
  }
  if (/401|unauthori[sz]ed|invalid.*token/i.test(raw)) return "Hugging Face did not accept the token. Check it on the Photo step, or remove it.";
  if (/(detect|find|no)\b.*\bface\b|\bface\b.*not (found|detected)/i.test(raw)) return "No clear face was found in the photo. Use a front-facing, well lit photo with one face.";
  return `The video model could not finish: ${raw.slice(0, 240).replace(/[.\s]+$/, "") || "unknown error"}.`;
}

/** Run SadTalker on one Space and resolve with the finished video's URL. */
async function runOnSpace(space: (typeof SPACES)[number], photo: File, audio: File, onProgress: (p: Progress) => void, token?: HfToken): Promise<string> {
  onProgress({ message: "Connecting to the video model." });
  // With a token, Hugging Face counts the run against that free account's daily GPU time instead of the network's.
  const client = await Client.connect(space.id, { events: ["data", "status", "log"], ...(token && { token }) });
  // Order: image, audio, preprocess, still mode, face enhancer, batch size, resolution, pose style.
  // "crop" animates only the face region and returns it as the whole frame: the fastest setting, and sharper than a
  // 256 px face pasted back into the full photo. The face enhancer stays off: with "full" mode it pushed a 30 s clip past
  // the 2 minutes of free GPU time a day and Hugging Face aborted the run.
  const job = client.submit(space.endpoint, [handle_file(photo), handle_file(audio), "crop", false, false, 2, 256, 0]);
  let lastNote = ""; // the Space's own last warning or status text, shown if it ends without a video
  try {
    for await (const msg of job) {
      if (msg.type === "log" && msg.log) lastNote = msg.log;
      if (msg.type === "status") {
        if (typeof msg.message === "string" && msg.message) lastNote = msg.message;
        if (msg.stage === "error") throw new Error(lastNote || "The video model returned an error.");
        if (msg.stage === "pending" && msg.queue && typeof msg.position === "number") {
          onProgress({ message: `In the queue: position ${msg.position + 1}${msg.eta ? `, about ${Math.ceil(msg.eta)} seconds` : ""}.` });
        } else if (msg.stage === "generating" || msg.stage === "pending") {
          onProgress({ message: "Making the video. This usually takes 1 to 3 minutes." });
        }
      }
      if (msg.type === "data") {
        const url = videoUrl(msg.data);
        if (url) return url;
        // SadTalker returns nothing when it cannot use the photo (usually no face found) or the GPU run was cut off.
        throw new Error(lastNote || "no video returned (the face may not have been found, or the free GPU time ran out)");
      }
    }
  } finally {
    client.close();
  }
  throw new Error(lastNote || "no video returned (the free GPU time may have run out)");
}

/** Try each Space in turn; a face/photo problem is final, anything else moves to the backup Space. */
export async function makeTalkingVideo(photoDataUrl: string, audioDataUrl: string, onProgress: (p: Progress) => void, token?: HfToken): Promise<string> {
  const [photo, audio] = await Promise.all([toFile(photoDataUrl, "photo.jpg"), toFile(audioDataUrl, "voice.wav")]);
  const errors: string[] = [];
  for (const space of SPACES) {
    try {
      return await runOnSpace(space, photo, audio, onProgress, token);
    } catch (err) {
      const reason = explain(err);
      errors.push(reason);
      console.warn("Talking-video Space failed", space.id, err);
      if (/No clear face|GPU time for today|GPU time ran out|did not accept the token/.test(reason)) break; // the backup Space would fail the same way
      onProgress({ message: "The first video model did not finish. Trying the backup model." });
    }
  }
  // Show each Space's reason so a failure can be diagnosed instead of guessed at.
  throw new Error([...new Set(errors)].join(" Backup: "));
}
