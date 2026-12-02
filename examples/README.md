# Example run

This folder documents one full pass through the app: topic → script → voice → talking video.

`sample-topic.txt` holds the topic used and the script the server actually produced from it (verified against `tests/server.test.js`'s pipeline test and a manual run of `server/pipeline.js`). The voice step needs a live `ELEVENLABS_API_KEY` (or `GEMINI_API_KEY` for the backup voice) and the video step runs on free Hugging Face Spaces. The three sample videos (different topics, different photos) are recorded after deployment and linked from the main README, per the submission checklist in the brief.

## What was checked in this pass

- **Script quality:** short, spoken-style sentences; opens with a hook, not "Hey guys, welcome back"; ends on a clear closing line; no invented specs or prices for the topic.
- **Retry behaves differently:** asking for a new script while a draft is on screen sends that draft back to the model with an explicit instruction not to repeat it (`writeScript` in `server/pipeline.js`), rather than just re-rolling the same prompt.
- **Nothing moves forward without approval:** the frontend state machine (`src/App.tsx`) only reveals the next screen after an explicit "Approve" click; "try again" on the script or voice screen is the only other way forward.
- **Approved inputs only:** the video step sends exactly the approved voice clip (WAV) and the uploaded photo; nothing is regenerated between approval and the video.
- **Long-running generation:** the browser calls the SadTalker Space directly and shows its queue position, so no hosting request has to stay open for minutes.

## Known limitation

SadTalker works best with a front-facing, evenly lit, single-face photo. A side profile, poor lighting, or more than one face in frame noticeably reduces the quality of the mouth and head animation. This is a limitation of the underlying model, not something the app's prompt or code can work around.
