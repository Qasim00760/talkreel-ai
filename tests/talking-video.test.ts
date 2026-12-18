import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake Hugging Face Space: each test sets what a Space's job yields.
const runs: Record<string, () => AsyncGenerator<unknown>> = {};
const calls: { space: string; endpoint: string; data: unknown[] }[] = [];
const connects: { space: string; opts: Record<string, unknown> }[] = [];

vi.mock("@gradio/client", () => ({
  handle_file: (f: unknown) => f,
  Client: {
    connect: async (space: string, opts: Record<string, unknown> = {}) => (connects.push({ space, opts }), {
      submit: (endpoint: string, data: unknown[]) => {
        calls.push({ space, endpoint, data });
        return runs[space]();
      },
      close: () => {},
    }),
  },
}));

const { isHfToken, makeTalkingVideo: run, MODELS, SPACES } = await import("../src/lib/talkingVideo");
// The SadTalker tests below predate the model choice; they pick SadTalker explicitly.
const makeTalkingVideo = (p: string, v: string, cb: (x: { message: string }) => void, token?: `hf_${string}`) => run(p, v, cb, token, "sadtalker");

const PHOTO = "data:image/jpeg;base64,/9j/AAAA";
const VOICE = "data:audio/wav;base64,UklGRgAAAABXQVZF";

beforeEach(() => {
  calls.length = 0;
  connects.length = 0;
});

describe("free talking video (SadTalker on Hugging Face)", () => {
  it("sends the approved photo and voice in the Space's input order and returns the video URL", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "pending", queue: true, position: 1, eta: 20 };
      yield { type: "data", data: [{ video: { url: "https://unitedk-my-sadtalker.hf.space/file=out.mp4" }, subtitles: null }] };
    };
    const progress: string[] = [];
    const url = await makeTalkingVideo(PHOTO, VOICE, (p) => progress.push(p.message));
    expect(url).toBe("https://unitedk-my-sadtalker.hf.space/file=out.mp4");
    const [photo, voice, preprocess, still, enhancer, batch, size, pose] = calls[0].data as [File, File, ...unknown[]];
    expect(calls[0]).toMatchObject({ space: "UnitedK/my-sadtalker", endpoint: "/generate_video" });
    expect(photo.name).toBe("photo.jpg");
    expect(voice.name).toBe("voice.wav");
    expect([preprocess, still, enhancer, batch, size, pose]).toEqual(["crop", false, false, 2, 256, 0]);
    expect(progress.some((m) => m.includes("position 2"))).toBe(true);
  });

  it("moves to the backup Space when the first one fails", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "Space is sleeping" };
    };
    runs[SPACES[1].id] = async function* () {
      yield { type: "data", data: [{ url: "https://maxmind-sadtalker.hf.space/file=b.mp4" }] };
    };
    expect(await makeTalkingVideo(PHOTO, VOICE, () => {})).toBe("https://maxmind-sadtalker.hf.space/file=b.mp4");
    expect(calls.map((c) => c.endpoint)).toEqual(["/generate_video", "/generate"]);
  });

  it("stops at a face problem instead of retrying, with advice the person can act on", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "Can not detect the face in the source image" };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/front-facing/);
    expect(calls).toHaveLength(1);
  });

  it("explains a used-up free GPU quota", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "You have exceeded your free GPU quota (60s requested vs. 12s left)." };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/free GPU time.*24 hours/);
  });

  it("shows how long until the free GPU time frees up when Hugging Face says so", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "You have exceeded your GPU quota (60s requested vs. 0s left). Try again in 2:10:33" };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/frees up again in 2:10:33/);
  });
});

describe("error wording", () => {
  it("explains an aborted GPU run and does not waste the backup Space on it", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "GPU task aborted" };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/ran out while the video was being made/);
    expect(calls).toHaveLength(1);
  });

  it("reports the Space's own last message when it ends without a video, and tries the backup", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "log", log: "ZeroGPU worker error", level: "warning" };
      yield { type: "data", data: [null] };
    };
    runs[SPACES[1].id] = async function* () {
      yield { type: "status", stage: "complete" };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/ZeroGPU worker error.*Backup: .*no video returned/);
    expect(calls).toHaveLength(2);
  });

  it("does not mistake a huggingface.co connection error for a face problem", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "Could not reach huggingface.co" };
    };
    runs[SPACES[1].id] = async function* () {
      yield { type: "data", data: [{ url: "https://maxmind-sadtalker.hf.space/file=c.mp4" }] };
    };
    expect(await makeTalkingVideo(PHOTO, VOICE, () => {})).toMatch(/c\.mp4$/);
  });
});

describe("Hugging Face token", () => {
  const ok = async function* () {
    yield { type: "data", data: [{ url: "https://x.hf.space/file=v.mp4" }] };
  };

  it("is sent to the Space only when one is given", async () => {
    runs[SPACES[0].id] = ok;
    await makeTalkingVideo(PHOTO, VOICE, () => {}, "hf_abcdefghijklmnopqrstuvwxyz");
    expect(connects[0].opts.token).toBe("hf_abcdefghijklmnopqrstuvwxyz");
    await makeTalkingVideo(PHOTO, VOICE, () => {});
    expect(connects[1].opts).not.toHaveProperty("token");
  });

  it("recognises real-looking tokens only", () => {
    expect(isHfToken("hf_abcdefghijklmnopqrstuvwxyz")).toBe(true);
    expect(isHfToken("abc")).toBe(false);
    expect(isHfToken("hf_short")).toBe(false);
  });

  it("stops and explains when Hugging Face rejects the token", async () => {
    runs[SPACES[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "401 Unauthorized" };
    };
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {}, "hf_abcdefghijklmnopqrstuvwxyz")).rejects.toThrow(/did not accept the token/);
    expect(calls).toHaveLength(1);
  });
});

describe("MoDA (fast), the default model", () => {
  const [main, backup] = MODELS.moda.spaces;

  it("is used when no model is chosen, with the Space's input order: image, audio, emotion, CFG scale", async () => {
    runs[main.id] = async function* () {
      yield { type: "status", stage: "generating" };
      yield { type: "data", data: [{ video: { url: "https://multimodalart-moda-fast-talking-head.hf.space/file=final_out.mp4" }, subtitles: null }] };
    };
    const progress: string[] = [];
    const url = await run(PHOTO, VOICE, (p) => progress.push(p.message));
    expect(url).toMatch(/final_out\.mp4$/);
    expect(calls[0]).toMatchObject({ space: "multimodalart/MoDA-fast-talking-head", endpoint: "/generate_motion" });
    const [photo, voice, emotion, cfg] = calls[0].data as [File, File, string, number];
    expect([photo.name, voice.name, emotion, cfg]).toEqual(["photo.jpg", "voice.wav", "None", 1.2]);
    expect(calls[0].data).toHaveLength(4);
    expect(progress.some((m) => m.includes("about a minute"))).toBe(true);
  });

  it("moves to the backup MoDA Space, never to SadTalker", async () => {
    runs[main.id] = async function* () {
      yield { type: "status", stage: "error", message: "Space is sleeping" };
    };
    runs[backup.id] = async function* () {
      yield { type: "data", data: [{ url: "https://zarroug-moda-fast-talking-head.hf.space/file=final_b.mp4" }] };
    };
    expect(await run(PHOTO, VOICE, () => {}, undefined, "moda")).toMatch(/final_b\.mp4$/);
    expect(calls.map((c) => c.space)).toEqual([main.id, backup.id]);
  });
});

describe("MoDA without a token", () => {
  it("explains that the request is bigger than the free allowance instead of saying to wait 0:00:00", async () => {
    runs[MODELS.moda.spaces[0].id] = async function* () {
      yield { type: "status", stage: "error", message: "You have exceeded your ZeroGPU quota (180s requested vs. 0s left). Try again in 0:00:00" };
    };
    const err = await run(PHOTO, VOICE, () => {}).catch((e: Error) => e.message);
    expect(err).toMatch(/180 seconds.*Hugging Face token.*SadTalker/);
    expect(err).not.toMatch(/0:00:00/);
    expect(calls).toHaveLength(1); // the backup Space would be refused the same way
  });
});
