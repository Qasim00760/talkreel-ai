import express from "express";
import { createElevenLabsClient } from "./elevenlabs.js";
import { ModelError } from "./gemini.js";
import { writeScript } from "./pipeline.js";
import { createDefaultGenerator } from "./providers.js";
import { rateLimit } from "./rate-limit.js";
import { createReplicateClient } from "./replicate.js";
import { topicSchema, videoRequestSchema, voiceRequestSchema } from "./schemas.js";

export { rateLimit };

export function createApp({
  generate = createDefaultGenerator(),
  tts = createElevenLabsClient(),
  video = createReplicateClient(),
  limiter = rateLimit(),
  mediaLimiter = rateLimit({ max: 20 }),
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  // Photo + voice data URLs are larger than plain JSON text, so /api/video gets its own generous limit.
  app.use(/^(?!\/api\/video).*/, express.json({ limit: "200kb" }));
  app.use("/api/video", express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) =>
    res.json({
      ok: true,
      gemini: Boolean(process.env.GEMINI_API_KEY),
      groq: Boolean(process.env.GROQ_API_KEY),
      elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
      replicate: Boolean(process.env.REPLICATE_API_TOKEN),
    }),
  );

  const route = (schema, handler) => async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return res.status(400).json({ error: first.message, field: first.path.join(".") });
    }
    try {
      res.json(await handler(parsed.data));
    } catch (err) {
      if (err instanceof ModelError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: "Something went wrong on the server. Try again." });
    }
  };

  app.post(
    "/api/script",
    limiter,
    route(topicSchema, async (body) => ({
      script: await writeScript(body, generate),
      model: generate.modelName?.() ?? "",
      fallback: generate.fallbackReason?.() ?? "",
    })),
  );

  app.post(
    "/api/voice",
    mediaLimiter,
    route(voiceRequestSchema, async ({ script, voice }) => ({ audio: await tts.textToSpeech(script, voice) })),
  );

  app.post(
    "/api/video",
    mediaLimiter,
    route(videoRequestSchema, async ({ photo, audio }) => video.submit({ photo, audio })),
  );

  app.get("/api/video/status/:jobId", async (req, res) => {
    try {
      res.json(await video.checkStatus(req.params.jobId));
    } catch (err) {
      if (err instanceof ModelError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: "Something went wrong on the server. Try again." });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "The photo or audio file is too large." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "The request body is not valid JSON." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });

  return app;
}
