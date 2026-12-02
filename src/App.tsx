import { useEffect, useRef, useState } from "react";
import { ScriptStep, StepDots, TopicStep, VideoStep, VoiceStep } from "./components/Steps";
import type { VoiceId } from "./lib/api";
import { ApiError, checkVideoStatus, generateScript, generateVoice, submitVideo } from "./lib/api";
import { preparePhoto } from "./lib/photo";

type Stage = "topic" | "script" | "voice" | "video";

const POLL_MS = 5000;
const MAX_POLLS = 150; // ~12 minutes: a run takes 1-3 min, plus a cold start when the model has been idle
const MAX_POLL_ERRORS = 3; // tolerate brief network blips before giving up

export default function App() {
  const [stage, setStage] = useState<Stage>("topic");
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [fallbackNote, setFallbackNote] = useState("");
  const [voice, setVoice] = useState<VoiceId>("female");
  const [audio, setAudio] = useState("");
  const [voiceNote, setVoiceNote] = useState("");
  const [voiceApproved, setVoiceApproved] = useState(false);
  const [photo, setPhoto] = useState("");
  const [photoPreview, setPhotoPreview] = useState("");
  const [jobId, setJobId] = useState("");
  const [videoStatus, setVideoStatus] = useState("");
  const [videoOutput, setVideoOutput] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [error, setError] = useState("");

  const pollRef = useRef(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("talkreel-draft");
      if (saved) setTopic(JSON.parse(saved).topic ?? "");
    } catch {
      /* ignore */
    }
  }, []);

  async function handleTopic(t: string) {
    setTopic(t);
    try {
      localStorage.setItem("talkreel-draft", JSON.stringify({ topic: t }));
    } catch {
      /* ignore */
    }
    setBusy(true);
    setError("");
    try {
      const res = await generateScript(t);
      setScript(res.script);
      setFallbackNote(res.fallback ? `The backup model (${res.model}) answered — the primary one was out of quota or busy.` : "");
      setStage("script");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not write the script. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryScript() {
    setBusy(true);
    setError("");
    try {
      const res = await generateScript(topic, script);
      setScript(res.script);
      setFallbackNote(res.fallback ? `The backup model (${res.model}) answered — the primary one was out of quota or busy.` : "");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not write the script. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function runVoice() {
    setBusy(true);
    setError("");
    try {
      const res = await generateVoice(script, voice);
      setAudio(res.audio);
      setVoiceNote(res.fallback ? `Spoken by the backup voice (${res.provider}) because ElevenLabs said: ${res.fallback}` : `Spoken by ${res.provider}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not generate the voice. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleApproveScript() {
    setError("");
    setStage("voice");
  }

  async function handlePhotoChange(file: File) {
    setError("");
    try {
      const dataUrl = await preparePhoto(file);
      setPhoto(dataUrl);
      setPhotoPreview(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that photo.");
    }
  }

  async function handleCreateVideo() {
    setVideoBusy(true);
    setError("");
    try {
      const { jobId: id, status } = await submitVideo(photo, audio);
      setJobId(id);
      setVideoStatus(status);
      setStage("video");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start the video. Try again.");
    } finally {
      setVideoBusy(false);
    }
  }

  useEffect(() => {
    if (stage !== "video" || !jobId || videoOutput) return;
    let cancelled = false;
    let errors = 0;
    const tick = async () => {
      if (cancelled) return;
      pollRef.current += 1;
      try {
        const res = await checkVideoStatus(jobId);
        if (cancelled) return;
        errors = 0;
        setVideoStatus(res.status);
        if (res.output) {
          setVideoOutput(res.output);
          return;
        }
        if (pollRef.current >= MAX_POLLS) {
          setError("This is taking longer than expected. The model may still finish — try checking back, or start over.");
          return;
        }
        setTimeout(tick, POLL_MS);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof ApiError ? err.message : "Lost contact with the video model.";
        // A model failure is final; a dropped connection is worth a few more tries.
        if (/failed|canceled/i.test(msg) || ++errors >= MAX_POLL_ERRORS) setError(msg);
        else setTimeout(tick, POLL_MS);
      }
    };
    tick();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, jobId]);

  /** Back to the voice screen with the approved script, voice and photo kept, so the video can be retried. */
  function retryVideo() {
    setStage("voice");
    setJobId("");
    setVideoStatus("");
    setVideoOutput(null);
    setError("");
    pollRef.current = 0;
  }

  function restart() {
    setStage("topic");
    setScript("");
    setAudio("");
    setVoiceNote("");
    setVoiceApproved(false);
    setPhoto("");
    setPhotoPreview("");
    setJobId("");
    setVideoStatus("");
    setVideoOutput(null);
    setError("");
    pollRef.current = 0;
  }

  const stepIndex = { topic: 0, script: 1, voice: 2, video: 3 }[stage];

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" />
          TalkReel AI
        </div>
        <p className="tagline">Topic in. Talking video out. You approve every step.</p>
      </header>

      <StepDots step={stepIndex} />

      <main className="stage">
        {stage === "topic" && <TopicStep onSubmit={handleTopic} busy={busy} error={error} />}
        {stage === "script" && (
          <ScriptStep script={script} busy={busy} error={error} fallbackNote={fallbackNote} onApprove={handleApproveScript} onRetry={handleRetryScript} />
        )}
        {stage === "voice" && (
          <VoiceStep
            busy={busy}
            error={error}
            audio={audio}
            voiceNote={voiceNote}
            voice={voice}
            onVoiceChange={setVoice}
            onGenerate={runVoice}
            voiceApproved={voiceApproved}
            onApproveVoice={() => setVoiceApproved(true)}
            onRetryVoice={() => {
              setAudio("");
              runVoice();
            }}
            photoPreview={photoPreview}
            onPhotoChange={handlePhotoChange}
            onCreateVideo={handleCreateVideo}
            videoBusy={videoBusy}
          />
        )}
        {stage === "video" && <VideoStep status={videoStatus} output={videoOutput} error={error} onRetry={retryVideo} onRestart={restart} />}
      </main>

      <footer className="app-footer">Scripts: Gemini / Groq · Voice: ElevenLabs · Face: SadTalker (Replicate)</footer>
    </div>
  );
}
