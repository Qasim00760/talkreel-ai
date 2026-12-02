# TalkReel AI

Turn one topic and one photo into a short talking-head video — no camera, no mic, no filming. Type a topic, and the app writes a script, speaks it in a natural voice, then animates your uploaded photo to talk along with that voice. You approve the script and the voice before either one is used, so the finished video never says or sounds like something you didn't sign off on.

**Live demo:** _add after deploying_
**Video of it working:** see `docs/screenshots/`

## How it works

1. **Topic → script.** You type a topic. Gemini (with Groq as an automatic backup when Gemini is out of quota or busy) writes a short, spoken-style script — not a wall of facts, something a real reviewer would actually say on camera.
2. **Approve or retry the script.** Don't like it? Try again — the model is told not to repeat the draft you rejected.
3. **Script → voice.** Once you approve the script, pick a voice and ElevenLabs turns it into an audio clip. If ElevenLabs refuses (free limit reached, or a plan restriction), Gemini text-to-speech speaks it instead, and the screen says which one did and why. Listen before moving on.
4. **Approve or retry the voice**, same pattern as the script.
5. **Photo → talking video.** Upload a clear photo of your face. The approved photo and voice clip go to SadTalker (hosted on Replicate), which animates the photo's mouth and head to match the audio.
6. **Watch and download** the finished video.

Generation takes 1–3 minutes, so the app submits the job and polls for its result instead of holding a request open — the screen stays visibly "working" the whole time.

## Why this shape

The brief's one hard rule is that the person stays in control at every step: nothing moves forward without an explicit approval, and "try again" has to actually produce something different. That ruled out a single "generate everything" button — the script, the voice and the video are three separate requests, each gated by a button click, with the previous approved draft passed back into the model so a retry isn't just a reroll of the same text.

## Stack

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Node.js + Express, deployed as a single Vercel project (static site + serverless functions)
- **Script:** Google Gemini (`@google/genai`), with Groq as an automatic fallback — the same two-provider pattern used in the other Generative AI projects in this portfolio, with structured JSON output and a 60-second cooldown on whichever provider last hit its quota
- **Voice:** ElevenLabs text-to-speech (Flash v2.5, current default voices), with Gemini TTS as an automatic backup. Both return raw PCM that the server wraps as a 16 kHz WAV, because SadTalker reads WAV, not MP3
- **Talking photo:** [SadTalker](https://github.com/OpenTalker/SadTalker), called through its hosted version on [Replicate](https://replicate.com/cjwbw/sadtalker) with the official `replicate` client. The photo and voice clip are uploaded as named files (`photo.jpg`, `voice.wav`) through Replicate's Files API, because data URLs are only recommended for small files
- **Testing:** Vitest + Supertest, with the AI/voice/video providers mocked so tests run without real API calls

## Running it locally

```bash
npm install
cp .env.example .env   # add your own keys — see below
npm run dev
```

This starts the Express API on `:3001` and the Vite dev server on `:5173` (proxied to the API).

### API keys

| Key | Where to get a free one | Used for |
|---|---|---|
| `GEMINI_API_KEY` | https://aistudio.google.com/apikey | Script writing (primary) |
| `GROQ_API_KEY` | https://console.groq.com/keys | Script writing (backup, used automatically if Gemini is out of quota) |
| `ELEVENLABS_API_KEY` | https://elevenlabs.io/app/developers/api-keys | Text-to-speech (Gemini TTS is used if it refuses) |
| `REPLICATE_API_TOKEN` | https://replicate.com/account/api-tokens | Talking-photo video generation (SadTalker). Needs billing set up on the account |

All four free tiers have a monthly limit — plan testing in advance rather than the night before.

## What's deliberately not included

Per the brief, these are future work, not part of this submission:

- Automatically uploading the finished video to YouTube
- More than one spoken language at a time
- Automatically adding background music or extra clips

## Project structure

```
server/      Express API: script writing, voice, and talking-video generation
prompts/     The system and script-writing prompts sent to the language model
src/         React frontend (the four-screen flow)
examples/    A sample run with the script, approved voice, and checks noted
```
