import { scriptLength } from "./Steps";

export type Stage = "topic" | "script" | "voice" | "photo" | "video";

export const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: "topic", label: "Topic", hint: "What the video is about" },
  { id: "script", label: "Script", hint: "Read and approve" },
  { id: "voice", label: "Voice", hint: "Listen and approve" },
  { id: "photo", label: "Photo", hint: "Upload your face" },
  { id: "video", label: "Video", hint: "Watch and download" },
];

export function Sidebar({ stage, done, onNew }: { stage: Stage; done: Record<Stage, boolean>; onNew: () => void }) {
  return (
    <aside className="sidebar">
      <div className="logo">
        <span className="logo-mark" aria-hidden="true" />
        TalkReel AI
      </div>

      <button className="btn-new" onClick={onNew}>
        <span aria-hidden="true">+</span> New video
      </button>

      <nav aria-label="Steps">
        <p className="nav-title">Steps</p>
        <ol className="step-list">
          {STAGES.map((s, i) => {
            const state = s.id === stage ? "current" : done[s.id] ? "done" : "todo";
            return (
              <li key={s.id} className={`step-item ${state}`} aria-current={state === "current" ? "step" : undefined}>
                <span className="step-num">{state === "done" ? "✓" : i + 1}</span>
                <span className="step-text">
                  <span className="step-label">{s.label}</span>
                  <span className="step-hint">{s.hint}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="sidebar-foot">
        <p className="nav-title">Tools used</p>
        <dl className="tools">
          <dt>Script</dt>
          <dd>Gemini, Groq</dd>
          <dt>Voice</dt>
          <dd>ElevenLabs, Fish Audio, Edge</dd>
          <dt>Video</dt>
          <dd>MoDA, SadTalker</dd>
        </dl>
      </div>
    </aside>
  );
}

function Row({ label, status, children }: { label: string; status: "Approved" | "Waiting" | "Draft"; children?: React.ReactNode }) {
  return (
    <div className="summary-row">
      <div className="summary-top">
        <span className="summary-label">{label}</span>
        <span className={`chip chip-${status.toLowerCase()}`}>{status}</span>
      </div>
      {children}
    </div>
  );
}

/** Right-hand panel: what the finished video will be made from, filled in as each step is approved. */
export function PreviewPanel({
  topic,
  script,
  scriptApproved,
  audio,
  voiceApproved,
  photo,
  video,
}: {
  topic: string;
  script: string;
  scriptApproved: boolean;
  audio: string;
  voiceApproved: boolean;
  photo: string;
  video: string | null;
}) {
  return (
    <aside className="preview" aria-label="Your video">
      <p className="panel-title">Your video</p>
      <div className="frame">
        {video ? (
          <video src={video} controls autoPlay playsInline />
        ) : photo ? (
          <img src={photo} alt="Photo for the video" />
        ) : (
          <div className="frame-empty">
            <svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
              <circle cx="24" cy="18" r="8" fill="none" stroke="currentColor" strokeWidth="2.5" />
              <path d="M10 40c1.5-8 7-12 14-12s12.5 4 14 12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
            <span>Your photo will show here</span>
          </div>
        )}
      </div>

      <Row label="Topic" status={topic ? "Approved" : "Waiting"}>
        {topic && <p className="summary-text">{topic}</p>}
      </Row>
      <Row label="Script" status={scriptApproved ? "Approved" : script ? "Draft" : "Waiting"}>
        {script && (
          <>
            <p className="summary-text clamp">{script}</p>
            <p className="summary-meta">{scriptLength(script)}</p>
          </>
        )}
      </Row>
      <Row label="Voice" status={voiceApproved ? "Approved" : audio ? "Draft" : "Waiting"}>
        {voiceApproved && <audio controls src={audio} className="audio-player small" />}
      </Row>
    </aside>
  );
}
