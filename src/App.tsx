import { useState } from "react";
import { PreviewPanel, Sidebar, type Stage } from "./components/Layout";
import { PhotoStep, ScriptStep, TopicStep, VideoStep, VoiceStep } from "./components/Steps";
import type { VoiceId } from "./lib/api";
import { ApiError, generateScript, generateVoice } from "./lib/api";
import { preparePhoto } from "./lib/photo";
import { makeTalkingVideo } from "./lib/talkingVideo";

const DRAFT_KEY = "talkreel-topic";

function savedTopic() {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export default function App() {
  const [stage, setStage] = useState<Stage>("topic");
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [scriptNote, setScriptNote] = useState("");
  const [scriptApproved, setScriptApproved] = useState(false);
  const [voice, setVoice] = useState<VoiceId>("female");
  const [audio, setAudio] = useState("");
  const [voiceNote, setVoiceNote] = useState("");
  const [voiceFallback, setVoiceFallback] = useState(false);
  const [voiceApproved, setVoiceApproved] = useState(false);
  const [photo, setPhoto] = useState("");
  const [progress, setProgress] = useState("");
  const [video, setVideo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const go = (next: Stage) => {
    setError("");
    setStage(next);
  };

  async function writeScript(t: string, previous?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await generateScript(t, previous);
      setScript(res.script);
      setScriptNote(res.fallback ? `Written by the backup model (${res.model}) because the main model was busy or out of quota.` : "");
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not write the script. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleTopic(t: string) {
    try {
      localStorage.setItem(DRAFT_KEY, t);
    } catch {
      /* storage can be unavailable; the topic is only a convenience */
    }
    setTopic(t);
    if (await writeScript(t)) go("script");
  }

  async function handleVoice() {
    setBusy(true);
    setError("");
    try {
      const res = await generateVoice(script, voice);
      setAudio(res.audio);
      setVoiceFallback(Boolean(res.fallback));
      setVoiceNote(res.fallback ? `Voice by ${res.provider}. ElevenLabs was not available: ${res.fallback}` : `Voice by ${res.provider}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not generate the voice. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePhoto(file: File) {
    setError("");
    try {
      setPhoto(await preparePhoto(file));
    } catch (err) {
      setError(message(err, "Could not read that photo."));
    }
  }

  async function handleCreateVideo() {
    setVideo(null);
    setProgress("Sending the photo and voice.");
    go("video");
    try {
      // Exactly the approved voice clip and the uploaded photo; nothing is regenerated here.
      setVideo(await makeTalkingVideo(photo, audio, (p) => setProgress(p.message)));
    } catch (err) {
      setError(message(err, "The video model returned an error."));
    }
  }

  function startOver() {
    setStage("topic");
    setTopic("");
    setScript("");
    setScriptNote("");
    setScriptApproved(false);
    setAudio("");
    setVoiceNote("");
    setVoiceApproved(false);
    setPhoto("");
    setProgress("");
    setVideo(null);
    setError("");
  }

  const done: Record<Stage, boolean> = {
    topic: Boolean(topic),
    script: scriptApproved,
    voice: voiceApproved,
    photo: stage === "video",
    video: Boolean(video),
  };

  return (
    <div className="shell">
      <Sidebar stage={stage} done={done} onNew={startOver} />

      <main className="main">
        {stage === "topic" && <TopicStep initial={topic || savedTopic()} onSubmit={handleTopic} busy={busy} error={error} />}
        {stage === "script" && (
          <ScriptStep
            script={script}
            busy={busy}
            error={error}
            note={scriptNote}
            onRetry={() => writeScript(topic, script)}
            onApprove={() => {
              setScriptApproved(true);
              go("voice");
            }}
          />
        )}
        {stage === "voice" && (
          <VoiceStep
            busy={busy}
            error={error}
            audio={audio}
            note={voiceNote}
            noteIsWarning={voiceFallback}
            voice={voice}
            onVoiceChange={setVoice}
            onGenerate={handleVoice}
            onApprove={() => {
              setVoiceApproved(true);
              go("photo");
            }}
          />
        )}
        {stage === "photo" && <PhotoStep photo={photo} error={error} onPhotoChange={handlePhoto} onCreate={handleCreateVideo} />}
        {stage === "video" && <VideoStep progress={progress} output={video} error={error} onRetry={() => go("photo")} onRestart={startOver} />}
      </main>

      <PreviewPanel topic={topic} script={script} scriptApproved={scriptApproved} audio={audio} voiceApproved={voiceApproved} photo={photo} video={video} />
    </div>
  );
}
