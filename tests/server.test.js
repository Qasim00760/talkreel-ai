import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp, rateLimit } from "../server/app.js";
import { parseDataUrl, pcmToWav, resamplePcm } from "../server/audio.js";
import { createElevenLabsClient, ELEVEN_VOICES } from "../server/elevenlabs.js";
import { createGeminiTts, rankTtsModels } from "../server/gemini-tts.js";
import { ModelError } from "../server/gemini.js";
import { writeScript } from "../server/pipeline.js";
import { createReplicateClient, SADTALKER_VERSION } from "../server/replicate.js";
import { scriptJsonSchema } from "../server/schemas.js";
import { createVoiceChain } from "../server/voice.js";

const WAV = "data:audio/wav;base64,UklGRgAAAABXQVZF";
const JPG = "data:image/jpeg;base64,/9j/AAAA";

function fakeGenerate(script = "This is a short, natural sounding test script about a gadget that just launched, written the way a real reviewer would talk.") {
  const g = vi.fn(async () => ({ script }));
  g.modelName = () => "fake-model";
  g.fallbackReason = () => "";
  return g;
}
const fakeVoice = () => ({ speak: vi.fn(async () => ({ audio: WAV, provider: "ElevenLabs", fallback: "" })) });
const fakeVideo = (overrides = {}) => ({
  submit: vi.fn(async () => ({ jobId: "abc123def456", status: "starting" })),
  checkStatus: vi.fn(async () => ({ status: "succeeded", output: "https://replicate.delivery/x/out.mp4" })),
  ...overrides,
});
const noLimit = (_q, _s, next) => next();
const app = (opts = {}) =>
  createApp({ generate: fakeGenerate(), voice: fakeVoice(), video: fakeVideo(), limiter: noLimit, mediaLimiter: noLimit, pollLimiter: noLimit, ...opts });

/** Minimal fetch Response stand-in. */
const reply = (status, body, binary) => ({
  ok: status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
  arrayBuffer: async () => binary ?? new ArrayBuffer(0),
});

describe("script writing", () => {
  it("sends a real JSON Schema (not a Zod object) to the model", async () => {
    const generate = fakeGenerate();
    await writeScript({ topic: "a new laptop" }, generate);
    const { schema, prompt, temperature } = generate.mock.calls[0][0];
    expect(schema).toBe(scriptJsonSchema);
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["script"]);
    expect(prompt).toContain("a new laptop");
    expect(temperature).toBe(0.8);
  });

  it("tells the model not to repeat a rejected draft on try-again", async () => {
    const generate = fakeGenerate();
    await writeScript({ topic: "a new laptop", previousScript: "Old draft text." }, generate);
    expect(generate.mock.calls[0][0].prompt).toContain("Old draft text.");
  });
});

describe("audio helpers", () => {
  it("wraps PCM in a valid 16 kHz mono WAV header", () => {
    const wav = pcmToWav(Buffer.alloc(32000), 16000);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(32000);
    expect(wav.length).toBe(44 + 32000);
  });

  it("resamples 24 kHz speech to 16 kHz (two thirds of the samples)", () => {
    const pcm = Buffer.from(new Int16Array(2400).fill(1000).buffer);
    const out = resamplePcm(pcm, 24000, 16000);
    expect(out.length / 2).toBe(1600);
    expect(new Int16Array(out.buffer, out.byteOffset, 1600)[800]).toBe(1000);
  });

  it("parses data URLs", () => {
    const { mime, bytes } = parseDataUrl("data:audio/wav;base64,AAEC");
    expect(mime).toBe("audio/wav");
    expect([...bytes]).toEqual([0, 1, 2]);
  });
});

describe("ElevenLabs", () => {
  it("asks for 16 kHz PCM from a current default voice and returns a WAV", async () => {
    const fetchImpl = vi.fn(async () => reply(200, {}, new ArrayBuffer(3200)));
    const out = await createElevenLabsClient({ apiKey: "k", fetchImpl }).textToSpeech("Hello there, this is a test.", "male");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICES.male}?output_format=pcm_16000`);
    expect(JSON.parse(init.body).model_id).toBe("eleven_flash_v2_5");
    expect(out.startsWith("data:audio/wav;base64,")).toBe(true);
  });

  it("on 402 for a voice, retries with a default voice the account lists", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.endsWith("/voices")) return reply(200, { voices: [{ voice_id: "cloned1", category: "cloned" }, { voice_id: "premade1", category: "premade" }] });
      if (url.includes("premade1")) return reply(200, {}, new ArrayBuffer(10));
      return reply(402, { detail: { status: "paid_plan_required", message: "Free users cannot use library voices via the API." } });
    });
    const out = await createElevenLabsClient({ apiKey: "k", fetchImpl }).textToSpeech("Hello there, this is a test.");
    expect(out.startsWith("data:audio/wav")).toBe(true);
    expect(fetchImpl.mock.calls.at(-1)[0]).toContain("/text-to-speech/premade1");
  });

  it("surfaces ElevenLabs' own reason when it refuses", async () => {
    const fetchImpl = vi.fn(async () => reply(401, { detail: { status: "detected_unusual_activity", message: "Free Tier usage disabled." } }));
    await expect(createElevenLabsClient({ apiKey: "k", fetchImpl }).textToSpeech("Hello there.")).rejects.toThrow(/detected_unusual_activity/);
  });
});

describe("Gemini backup voice", () => {
  it("prefers the newest stable Flash TTS model", () => {
    expect(rankTtsModels(["models/gemini-2.5-flash-preview-tts", "models/gemini-3.1-flash-tts-preview", "models/gemini-3.8-flash-tts", "models/gemini-3.8-flash"])).toEqual([
      "gemini-3.8-flash-tts",
      "gemini-3.1-flash-tts-preview",
      "gemini-2.5-flash-preview-tts",
    ]);
  });

  it("asks for audio and converts the 24 kHz PCM it returns into a 16 kHz WAV", async () => {
    const pcm = Buffer.from(new Int16Array(2400).buffer).toString("base64");
    const client = {
      models: {
        list: async () => [{ name: "models/gemini-3.8-flash-tts" }],
        generateContent: vi.fn(async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm } }] } }] })),
      },
    };
    const out = await createGeminiTts({ client }).textToSpeech("Hello there.", "male");
    const req = client.models.generateContent.mock.calls[0][0];
    expect(req.model).toBe("gemini-3.8-flash-tts");
    expect(req.config.responseModalities).toEqual(["AUDIO"]);
    expect(req.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Charon");
    const wav = parseDataUrl(out).bytes;
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(1600 * 2);
  });
});

describe("voice chain", () => {
  it("falls back to the next provider and says why", async () => {
    const eleven = { textToSpeech: Object.assign(vi.fn(async () => { throw new ModelError("ElevenLabs refused the request (402: paid_plan_required)."); }), { providerName: () => "ElevenLabs" }) };
    const gemini = { textToSpeech: Object.assign(vi.fn(async () => WAV), { providerName: () => "Gemini TTS" }) };
    const out = await createVoiceChain([eleven, gemini]).speak("Hello there.", "female");
    expect(out).toEqual({ audio: WAV, provider: "Gemini TTS", fallback: "ElevenLabs refused the request (402: paid_plan_required)." });
  });
});

describe("Replicate / SadTalker", () => {
  it("calls the pinned version with SadTalker's real input names and named files", async () => {
    const client = { predictions: { create: vi.fn(async () => ({ id: "p1abcdefghij", status: "starting" })) } };
    const out = await createReplicateClient({ client }).submit({ photo: JPG, audio: WAV });
    expect(out).toEqual({ jobId: "p1abcdefghij", status: "starting" });
    const { version, input } = client.predictions.create.mock.calls[0][0];
    expect(version).toBe(SADTALKER_VERSION);
    expect(input.source_image).toBeInstanceOf(File);
    expect(input.source_image.name).toBe("photo.jpg");
    expect(input.driven_audio.name).toBe("voice.wav"); // SadTalker accepts .wav, not .mp3
    expect(input.still_mode).toBe(true);
    expect(input.preprocess).toBe("full");
    expect(input).not.toHaveProperty("still"); // wrong names from the first version must not come back
    expect(input).not.toHaveProperty("enhancer");
  });

  it("explains a failed run and a missing billing setup", async () => {
    const failed = { predictions: { get: async () => ({ status: "failed", error: "No face detected" }) } };
    await expect(createReplicateClient({ client: failed }).checkStatus("p1abcdefghij")).rejects.toThrow(/No face detected/);
    const unpaid = { predictions: { create: async () => Promise.reject(Object.assign(new Error("Payment required"), { response: { status: 402 } })) } };
    await expect(createReplicateClient({ client: unpaid }).submit({ photo: JPG, audio: WAV })).rejects.toThrow(/prepaid credit/);
  });

  it("only returns the output once the run has succeeded", async () => {
    const running = { predictions: { get: async () => ({ status: "processing", output: null }) } };
    expect(await createReplicateClient({ client: running }).checkStatus("p1abcdefghij")).toEqual({ status: "processing", output: null });
  });
});

describe("API", () => {
  it("writes a script and reports which model answered", async () => {
    const res = await request(app()).post("/api/script").send({ topic: "a new phone's camera" });
    expect(res.status).toBe(200);
    expect(res.body.model).toBe("fake-model");
  });

  it("rejects a topic that is too short", async () => {
    const res = await request(app()).post("/api/script").send({ topic: "hi" });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe("topic");
  });

  it("returns the voice clip and which provider spoke", async () => {
    const voice = fakeVoice();
    const res = await request(app({ voice })).post("/api/voice").send({ script: "A script that is long enough.", voice: "deep" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ audio: WAV, provider: "ElevenLabs", fallback: "" });
    expect(voice.speak.mock.calls[0]).toEqual(["A script that is long enough.", "deep"]);
  });

  it("refuses a script too long to fit the request size limit", async () => {
    const res = await request(app()).post("/api/voice").send({ script: "word ".repeat(400) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/too long/);
  });

  it("accepts a ~3.5 MB photo + voice request (the old 200 KB limit would have refused it)", async () => {
    const audio = `data:audio/wav;base64,${Buffer.alloc(2_500_000).toString("base64")}`;
    const res = await request(app()).post("/api/video").send({ photo: JPG, audio });
    expect(res.status).toBe(200);
    expect(res.body.jobId).toBe("abc123def456");
  });

  it("refuses an MP3 clip, which SadTalker cannot read", async () => {
    const res = await request(app()).post("/api/video").send({ photo: JPG, audio: "data:audio/mpeg;base64,AAAA" });
    expect(res.status).toBe(400);
    expect(res.body.field).toBe("audio");
  });

  it("reports job status and rejects malformed job ids", async () => {
    expect((await request(app()).get("/api/video/status/abc123def456")).body.output).toMatch(/out\.mp4$/);
    expect((await request(app()).get("/api/video/status/..%2F..%2Fsecrets")).status).toBe(400);
  });

  it("rate limits repeated script requests", async () => {
    const a = createApp({ generate: fakeGenerate(), voice: fakeVoice(), video: fakeVideo(), limiter: rateLimit({ max: 1 }), mediaLimiter: noLimit, pollLimiter: noLimit });
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(200);
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(429);
  });
});
