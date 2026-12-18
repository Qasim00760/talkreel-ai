# TalkReel AI

Turn one topic and one photo into a short talking-head video, with no camera, mic or filming. Type a topic, and the app writes a script, speaks it in a natural voice, then animates your uploaded photo to talk along with that voice. You approve the script and the voice before either one is used, so the finished video never says or sounds like something you didn't sign off on.

**Live demo:** https://talkreel-ai.vercel.app

## How it works

1. **Topic → script.** You type a topic. Gemini (with Groq as an automatic backup when Gemini is out of quota or busy) writes a short, spoken-style script that sounds like a reviewer talking, not a list of facts.
2. **Approve or retry the script.** If you ask for a new one, the model is told not to repeat the draft you rejected.
3. **Script → voice.** Once you approve the script, pick a voice and ElevenLabs turns it into an audio clip. If ElevenLabs refuses (free limit reached, or a plan restriction), the free Fish Audio S3 Pro voice on OpenRouter speaks it instead (when OPENROUTER_API_KEY is set), then Gemini text-to-speech, and last the free Microsoft Edge voices; the screen says which one did and why. Listen before moving on.
4. **Approve or retry the voice**, same pattern as the script.
5. **Photo → talking video.** Upload a clear photo of your face and pick the video model: **MoDA (fast)**, the default, or **SadTalker**. The approved photo and voice clip go to that model running free on Hugging Face Spaces, which animates the photo's mouth and head to match the audio.
6. **Watch and download** the finished video.

Generation takes about a minute with MoDA and one to several minutes with SadTalker on the free GPU, so the browser talks to the Hugging Face Space directly (with the official `@gradio/client`) instead of through a serverless function that would time out. The screen shows the queue position while it waits, and a second Space for the same model is used if the first is down or busy. Without an account, Hugging Face gives each network about 2 minutes of free GPU time a day; pasting a free Hugging Face token on the Photo step uses that account's larger daily allowance instead. MoDA asks for 3 minutes of GPU time per video, more than the 2 free minutes without an account, so MoDA needs a token (a free account gets 5 minutes a day); SadTalker works without one. The token stays in the browser and is sent only to Hugging Face. Visitors who leave the field empty do not need a token at all: the server makes the video with the owner's `HF_TOKEN` (set once in the hosting settings, never sent to the browser) and streams the queue position back. If the chosen model has no GPU time left, the app tries the other model automatically and says which one made the video.

## Why this shape

The brief's one hard rule is that the person stays in control at every step: nothing moves forward without an explicit approval, and "try again" has to actually produce something different. That ruled out a single "generate everything" button. The script, the voice and the video are separate requests, each gated by a button click, with the previous approved draft passed back into the model so a retry isn't just a reroll of the same text.

## Stack

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Node.js + Express, deployed as a single Vercel project (static site + serverless functions)
- **Script:** DeepSeek V4.1 Flash on OpenRouter's free tier when `OPENROUTER_API_KEY` is set, then Google Gemini (`@google/genai`), then Groq as automatic fallbacks. It is the same two-provider pattern used in the other Generative AI projects in this portfolio, with structured JSON output and a 60-second cooldown on whichever provider last hit its quota
- **Voice:** ElevenLabs text-to-speech (Flash v2.5, current default voices), with the free Fish Audio S3 Pro voice (OpenRouter), Gemini TTS and then the free Microsoft Edge Read Aloud voices (no key needed, MP3 converted to WAV in the browser) as automatic backups. ElevenLabs and Gemini return raw PCM that the server wraps as a 16 kHz WAV, because SadTalker reads WAV, not MP3
- **Talking photo:** [MoDA](https://arxiv.org/abs/2507.03256) (fast version, default) or [SadTalker](https://github.com/OpenTalker/SadTalker) on free Hugging Face Spaces (ZeroGPU), called from the browser with `@gradio/client`. No GPU, model weights or paid API needed; the free GPU quota counts per visitor
- **Testing:** Vitest + Supertest, with the AI/voice/video providers mocked so tests run without real API calls

## Running it locally

```bash
npm install
cp .env.example .env   # add your own keys (see below)
npm run dev
```

This starts the Express API on `:3001` and the Vite dev server on `:5173` (proxied to the API).

### API keys

| Key | Where to get a free one | Used for |
|---|---|---|
| `GEMINI_API_KEY` | https://aistudio.google.com/apikey | Script writing (primary) |
| `GROQ_API_KEY` | https://console.groq.com/keys | Script writing (backup, used automatically if Gemini is out of quota) |
| `ELEVENLABS_API_KEY` | https://elevenlabs.io/app/developers/api-keys | Text-to-speech (Gemini TTS is used if it refuses) |

All of these are free tiers with limits (the Hugging Face GPU quota resets daily), so plan testing in advance.

## What's deliberately not included

Per the brief, these are future work, not part of this submission:

- Automatically uploading the finished video to YouTube
- More than one spoken language at a time
- Automatically adding background music or extra clips

## Project structure

```
server/      Express API: script writing and voice (ElevenLabs, Gemini TTS backup)
src/lib/talkingVideo.ts  Calls MoDA or SadTalker on Hugging Face from the browser
prompts/     The system and script-writing prompts sent to the language model
src/         React frontend (the four-screen flow)
examples/    A sample run with the script, approved voice, and checks noted
```
