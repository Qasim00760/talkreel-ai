import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp, rateLimit } from "../server/app.js";
import { parseDataUrl, pcmToWav, resamplePcm } from "../server/audio.js";
import { createElevenLabsClient, ELEVEN_VOICES } from "../server/elevenlabs.js";
import { createGeminiTts, rankTtsModels } from "../server/gemini-tts.js";
import { ModelError } from "../server/gemini.js";
import { writeScript } from "../server/pipeline.js";
import { scriptJsonSchema } from "../server/schemas.js";
import { createVoiceChain } from "../server/voice.js";

const WAV = "data:audio/wav;base64,UklGRgAAAABXQVZF";

function fakeGenerate(script = "This is a short, natural sounding test script about a gadget that just launched, written the way a real reviewer would talk.") {
  const g = vi.fn(async () => ({ script }));
  g.modelName = () => "fake-model";
  g.fallbackReason = () => "";
  return g;
}
const fakeVoice = () => ({ speak: vi.fn(async () => ({ audio: WAV, provider: "ElevenLabs", fallback: "" })) });
const noLimit = (_q, _s, next) => next();
const app = (opts = {}) =>
  createApp({ generate: fakeGenerate(), voice: fakeVoice(), limiter: noLimit, mediaLimiter: noLimit, ...opts });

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

describe("plain text clean-up", () => {
  it("turns typographic dashes, quotes and spaces into plain characters", async () => {
    const { plainText } = await import("../server/pipeline.js");
    const raw = "Foldables felt like sci\u2011fi \u2013 now they\u2019re cheap. Supply chains matured \u2014 finally\u2026 \u201cReally.\u201d\u00a0Done \u2014.";
    expect(plainText(raw)).toBe(`Foldables felt like sci-fi, now they're cheap. Supply chains matured, finally... "Really." Done.`);
  });

  it("is applied to every script the model returns", async () => {
    const out = await writeScript({ topic: "a phone" }, fakeGenerate("It\u2019s here \u2014 and it\u2019s good. That is the whole story."));
    expect(out).toBe("It's here, and it's good. That is the whole story.");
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

  it("rate limits repeated script requests", async () => {
    const a = createApp({ generate: fakeGenerate(), voice: fakeVoice(), limiter: rateLimit({ max: 1 }), mediaLimiter: noLimit });
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(200);
    expect((await request(a).post("/api/script").send({ topic: "a new phone's camera" })).status).toBe(429);
  });
});

describe("free Microsoft Edge backup voice", async () => {
  const { createEdgeTts, escapeXml, EDGE_VOICES } = await import("../server/edge-tts.js");

  function fakeEdge(chunks) {
    const seen = {};
    const createClient = () => ({
      setMetadata: async (voice, format) => Object.assign(seen, { voice, format }),
      toStream: (text) => {
        seen.text = text;
        return { audioStream: (async function* () { yield* chunks; })(), metadataStream: null };
      },
      close: () => (seen.closed = true),
    });
    return { seen, createClient };
  }

  it("speaks the escaped script with the matching voice and returns an MP3 data URL", async () => {
    const { seen, createClient } = fakeEdge([Buffer.alloc(800, 1), Buffer.alloc(800, 2)]);
    const audio = await createEdgeTts({ createClient }).textToSpeech("Salt & pepper <fast>", "male");
    expect(audio.startsWith("data:audio/mpeg;base64,")).toBe(true);
    expect(seen).toMatchObject({ voice: EDGE_VOICES.male, text: "Salt &amp; pepper &lt;fast&gt;", closed: true });
    expect(escapeXml(`"it's"`)).toBe("&quot;it&apos;s&quot;");
  });

  it("reports a plain error when no audio comes back", async () => {
    const { createClient } = fakeEdge([]);
    await expect(createEdgeTts({ createClient }).textToSpeech("Hello there.", "female")).rejects.toThrow(/Microsoft Edge/);
  });

  it("is used after ElevenLabs and Gemini fail, and the screen gets ElevenLabs' reason", async () => {
    const fail = (name, msg) => {
      const textToSpeech = async () => { throw new Error(msg); };
      textToSpeech.providerName = () => name;
      return { textToSpeech };
    };
    const edge = { textToSpeech: Object.assign(async () => "data:audio/mpeg;base64,AAA", { providerName: () => "Microsoft Edge voice" }) };
    const out = await createVoiceChain([fail("ElevenLabs", "quota_exceeded"), fail("Gemini TTS", "not available"), edge]).speak("Hi.", "female");
    expect(out).toEqual({ audio: "data:audio/mpeg;base64,AAA", provider: "Microsoft Edge voice", fallback: "quota_exceeded" });
  });
});

describe("DeepSeek on OpenRouter (script model)", async () => {
  const { createOpenRouterGenerator, parseJsonObject, DEFAULT_OPENROUTER_MODEL } = await import("../server/openrouter.js");
  const { scriptJsonSchema } = await import("../server/schemas.js");
  const { createDefaultGenerator } = await import("../server/providers.js");

  it("asks the free DeepSeek model for a JSON object and parses the answer", async () => {
    let sent;
    const fetchImpl = async (url, init) => {
      sent = { url, body: JSON.parse(init.body), auth: init.headers.Authorization };
      return { ok: true, json: async () => ({ choices: [{ message: { content: '```json\n{"script":"Hello from DeepSeek, a short test script."}\n```' } }] }) };
    };
    const gen = createOpenRouterGenerator({ apiKey: "k", fetchImpl });
    const out = await gen({ system: "sys", prompt: "p", schema: scriptJsonSchema, temperature: 0.8 });
    expect(out.script).toMatch(/DeepSeek/);
    expect(sent.body.model).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(sent.body.response_format).toEqual({ type: "json_object" });
    expect(sent.body.messages[0].content).toMatch(/"script"/);
    expect(sent.auth).toBe("Bearer k");
    expect(gen.modelName()).toBe("openrouter/deepseek/deepseek-v4.1-flash-1214:free");
  });

  it("turns a rate limit into a 429 so the next provider is tried", async () => {
    const fetchImpl = async () => ({ ok: false, status: 429, text: async () => "rate limited" });
    await expect(createOpenRouterGenerator({ apiKey: "k", fetchImpl })({ system: "s", prompt: "p", schema: scriptJsonSchema })).rejects.toMatchObject({ status: 429 });
  });

  it("goes first only when OPENROUTER_API_KEY is set", () => {
    expect(createDefaultGenerator({ OPENROUTER_API_KEY: "a", GROQ_API_KEY: "b" }).modelName()).toMatch(/^openrouter\//);
    expect(createDefaultGenerator({ GROQ_API_KEY: "b" }).modelName()).toMatch(/^groq\//);
    expect(parseJsonObject('Sure: {"script":"x"}')).toEqual({ script: "x" });
  });
});

describe("talking video on the server", async () => {
  const { createTalkingVideoRunner, SERVER_MODELS } = await import("../server/talking-video.js");
  const PHOTO_URL = "data:image/jpeg;base64,/9j/AAAA";
  const AUDIO_URL = "data:audio/wav;base64,UklGRgAAAABXQVZF";

  function fakeConnect(outcomes) {
    const seen = [];
    const connect = async (id, opts) => ({
      submit: (endpoint, data) => {
        seen.push({ id, endpoint, token: opts.token, n: data.length });
        return outcomes[id]();
      },
      close: () => {},
    });
    return { seen, connect };
  }
  const quota = async function* () {
    yield { type: "status", stage: "error", message: "You have exceeded your ZeroGPU quota (180s requested vs. 0s left). Try again in 0:00:00" };
  };

  it("uses the owner's HF_TOKEN and returns MoDA's video", async () => {
    const { seen, connect } = fakeConnect({
      [SERVER_MODELS.moda.spaces[0].id]: async function* () {
        yield { type: "data", data: [{ video: { url: "https://m.hf.space/file=final.mp4" } }] };
      },
    });
    const runner = createTalkingVideoRunner({ token: "hf_owner", connect });
    expect(runner.hasToken).toBe(true);
    expect(await runner.make({ photo: PHOTO_URL, audio: AUDIO_URL, model: "moda" })).toEqual({ url: "https://m.hf.space/file=final.mp4", model: "moda" });
    expect(seen[0]).toMatchObject({ id: "multimodalart/MoDA-fast-talking-head", endpoint: "/generate_motion", token: "hf_owner", n: 4 });
  });

  it("falls back to SadTalker when MoDA has no GPU time, without trying MoDA's backup Space", async () => {
    const { seen, connect } = fakeConnect({
      [SERVER_MODELS.moda.spaces[0].id]: quota,
      [SERVER_MODELS.sadtalker.spaces[0].id]: async function* () {
        yield { type: "data", data: [{ url: "https://s.hf.space/file=b.mp4" }] };
      },
    });
    const progress = [];
    const out = await createTalkingVideoRunner({ token: undefined, connect }).make({ photo: PHOTO_URL, audio: AUDIO_URL }, (m) => progress.push(m));
    expect(out).toEqual({ url: "https://s.hf.space/file=b.mp4", model: "sadtalker" });
    expect(seen.map((s) => s.id)).toEqual(["multimodalart/MoDA-fast-talking-head", "UnitedK/my-sadtalker"]);
    expect(progress).toContain("MoDA (fast) could not make the video. Trying SadTalker.");
  });

  it("streams progress and the result from /api/video", async () => {
    const video = { make: vi.fn(async (_body, onProgress) => (onProgress("Making the video."), { url: "https://v.mp4", model: "moda" })), hasToken: true };
    const res = await request(app({ video })).post("/api/video").send({ photo: PHOTO_URL, audio: AUDIO_URL, model: "moda" });
    expect(res.status).toBe(200);
    expect(res.text.trim().split("\n").map((l) => JSON.parse(l))).toEqual([
      { type: "progress", message: "Making the video." },
      { type: "done", url: "https://v.mp4", model: "moda" },
    ]);
  });

  it("rejects a request without a photo", async () => {
    const res = await request(app()).post("/api/video").send({ audio: AUDIO_URL });
    expect(res.status).toBe(400);
  });
});

describe("free Fish Audio voice on OpenRouter", async () => {
  const { createFishTts, FISH_VOICES, DEFAULT_FISH_MODEL } = await import("../server/fish-tts.js");
  const mp3 = (status = 200) =>
    new Response(status === 200 ? new Uint8Array(2000).fill(7) : JSON.stringify({ error: { message: "bad voice" } }), {
      status,
      headers: { "content-type": status === 200 ? "audio/mpeg" : "application/json" },
    });

  it("asks OpenRouter for an MP3 with the matching Fish voice", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => (calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }), mp3());
    const audio = await createFishTts({ apiKey: "k", fetchImpl }).textToSpeech("Hello there.", "male");
    expect(audio.startsWith("data:audio/mpeg;base64,")).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/audio/speech");
    expect(calls[0].auth).toBe("Bearer k");
    expect(calls[0].body).toMatchObject({ model: DEFAULT_FISH_MODEL, input: "Hello there.", response_format: "mp3", voice: FISH_VOICES.male });
  });

  it("tries Fish's default voice when the voice id is refused", async () => {
    const bodies = [];
    const fetchImpl = async (_u, init) => (bodies.push(JSON.parse(init.body)), bodies.length === 1 ? mp3(400) : mp3());
    await createFishTts({ apiKey: "k", fetchImpl }).textToSpeech("Hello there.", "deep");
    expect(bodies[0].voice).toBe(FISH_VOICES.deep);
    expect(bodies[1].voice).toBeUndefined();
  });

  it("explains a failure so the next voice can take over", async () => {
    const fetchImpl = async () => new Response("{}", { status: 503 });
    await expect(createFishTts({ apiKey: "k", fetchImpl }).textToSpeech("Hello there.")).rejects.toThrow(/Fish Audio/);
  });
});
