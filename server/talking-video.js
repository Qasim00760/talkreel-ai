import { Client, handle_file } from "@gradio/client";
import { parseDataUrl } from "./audio.js";
import { ModelError } from "./gemini.js";

/**
 * Server side of the talking-video step, used when the visitor has not pasted their own Hugging Face token.
 * The server calls the same free Spaces as the browser (see src/lib/talkingVideo.ts, which keeps the same
 * Space list and input order), signed in with the owner's HF_TOKEN when it is set. The token never reaches
 * the browser. Without HF_TOKEN the server calls the Spaces anonymously.
 */
const sadTalkerInputs = (photo, audio) => [handle_file(photo), handle_file(audio), "crop", false, false, 2, 256, 0];
const modaInputs = (photo, audio) => [handle_file(photo), handle_file(audio), "None", 1.2];

export const SERVER_MODELS = {
  moda: {
    label: "MoDA (fast)",
    spaces: [
      { id: "multimodalart/MoDA-fast-talking-head", endpoint: "/generate_motion", inputs: modaInputs },
      { id: "zarroug/MoDA-fast-talking-head", endpoint: "/generate_motion", inputs: modaInputs },
    ],
  },
  sadtalker: {
    label: "SadTalker",
    spaces: [
      { id: "UnitedK/my-sadtalker", endpoint: "/generate_video", inputs: sadTalkerInputs },
      { id: "MaxMind/SadTalker", endpoint: "/generate", inputs: sadTalkerInputs },
    ],
  },
};

/** A failure that another model might not hit: GPU time, a busy or sleeping Space. A face or token problem is final. */
export const isFinal = (message) => /(detect|find|no)\b.*\bface\b|\bface\b.*not (found|detected)|401|unauthori[sz]ed|invalid.*token/i.test(message);

function videoUrl(data) {
  const first = Array.isArray(data) ? data[0] : data;
  if (!first) return null;
  if (typeof first === "string") return first;
  return first.video?.url ?? first.url ?? null;
}

const toBlob = (dataUrl) => {
  const { mime, bytes } = parseDataUrl(dataUrl);
  return new Blob([bytes], { type: mime });
};

export function createTalkingVideoRunner({ token = process.env.HF_TOKEN, connect = (id, opts) => Client.connect(id, opts) } = {}) {
  async function runOnSpace(space, photo, audio, onProgress) {
    const client = await connect(space.id, { events: ["data", "status", "log"], ...(token && { token }) });
    let lastNote = "";
    try {
      for await (const msg of client.submit(space.endpoint, space.inputs(photo, audio))) {
        if (msg.type === "log" && msg.log) lastNote = msg.log;
        if (msg.type === "status") {
          if (typeof msg.message === "string" && msg.message) lastNote = msg.message;
          if (msg.stage === "error") throw new Error(lastNote || "The video model returned an error.");
          if (msg.stage === "pending" && msg.queue && typeof msg.position === "number") {
            onProgress(`In the queue: position ${msg.position + 1}${msg.eta ? `, about ${Math.ceil(msg.eta)} seconds` : ""}.`);
          } else if (msg.stage === "generating" || msg.stage === "pending") {
            onProgress("Making the video.");
          }
        }
        if (msg.type === "data") {
          const url = videoUrl(msg.data);
          if (url) return url;
          throw new Error(lastNote || "no video returned (the face may not have been found, or the free GPU time ran out)");
        }
      }
    } finally {
      client.close?.();
    }
    throw new Error(lastNote || "no video returned (the free GPU time may have run out)");
  }

  /** Chosen model first, then the other one, so a video still comes out when the first has no free GPU time left. */
  async function make({ photo, audio, model = "moda" }, onProgress = () => {}) {
    const photoBlob = toBlob(photo);
    const audioBlob = toBlob(audio);
    const order = [model, ...Object.keys(SERVER_MODELS).filter((m) => m !== model)];
    const errors = [];
    for (const id of order) {
      const { label, spaces } = SERVER_MODELS[id];
      for (const space of spaces) {
        try {
          onProgress(`Connecting to ${label}.`);
          const url = await runOnSpace(space, photoBlob, audioBlob, onProgress);
          return { url, model: id };
        } catch (err) {
          const message = String(err?.message ?? err).slice(0, 300);
          console.warn("Talking-video Space failed", space.id, message);
          errors.push(`${label}: ${message}`);
          if (isFinal(message)) throw new ModelError(message, 422);
          // Quota is per account or network, so the backup Space of the same model would be refused too.
          if (/quota|GPU task aborted/i.test(message)) break;
        }
      }
      if (id !== order.at(-1)) onProgress(`${label} could not make the video. Trying ${SERVER_MODELS[order[order.indexOf(id) + 1]].label}.`);
    }
    throw new ModelError(errors.join(" | "), 503);
  }

  return { make, hasToken: Boolean(token) };
}
