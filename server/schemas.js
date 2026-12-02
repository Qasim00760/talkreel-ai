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
  // ~200 words (~80 s). Longer clips would not fit the 4.5 MB request limit once sent on with the photo.
  script: z.string().trim().min(10).max(1300, "The script is too long for one video. Try again for a shorter one (about 200 words max)."),
  voice: z.enum(VOICES).default("female"),
});

export const videoRequestSchema = z.object({
  photo: z.string().regex(/^data:image\/(jpeg|png|webp);base64,/, "Upload a JPG or PNG photo."), // downscaled client-side
  audio: z.string().startsWith("data:audio/wav;base64,", "The approved voice clip is missing. Generate the voice again."),
});

/** Replicate prediction ids are short lowercase alphanumerics; anything else never reaches their API. */
export const jobIdSchema = z.string().regex(/^[a-z0-9]{10,64}$/);
