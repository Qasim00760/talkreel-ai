import express from "express";
import { ModelError } from "./gemini.js";
import { writeScript } from "./pipeline.js";
import { createDefaultGenerator } from "./providers.js";
import { rateLimit } from "./rate-limit.js";
import { topicSchema, voiceRequestSchema } from "./schemas.js";
import { createDefaultVoiceChain } from "./voice.js";

export { rateLimit };

/** Turn any thrown error into a JSON message the screen can show. */
function sendError(res, err) {
  if (err instanceof ModelError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: "Something went wrong on the server. Try again." });
}

export function createApp({
  generate = createDefaultGenerator(),
  voice = createDefaultVoiceChain(),
  limiter = rateLimit(),
  mediaLimiter = rateLimit({ max: 20 }),
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  // Requests only carry text; the voice clip goes back in the response, and the photo never reaches this server.
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) =>
    res.json({
      ok: true,
      gemini: Boolean(process.env.GEMINI_API_KEY),
      groq: Boolean(process.env.GROQ_API_KEY),
      elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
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
      sendError(res, err);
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

  app.post("/api/voice", mediaLimiter, route(voiceRequestSchema, ({ script, voice: v }) => voice.speak(script, v)));

  app.use((err, _req, res, _next) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "The request body is not valid JSON." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });

  return app;
}
