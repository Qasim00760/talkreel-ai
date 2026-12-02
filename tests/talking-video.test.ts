import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake Hugging Face Space: each test sets what a Space's job yields.
const runs: Record<string, () => AsyncGenerator<unknown>> = {};
const calls: { space: string; endpoint: string; data: unknown[] }[] = [];

vi.mock("@gradio/client", () => ({
  handle_file: (f: unknown) => f,
  Client: {
    connect: async (space: string, _opts?: unknown) => ({
      submit: (endpoint: string, data: unknown[]) => {
        calls.push({ space, endpoint, data });
        return runs[space]();
      },
      close: () => {},
    }),
  },
}));

const { makeTalkingVideo, SPACES } = await import("../src/lib/talkingVideo");

const PHOTO = "data:image/jpeg;base64,/9j/AAAA";
const VOICE = "data:audio/wav;base64,UklGRgAAAABXQVZF";

beforeEach(() => {
  calls.length = 0;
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
    expect([preprocess, still, enhancer, batch, size, pose]).toEqual(["full", true, true, 2, 256, 0]);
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
    await expect(makeTalkingVideo(PHOTO, VOICE, () => {})).rejects.toThrow(/free GPU time/);
  });
});

describe("error wording", () => {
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
