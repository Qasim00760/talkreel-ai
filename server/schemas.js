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

export const VOICES = ["female", "male", "deep"];

export const voiceRequestSchema = z.object({
  // ~200 words (~80 s): keeps the returned clip well under the 4.5 MB response limit and the free GPU run short.
  script: z.string().trim().min(10).max(1300, "The script is too long for one video. Try again for a shorter one (about 200 words max)."),
  voice: z.enum(VOICES).default("female"),
});



export const videoRequestSchema = z.object({
  photo: z.string().startsWith("data:image/").max(3_000_000),
  audio: z.string().startsWith("data:audio/").max(4_000_000),
  model: z.enum(["moda", "sadtalker"]).default("moda"),
});
