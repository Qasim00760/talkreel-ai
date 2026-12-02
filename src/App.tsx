import { useEffect, useRef, useState } from "react";
import { ScriptStep, StepDots, TopicStep, VideoStep, VoiceStep } from "./components/Steps";
import type { VoiceId } from "./lib/api";
import { ApiError, checkVideoStatus, generateScript, generateVoice, submitVideo } from "./lib/api";
import { preparePhoto } from "./lib/photo";

type Stage = "topic" | "script" | "voice" | "video";

const POLL_MS = 4000;
const MAX_POLLS = 60; // ~4 minutes, well past SadTalker's usual 1-3 minute run time

export default function App() {
  const [stage, setStage] = useState<Stage>("topic");
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [fallbackNote, setFallbackNote] = useState("");
  const [voice, setVoice] = useState<VoiceId>("rachel-warm");
  const [audio, setAudio] = useState("");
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
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not generate the voice. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleApproveScript() {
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
    const tick = async () => {
      if (cancelled) return;
      pollRef.current += 1;
      try {
        const res = await checkVideoStatus(jobId);
        if (cancelled) return;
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
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Lost contact with the video model.");
      }
    };
    tick();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, jobId]);

  function restart() {
    setStage("topic");
    setScript("");
    setAudio("");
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
        {stage === "video" && <VideoStep status={videoStatus} output={videoOutput} error={error} onRestart={restart} />}
      </main>

      <footer className="app-footer">Scripts: Gemini / Groq · Voice: ElevenLabs · Face: SadTalker (Replicate)</footer>
    </div>
  );
}
