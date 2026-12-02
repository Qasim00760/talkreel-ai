import { useEffect, useState } from "react";
import { ScriptStep, StepDots, TopicStep, VideoStep, VoiceStep } from "./components/Steps";
import type { VoiceId } from "./lib/api";
import { ApiError, generateScript, generateVoice } from "./lib/api";
import { makeTalkingVideo } from "./lib/talkingVideo";
import { preparePhoto } from "./lib/photo";

type Stage = "topic" | "script" | "voice" | "video";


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
  const [videoProgress, setVideoProgress] = useState("");
  const [videoOutput, setVideoOutput] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");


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
    setError("");
    setVideoOutput(null);
    setVideoProgress("Sending your photo and voice over…");
    setStage("video");
    try {
      // The approved voice clip and photo are passed exactly as approved; nothing is regenerated here.
      setVideoOutput(await makeTalkingVideo(photo, audio, (p) => setVideoProgress(p.message)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The video model returned an error.");
    }
  }

  /** Back to the voice screen with the approved script, voice and photo kept, so the video can be retried. */
  function retryVideo() {
    setStage("voice");
    setVideoProgress("");
    setVideoOutput(null);
    setError("");
  }

  function restart() {
    setStage("topic");
    setScript("");
    setAudio("");
    setVoiceNote("");
    setVoiceApproved(false);
    setPhoto("");
    setPhotoPreview("");
    setVideoProgress("");
    setVideoOutput(null);
    setError("");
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
          />
        )}
        {stage === "video" && <VideoStep progress={videoProgress} output={videoOutput} error={error} onRetry={retryVideo} onRestart={restart} />}
      </main>

      <footer className="app-footer">Scripts: Gemini / Groq · Voice: ElevenLabs · Face: SadTalker (Hugging Face)</footer>
    </div>
  );
}
