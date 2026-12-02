import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp, rateLimit } from "../server/app.js";
import { writeScript } from "../server/pipeline.js";

function fakeGenerate(script = "This is a short, natural sounding test script about a gadget that just launched, written the way a real reviewer would actually talk.") {
  const g = vi.fn(async () => ({ script }));
  g.modelName = () => "fake-model";
  g.fallbackReason = () => "";
  return g;
}
const fakeTts = (audio = "data:audio/mpeg;base64,AAAA") => ({ textToSpeech: vi.fn(async () => audio) });
const fakeVideo = (overrides = {}) => ({
  submit: vi.fn(async () => ({ jobId: "job123", status: "starting" })),
  checkStatus: vi.fn(async () => ({ status: "succeeded", output: "https://example.com/video.mp4" })),
  ...overrides,
});
const noLimit = (_q, _s, next) => next();
const app = (opts = {}) =>
  createApp({ generate: fakeGenerate(), tts: fakeTts(), video: fakeVideo(), limiter: noLimit, mediaLimiter: noLimit, ...opts });

describe("writeScript", () => {
  it("sends the topic to the model and returns the trimmed script", async () => {
    const generate = fakeGenerate("  A script with padding.  ");
    const out = await writeScript({ topic: "a new laptop" }, generate);
    expect(out).toBe("A script with padding.");
    expect(generate.mock.calls[0][0].prompt).toContain("a new laptop");
    expect(generate.mock.calls[0][0].temperature).toBe(0.8);
  });

  it("tells the model not to repeat a rejected draft on try-again", async () => {
    const generate = fakeGenerate();
    await writeScript({ topic: "a new laptop", previousScript: "Old draft text." }, generate);
    expect(generate.mock.calls[0][0].prompt).toContain("Old draft text.");
    expect(generate.mock.calls[0][0].prompt).toContain("different take");
  });
});

describe("API", () => {
  it("writes a script and reports which model answered", async () => {
    const res = await request(app()).post("/api/script").send({ topic: "a new phone's camera" });
    expect(res.status).toBe(200);
    expect(res.body.script).toMatch(/gadget/);
    expect(res.body.model).toBe("fake-model");
  });

  it("rejects a topic that is too short", async () => {
    const res = await request(app()).post("/api/script").send({ topic: "hi" });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe("topic");
  });

  it("turns an approved script into a voice clip", async () => {
    const tts = fakeTts();
    const res = await request(app({ tts })).post("/api/voice").send({ script: "A script that is long enough.", voice: "adam-confident" });
    expect(res.status).toBe(200);
    expect(res.body.audio).toMatch(/^data:audio\/mpeg;base64,/);
    expect(tts.textToSpeech.mock.calls[0]).toEqual(["A script that is long enough.", "adam-confident"]);
  });

  it("rejects an unknown voice", async () => {
    const res = await request(app()).post("/api/voice").send({ script: "A script that is long enough.", voice: "nope" });
    expect(res.status).toBe(400);
  });

  it("submits a photo and voice clip for a talking video and returns a job id", async () => {
    const res = await request(app())
      .post("/api/video")
      .send({ photo: "data:image/jpeg;base64,AAAA", audio: "data:audio/mpeg;base64,AAAA" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ jobId: "job123", status: "starting" });
  });

  it("rejects a video request without a photo", async () => {
    const res = await request(app()).post("/api/video").send({ audio: "data:audio/mpeg;base64,AAAA" });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe("photo");
  });

  it("reports job status, including a finished video's URL", async () => {
    const res = await request(app()).get("/api/video/status/job123");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "succeeded", output: "https://example.com/video.mp4" });
  });

  it("turns a model failure into a clear error status", async () => {
    const video = fakeVideo({
      checkStatus: vi.fn(async () => {
        const { ModelError } = await import("../server/gemini.js");
        throw new ModelError("The talking-video model failed: bad input.", 502);
      }),
    });
    const res = await request(app({ video })).get("/api/video/status/job123");
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/bad input/);
  });

  it("reports which providers have a key configured", async () => {
    const res = await request(app()).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("gemini");
    expect(res.body).toHaveProperty("elevenlabs");
    expect(res.body).toHaveProperty("replicate");
  });

  it("rate limits repeated script requests", async () => {
    const a = createApp({ generate: fakeGenerate(), tts: fakeTts(), video: fakeVideo(), limiter: rateLimit({ max: 1 }), mediaLimiter: noLimit });
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(200);
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(429);
  });
});
