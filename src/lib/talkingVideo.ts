import { Client, handle_file } from "@gradio/client";

/**
 * Free talking-photo generation on Hugging Face Spaces (ZeroGPU). Two models are offered:
 *
 * - MoDA (fast): "MoDA: Multi-modal Diffusion Architecture for Talking Head Generation" (arXiv 2507.03256),
 *   the fast demo with smoothing turned off. It animates the whole photo, not only a cropped face.
 * - SadTalker: the model the app used first. Kept as an option for comparison.
 *
 * The browser calls the Space directly instead of going through our server, because a run can take minutes
 * (longer than a hosting request should stay open) and the free GPU quota is counted per visitor. Each model
 * lists its Spaces in order; the next one is used if the first is down or busy. Input order was checked
 * against each Space's app.py.
 */
type Space = { id: string; endpoint: string; inputs: (photo: File, audio: File) => unknown[] };

// SadTalker order: image, audio, preprocess, still mode, face enhancer, batch size, resolution, pose style.
// "crop" animates only the face region and returns it as the whole frame: the fastest setting, and sharper than a
// 256 px face pasted back into the full photo. The face enhancer stays off: with "full" mode it pushed a 30 s clip past
// the 2 minutes of free GPU time a day and Hugging Face aborted the run.
const sadTalkerInputs = (photo: File, audio: File) => [handle_file(photo), handle_file(audio), "crop", false, false, 2, 256, 0];

// MoDA order: image, audio, emotion, CFG scale. "None" keeps the face neutral; 1.2 is the Space's own default.
const modaInputs = (photo: File, audio: File) => [handle_file(photo), handle_file(audio), "None", 1.2];

export const MODELS = {
  moda: {
    label: "MoDA (fast)",
    description: "Newer model. Moves the whole head and face.",
    wait: "This usually takes about a minute.",
    spaces: [
      { id: "multimodalart/MoDA-fast-talking-head", endpoint: "/generate_motion", inputs: modaInputs },
      { id: "zarroug/MoDA-fast-talking-head", endpoint: "/generate_motion", inputs: modaInputs },
    ] as Space[],
  },
  sadtalker: {
    label: "SadTalker",
    description: "The earlier model. Animates a close crop of the face.",
    wait: "This usually takes 1 to 3 minutes.",
    spaces: [
      { id: "UnitedK/my-sadtalker", endpoint: "/generate_video", inputs: sadTalkerInputs },
      { id: "MaxMind/SadTalker", endpoint: "/generate", inputs: sadTalkerInputs },
    ] as Space[],
  },
} as const;

export type ModelId = keyof typeof MODELS;
export const MODEL_IDS = Object.keys(MODELS) as ModelId[];
export const DEFAULT_MODEL: ModelId = "moda";
export const isModelId = (v: string): v is ModelId => v in MODELS;

/** SadTalker's Spaces, kept under the old name. */
export const SPACES = MODELS.sadtalker.spaces;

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
export function explain(err: unknown): string {
  const raw = (err as { message?: string })?.message ?? (typeof err === "string" ? err : JSON.stringify(err));
  if (/GPU task aborted/i.test(raw)) {
    return "The free GPU time ran out while the video was being made. Add a free Hugging Face token on the Photo step for more time, or try a shorter script.";
  }
  if (/quota|exceeded your (free )?GPU/i.test(raw)) {
    // e.g. "You have exceeded your ZeroGPU quota (180s requested vs. 0s left). Try again in 0:00:00".
    const [, asked, left] = /\((\d+)s requested vs\. (\d+)s left\)/i.exec(raw) ?? [];
    // Hugging Face says how long until the quota frees up, e.g. "Try again in 2:10:33". "0:00:00" means the request
    // is simply bigger than the whole allowance (no account: 2 minutes a day), so waiting will not help.
    const wait = /try again in ([\d:]+)/i.exec(raw)?.[1];
    if (asked && wait && /^[0:]+$/.test(wait)) {
      return `This model asks Hugging Face for ${asked} seconds of GPU time per video, and ${left} seconds are left today. Paste your own free Hugging Face token on the Photo step to use your account's GPU time (5 minutes a day).`;
    }
    const when = wait ? `It frees up again in ${wait} (hours:minutes:seconds).` : "It frees up 24 hours after the first video of the day.";
    return `The free GPU time for today is used up. ${when} You can also try from another network, or add a free Hugging Face token on the Photo step.`;
  }
  if (/401|unauthori[sz]ed|invalid.*token/i.test(raw)) return "Hugging Face did not accept the token. Check it on the Photo step, or remove it.";
  if (/(detect|find|no)\b.*\bface\b|\bface\b.*not (found|detected)/i.test(raw)) return "No clear face was found in the photo. Use a front-facing, well lit photo with one face.";
  return `The video model could not finish: ${raw.slice(0, 240).replace(/[.\s]+$/, "") || "unknown error"}.`;
}

/** Run one Space and resolve with the finished video's URL. */
async function runOnSpace(space: Space, wait: string, photo: File, audio: File, onProgress: (p: Progress) => void, token?: HfToken): Promise<string> {
  onProgress({ message: "Connecting to the video model." });
  // With a token, Hugging Face counts the run against that free account's daily GPU time instead of the network's.
  const client = await Client.connect(space.id, { events: ["data", "status", "log"], ...(token && { token }) });
  const job = client.submit(space.endpoint, space.inputs(photo, audio));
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
          onProgress({ message: `Making the video. ${wait}` });
        }
      }
      if (msg.type === "data") {
        const url = videoUrl(msg.data);
        if (url) return url;
        // The models return nothing when they cannot use the photo (usually no face found) or the GPU run was cut off.
        throw new Error(lastNote || "no video returned (the face may not have been found, or the free GPU time ran out)");
      }
    }
  } finally {
    client.close();
  }
  throw new Error(lastNote || "no video returned (the free GPU time may have run out)");
}

export type VideoResult = { url: string; model: ModelId };

/** Problems that another model would hit too: the photo, or a refused token. */
const isFinal = (reason: string) => /No clear face|did not accept the token/.test(reason);
/** The account or network has no GPU time left for this model; its backup Space would be refused the same way. */
const isQuota = (reason: string) => /GPU time for today|GPU time ran out|seconds of GPU time per video/.test(reason);

/** Run in the browser with the visitor's own token: chosen model first, then the other, so a video still comes out. */
async function makeInBrowser(photo: File, audio: File, onProgress: (p: Progress) => void, token: HfToken, model: ModelId): Promise<VideoResult> {
  const order = [model, ...MODEL_IDS.filter((m) => m !== model)];
  const errors: string[] = [];
  for (const id of order) {
    const { spaces, wait, label } = MODELS[id];
    for (const space of spaces) {
      try {
        return { url: await runOnSpace(space, wait, photo, audio, onProgress, token), model: id };
      } catch (err) {
        const reason = explain(err);
        errors.push(`${label}: ${reason}`);
        console.warn("Talking-video Space failed", space.id, err);
        if (isFinal(reason)) throw new Error(reason);
        if (isQuota(reason)) break;
        onProgress({ message: `The first ${label} server did not finish. Trying the backup server.` });
      }
    }
    if (id !== order[order.length - 1]) onProgress({ message: `${label} could not make the video. Trying ${MODELS[order[order.indexOf(id) + 1]].label}.` });
  }
  throw new Error([...new Set(errors)].join(" "));
}

/**
 * Without a visitor token the server makes the video with the site's own Hugging Face token (HF_TOKEN), so the
 * visitor types nothing. The server streams progress as one JSON object per line.
 */
async function makeOnServer(photo: string, audio: string, onProgress: (p: Progress) => void, model: ModelId): Promise<VideoResult> {
  onProgress({ message: "Sending the photo and voice." });
  const res = await fetch("/api/video", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photo, audio, model }) });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 413) throw new Error("The photo and voice clip are too large together. Use a smaller photo or a shorter script.");
    throw new Error(data?.error || `The video server returned an error (${res.status}).`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += value;
    const lines = buffer.split("\n");
    buffer = done ? "" : lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { type: string; message?: string; url?: string; model?: ModelId; error?: string };
      if (msg.type === "progress" && msg.message) onProgress({ message: msg.message });
      if (msg.type === "done" && msg.url) return { url: msg.url, model: msg.model && isModelId(msg.model) ? msg.model : model };
      if (msg.type === "error") {
        // Each model's own reason, worded for a person.
        const parts = (msg.error ?? "").split(" | ").map((p) => {
          const [name, ...rest] = p.split(": ");
          return rest.length ? `${name}: ${explain(rest.join(": "))}` : explain(p);
        });
        throw new Error([...new Set(parts)].join(" "));
      }
    }
    if (done) break;
  }
  throw new Error("The video server stopped before the video was ready. Try again.");
}

/** Make the talking video: with the visitor's own token in the browser, otherwise on the server. */
export async function makeTalkingVideo(
  photoDataUrl: string,
  audioDataUrl: string,
  onProgress: (p: Progress) => void,
  token?: HfToken,
  model: ModelId = DEFAULT_MODEL,
): Promise<VideoResult> {
  if (!token) return makeOnServer(photoDataUrl, audioDataUrl, onProgress, model);
  const [photo, audio] = await Promise.all([toFile(photoDataUrl, "photo.jpg"), toFile(audioDataUrl, "voice.wav")]);
  return makeInBrowser(photo, audio, onProgress, token, model);
}
