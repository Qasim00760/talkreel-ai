import { useRef, useState } from "react";
import type { VoiceId } from "../lib/api";
import { downloadVideo, VOICES } from "../lib/api";
import { MODEL_IDS, MODELS, type ModelId } from "../lib/talkingVideo";

/** Average speaking pace, used to estimate video length from the script. */
const WORDS_PER_MINUTE = 150;

export function scriptLength(script: string) {
  const words = script.trim().split(/\s+/).filter(Boolean).length;
  const seconds = Math.round((words / WORDS_PER_MINUTE) * 60);
  return `${words} words, about ${seconds} seconds`;
}

function StepHeader({ title, text }: { title: string; text: string }) {
  return (
    <header className="step-header">
      <h1>{title}</h1>
      <p>{text}</p>
    </header>
  );
}

export function TopicStep({ initial, onSubmit, busy, error }: { initial: string; onSubmit: (topic: string) => void; busy: boolean; error: string }) {
  const [topic, setTopic] = useState(initial);
  const ready = topic.trim().length >= 3;
  return (
    <section className="work">
      <StepHeader title="Topic" text="Type what the video should be about. The app writes a short script for it." />
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSubmit(topic.trim());
        }}
      >
        <label className="field-label" htmlFor="topic">
          Video topic
        </label>
        <input id="topic" className="text-input" autoFocus value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="For example: the new iPhone camera" maxLength={200} />
        <p className="field-help">One short line is enough. The script will be about 30 to 40 seconds long.</p>
        {error && <p className="error-text">{error}</p>}
        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={busy || !ready}>
            {busy ? "Writing script..." : "Write script"}
          </button>
        </div>
      </form>
    </section>
  );
}

export function ScriptStep({
  script,
  busy,
  error,
  note,
  onApprove,
  onRetry,
}: {
  script: string;
  busy: boolean;
  error: string;
  note: string;
  onApprove: () => void;
  onRetry: () => void;
}) {
  return (
    <section className="work">
      <StepHeader title="Script" text="Read the script. Approve it, or ask for a new one." />
      <div className="card">
        <div className="card-top">
          <span className="field-label">Script</span>
          <span className="meta">{scriptLength(script)}</span>
        </div>
        <div className="script-box">{script}</div>
        {note && <p className="note">{note}</p>}
        {error && <p className="error-text">{error}</p>}
        <div className="actions">
          <button className="btn btn-secondary" onClick={onRetry} disabled={busy}>
            {busy ? "Writing..." : "Write a new one"}
          </button>
          <button className="btn btn-primary" onClick={onApprove} disabled={busy}>
            Approve script
          </button>
        </div>
      </div>
    </section>
  );
}

export function VoiceStep({
  busy,
  error,
  audio,
  note,
  noteIsWarning,
  voice,
  onVoiceChange,
  onGenerate,
  onApprove,
}: {
  busy: boolean;
  error: string;
  audio: string;
  note: string;
  noteIsWarning: boolean;
  voice: VoiceId;
  onVoiceChange: (v: VoiceId) => void;
  onGenerate: () => void;
  onApprove: () => void;
}) {
  return (
    <section className="work">
      <StepHeader title="Voice" text="Choose a voice and listen to the script read aloud." />
      <div className="card">
        <span className="field-label">Voice</span>
        <div className="voice-list" role="radiogroup" aria-label="Voice">
          {VOICES.map((v) => (
            <label key={v.id} className={`voice-option ${voice === v.id ? "selected" : ""}`}>
              <input type="radio" name="voice" checked={voice === v.id} onChange={() => onVoiceChange(v.id)} disabled={busy} />
              <span className="voice-name">{v.label}</span>
              <span className="voice-desc">{v.description}</span>
            </label>
          ))}
        </div>

        {audio && (
          <div className="listen">
            <span className="field-label">Listen</span>
            <audio className="audio-player" controls src={audio} />
            {note && <p className={noteIsWarning ? "note" : "note note-info"}>{note}</p>}
          </div>
        )}

        {error && <p className="error-text">{error}</p>}
        <div className="actions">
          {!audio ? (
            <button className="btn btn-primary" onClick={onGenerate} disabled={busy}>
              {busy ? "Generating voice..." : "Generate voice"}
            </button>
          ) : (
            <>
              <button className="btn btn-secondary" onClick={onGenerate} disabled={busy}>
                {busy ? "Generating..." : "Generate again"}
              </button>
              <button className="btn btn-primary" onClick={onApprove} disabled={busy}>
                Approve voice
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function PhotoStep({
  photo,
  error,
  model,
  onModelChange,
  token,
  tokenValid,
  onTokenChange,
  onPhotoChange,
  onCreate,
}: {
  photo: string;
  error: string;
  model: ModelId;
  onModelChange: (m: ModelId) => void;
  token: string;
  tokenValid: boolean;
  onTokenChange: (t: string) => void;
  onPhotoChange: (file: File) => void;
  onCreate: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const tokenProblem = token.trim() !== "" && !tokenValid;
  return (
    <section className="work">
      <StepHeader title="Photo" text="Upload a clear photo of your face. The video will use this photo." />
      <div className="card">
        <button type="button" className={`dropzone ${photo ? "has-photo" : ""}`} onClick={() => fileRef.current?.click()}>
          {photo ? (
            <>
              <img src={photo} alt="Your photo" />
              <span className="dropzone-change">Change photo</span>
            </>
          ) : (
            <>
              <span className="dropzone-title">Choose a photo</span>
              <span className="dropzone-help">JPG or PNG, up to 10 MB</span>
            </>
          )}
        </button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && onPhotoChange(e.target.files[0])} />

        <ul className="tips">
          <li>Face the camera directly</li>
          <li>Only one person in the photo</li>
          <li>Good light, with the face not covered</li>
        </ul>

        <span className="field-label">Video model</span>
        <div className="voice-list" role="radiogroup" aria-label="Video model">
          {MODEL_IDS.map((id) => (
            <label key={id} className={`voice-option ${model === id ? "selected" : ""}`}>
              <input type="radio" name="video-model" checked={model === id} onChange={() => onModelChange(id)} />
              <span className="voice-name">{MODELS[id].label}</span>
              <span className="voice-desc">{MODELS[id].description}</span>
            </label>
          ))}
        </div>

        <details className="token-box">
          <summary>Your own Hugging Face token (optional)</summary>
          <p className="field-help">
            Videos are made on free Hugging Face GPUs with this site's own allowance, which everyone shares and which can run out for the day. If the chosen model has no GPU
            time left, the app tries the other model. To use your own free allowance instead (5 minutes a day), create a token with Read access at{" "}
            <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">huggingface.co/settings/tokens</a> and paste it here.
          </p>
          <label className="field-label" htmlFor="hf-token">
            Hugging Face token
          </label>
          <input
            id="hf-token"
            className="text-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="hf_..."
            value={token}
            onChange={(e) => onTokenChange(e.target.value)}
          />
          <p className="field-help">{tokenProblem ? "This does not look like a Hugging Face token. It should start with hf_." : "Saved only in this browser and sent only to Hugging Face."}</p>
        </details>

        {error && <p className="error-text">{error}</p>}
        <div className="actions">
          <button className="btn btn-primary" onClick={onCreate} disabled={!photo || tokenProblem}>
            Create video
          </button>
        </div>
      </div>
    </section>
  );
}

export function VideoStep({
  model,
  progress,
  output,
  error,
  onRetry,
  onRestart,
}: {
  model: ModelId;
  progress: string;
  output: string | null;
  error: string;
  onRetry: () => void;
  onRestart: () => void;
}) {
  if (error) {
    return (
      <section className="work">
        <StepHeader title="Video failed" text="Your script and voice are saved. You can try again with the same or a different photo." />
        <div className="card">
          <p className="error-text">{error}</p>
          <div className="actions">
            <button className="btn btn-secondary" onClick={onRestart}>
              Start over
            </button>
            <button className="btn btn-primary" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
      </section>
    );
  }
  if (output) {
    return (
      <section className="work">
        <StepHeader title="Video ready" text={`Made with ${MODELS[model].label}. Watch it in the preview, then download it.`} />
        <div className="card">
          <div className="actions actions-start">
            <button className="btn btn-primary" onClick={() => downloadVideo(output)}>
              Download video
            </button>
            <button className="btn btn-secondary" onClick={onRestart}>
              Create another video
            </button>
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="work">
      <StepHeader title="Creating video" text={`${MODELS[model].label}: ${MODELS[model].wait.toLowerCase()} Keep this page open.`} />
      <div className="card progress-card">
        <span className="spinner" aria-hidden="true" />
        <p aria-live="polite">{progress}</p>
      </div>
    </section>
  );
}
