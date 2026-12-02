import { useRef, useState } from "react";
import type { VoiceId } from "../lib/api";
import { downloadVideo, VOICES } from "../lib/api";

export function StepDots({ step }: { step: number }) {
  const labels = ["Topic", "Script", "Voice & photo", "Video"];
  return (
    <div className="step-dots">
      {labels.map((label, i) => (
        <div key={label} className={`step-dot ${i < step ? "done" : i === step ? "active" : ""}`}>
          <span className="dot-mark">{i < step ? "✓" : i + 1}</span>
          <span className="dot-label">{label}</span>
        </div>
      ))}
    </div>
  );
}

export function TopicStep({ onSubmit, busy, error }: { onSubmit: (topic: string) => void; busy: boolean; error: string }) {
  const [topic, setTopic] = useState("");
  return (
    <form
      className="panel topic-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (topic.trim().length >= 3) onSubmit(topic.trim());
      }}
    >
      <h1>What's the video about?</h1>
      <p className="panel-sub">Give it a topic, like a new phone that just launched. The script, voice and talking video all come from this one line.</p>
      <input
        autoFocus
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="e.g. the new iPhone's camera upgrade"
        maxLength={200}
      />
      {error && <p className="error-text">{error}</p>}
      <button className="btn-primary" type="submit" disabled={busy || topic.trim().length < 3}>
        {busy ? "Writing script…" : "Write the script"}
      </button>
    </form>
  );
}

export function ScriptStep({
  script,
  busy,
  error,
  fallbackNote,
  onApprove,
  onRetry,
}: {
  script: string;
  busy: boolean;
  error: string;
  fallbackNote: string;
  onApprove: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="panel">
      <h2>Here's the script</h2>
      <p className="panel-sub">Read it out loud in your head — does it sound like something you'd actually say on camera?</p>
      <div className="script-box">{script}</div>
      {fallbackNote && <p className="hint-text">{fallbackNote}</p>}
      {error && <p className="error-text">{error}</p>}
      <div className="btn-row">
        <button className="btn-ghost" onClick={onRetry} disabled={busy}>
          {busy ? "Writing again…" : "Try again"}
        </button>
        <button className="btn-primary" onClick={onApprove} disabled={busy}>
          Approve script
        </button>
      </div>
    </div>
  );
}

export function VoiceStep({
  busy,
  error,
  audio,
  voiceNote,
  voice,
  onVoiceChange,
  onGenerate,
  voiceApproved,
  onApproveVoice,
  onRetryVoice,
  photoPreview,
  onPhotoChange,
  onCreateVideo,
  videoBusy,
}: {
  busy: boolean;
  error: string;
  audio: string;
  voiceNote: string;
  voice: VoiceId;
  onVoiceChange: (v: VoiceId) => void;
  onGenerate: () => void;
  voiceApproved: boolean;
  onApproveVoice: () => void;
  onRetryVoice: () => void;
  photoPreview: string;
  onPhotoChange: (file: File) => void;
  onCreateVideo: () => void;
  videoBusy: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="panel">
      <h2>Give it a voice</h2>
      <p className="panel-sub">Pick a voice and listen before you move on — once you upload a photo, this is the voice your face will speak with.</p>

      {!audio && (
        <>
          <div className="voice-picker">
            {VOICES.map((v) => (
              <label key={v.id} className={`voice-option ${voice === v.id ? "selected" : ""}`}>
                <input type="radio" name="voice" checked={voice === v.id} onChange={() => onVoiceChange(v.id)} />
                {v.label}
              </label>
            ))}
          </div>
          {error && <p className="error-text">{error}</p>}
          <button className="btn-primary" onClick={onGenerate} disabled={busy}>
            {busy ? "Generating voice…" : "Generate voice"}
          </button>
        </>
      )}

      {audio && !voiceApproved && (
        <>
          <audio className="audio-player" controls src={audio} />
          {voiceNote && <p className="hint-text">{voiceNote}</p>}
          {error && <p className="error-text">{error}</p>}
          <div className="btn-row">
            <button className="btn-ghost" onClick={onRetryVoice} disabled={busy}>
              {busy ? "Generating…" : "Try again"}
            </button>
            <button className="btn-primary" onClick={onApproveVoice}>
              Approve voice
            </button>
          </div>
        </>
      )}

      {voiceApproved && (
        <>
          <audio className="audio-player" controls src={audio} />
          <div className="upload-box" onClick={() => fileRef.current?.click()}>
            {photoPreview ? (
              <img src={photoPreview} alt="Your upload" className="upload-preview" />
            ) : (
              <span>Click to upload a clear photo of your face</span>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && onPhotoChange(e.target.files[0])}
          />
          {error && <p className="error-text">{error}</p>}
          <button className="btn-primary" onClick={onCreateVideo} disabled={!photoPreview || videoBusy}>
            {videoBusy ? "Starting…" : "Create the talking video"}
          </button>
        </>
      )}
    </div>
  );
}

export function VideoStep({
  status,
  output,
  error,
  onRetry,
  onRestart,
}: {
  status: string;
  output: string | null;
  error: string;
  onRetry: () => void;
  onRestart: () => void;
}) {
  return (
    <div className="panel video-panel">
      {!output && !error && (
        <>
          <div className="rec-light" />
          <h2>Bringing the photo to life</h2>
          <p className="panel-sub">
            {status === "starting" && "Warming up the talking-video model. If it has been idle this can take a few minutes the first time."}
            {status === "processing" && "Matching the face to the voice — this usually takes one to three minutes."}
            {(!status || status === "succeeded") && "Sending your photo and voice over…"}
          </p>
        </>
      )}
      {error && (
        <>
          <h2>The video did not finish</h2>
          <p className="error-text">{error}</p>
          <p className="panel-sub">Your approved script and voice are kept. You can try a different photo, or start over with a new topic.</p>
          <div className="btn-row">
            <button className="btn-ghost" onClick={onRestart}>
              Start over
            </button>
            <button className="btn-primary" onClick={onRetry}>
              Try the video again
            </button>
          </div>
        </>
      )}
      {output && (
        <>
          <h2>Your video is ready</h2>
          <video className="result-video" controls src={output} />
          <div className="btn-row">
            <button className="btn-primary" onClick={() => downloadVideo(output)}>
              Download video
            </button>
            <button className="btn-ghost" onClick={onRestart}>
              Make another
            </button>
          </div>
        </>
      )}
    </div>
  );
}
