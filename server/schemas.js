import { z } from "zod";

export const MAX_TOPIC_LEN = 200;

export const topicSchema = z.object({
  topic: z.string().trim().min(3).max(MAX_TOPIC_LEN),
  previousScript: z.string().trim().max(4000).optional(), // sent on "try again" so the model writes something different
});

/** What the language model must return for a script request. */
export const scriptSchema = z.object({
  script: z.string().min(20).max(2200),
});
/** JSON Schema form, the shape both Gemini and Groq expect for structured output. */
export const scriptJsonSchema = z.toJSONSchema(scriptSchema);

export const VOICE_IDS = {
  "rachel-warm": "21m00Tcm4TlvDq8ikWAM", // ElevenLabs premade voice
  "adam-confident": "pNInz6obpgDQGcFmaJgB",
  "bella-energetic": "EXAVITQu4vr4xnSDxMaL",
};

export const voiceRequestSchema = z.object({
  script: z.string().trim().min(10).max(2200),
  voice: z.enum(Object.keys(VOICE_IDS)).default("rachel-warm"),
});

export const videoRequestSchema = z.object({
  photo: z.string().startsWith("data:image/"), // data URL, cropped/resized client-side
  audio: z.string().startsWith("data:audio/"), // data URL of the approved ElevenLabs voice
});

export const videoStatusSchema = z.object({
  jobId: z.string().min(1),
});
