"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { estimate, inr } from "@/lib/pricing";
import { SERVICES, SERVICE_IDS, type ServiceId } from "@/lib/services";

type Helper = { id: string; name: string; area: string; languages: string; verified: boolean; workTypes: string[]; reasons: string[] };
type Suggestion = {
  heard: string;
  language: string;
  reply: string;
  services: { id: ServiceId; label: string; reason: string }[];
  date: string;
  startTime: string;
  hours: number;
  timingNote: string;
  area: string | null;
  forWhom: string | null;
  tasks: string;
  helpers: Helper[];
};

const EXAMPLES = [
  "Aaj raat ko saaf safai karwana hai",
  "Kal subah car dhulwani hai aur bathroom bhi saaf karna hai",
  "Saturday ko Papa ko doctor ke paas le jaana hai, Kukatpally",
];
const MAX_SECONDS = 45;

function pickMime() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

function prettyDay(d: string) {
  return new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
function prettyTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

export function AiAssistant() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Suggestion | null>(null);
  const [chosen, setChosen] = useState<ServiceId[]>([]);
  const [helper, setHelper] = useState<string>("");
  const [timing, setTiming] = useState({ date: "", startTime: "", hours: 2 });

  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);

  async function send(body: FormData | { text: string }) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/ai/suggest", {
        method: "POST",
        ...(body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.heard) setText(json.heard);
        setError(json.error ?? "Something went wrong. Please try again.");
        return;
      }
      const s = json as Suggestion;
      setResult(s);
      setText(s.heard);
      setChosen(s.services.map((x) => x.id));
      setHelper("");
      setTiming({ date: s.date, startTime: s.startTime, hours: s.hours });
    } catch {
      setError("Couldn’t reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function startRecording() {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice isn’t supported in this browser. Please type instead, or open the site in Chrome or Safari.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickMime();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timer.current) clearInterval(timer.current);
        setRecording(false);
        const type = rec.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks.current, { type });
        if (blob.size < 1000) { setError("That was too short. Hold on a moment and speak again."); return; }
        const form = new FormData();
        form.append("audio", blob, "voice");
        send(form);
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
      setSeconds(0);
      let elapsed = 0;
      timer.current = setInterval(() => {
        elapsed += 1;
        setSeconds(elapsed);
        if (elapsed >= MAX_SECONDS && rec.state === "recording") rec.stop();
      }, 1000);
    } catch {
      setError("We couldn’t use the microphone. Allow microphone access for this site, or type instead.");
    }
  }

  function stopRecording() {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  function toggle(id: ServiceId) {
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  }

  function book() {
    if (!result) return;
    const q = new URLSearchParams({
      services: chosen.join(","),
      date: timing.date,
      startTime: timing.startTime,
      hours: String(timing.hours),
      tasks: result.tasks,
      ...(helper ? { helper } : {}),
      ...(result.area ? { area: result.area } : {}),
      ...(result.forWhom ? { forWhom: result.forWhom } : {}),
    });
    router.push(`/book?${q}#booking`);
  }

  return (
    <div className="ai formcard">
      <div className="ai-input">
        <button
          type="button"
          className={`mic${recording ? " on" : ""}`}
          onClick={recording ? stopRecording : startRecording}
          disabled={busy}
          aria-label={recording ? "Stop recording" : "Speak your request"}
        >
          {recording ? (
            <svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
          ) : (
            <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          )}
        </button>
        <form
          className="ai-text"
          onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ text }); }}
        >
          <label htmlFor="ai-text" className="sr-only">What do you need?</label>
          <input
            id="ai-text"
            value={recording ? "" : text}
            onChange={(e) => setText(e.target.value)}
            placeholder={recording ? `Listening… ${MAX_SECONDS - seconds}s` : "Speak or type in any language…"}
            disabled={recording || busy}
            maxLength={1000}
          />
          <button className="btn primary small" type="submit" disabled={busy || recording || !text.trim()}>
            {busy ? "Thinking…" : "Suggest"}
          </button>
        </form>
      </div>

      {recording && <p className="ai-status" role="status"><span className="dot" /> Listening. Tap the button again when you’re done.</p>}
      {busy && <p className="ai-status" role="status">Working out the best service and time…</p>}
      {error && <p className="notice" role="alert">{error}</p>}

      {!result && !busy && !recording && (
        <div className="ai-examples">
          <span className="muted">Try:</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="chip" onClick={() => { setText(ex); send({ text: ex }); }}>“{ex}”</button>
          ))}
        </div>
      )}

      {result && !busy && (
        <div className="ai-result">
          {result.reply && <p className="ai-reply">{result.reply}</p>}

          <div>
            <h4>Recommended services</h4>
            <div className="ai-chips">
              {SERVICE_IDS.map((id) => {
                const rec = result.services.find((s) => s.id === id);
                return (
                  <button
                    key={id}
                    type="button"
                    className={`chip${chosen.includes(id) ? " on" : ""}${rec ? " rec" : ""}`}
                    aria-pressed={chosen.includes(id)}
                    title={rec?.reason}
                    onClick={() => toggle(id)}
                  >
                    {chosen.includes(id) ? "✓ " : "+ "}{SERVICES[id].label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h4>Suggested time</h4>
            <div className="ai-timing">
              <label>Date<input type="date" value={timing.date} onChange={(e) => setTiming({ ...timing, date: e.target.value })} /></label>
              <label>Start<input type="time" value={timing.startTime} onChange={(e) => setTiming({ ...timing, startTime: e.target.value })} /></label>
              <label>Hours
                <select value={timing.hours} onChange={(e) => setTiming({ ...timing, hours: +e.target.value })}>
                  {[2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10].map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            </div>
            <p className="muted small">
              {timing.date && prettyDay(timing.date)}, {timing.startTime && prettyTime(timing.startTime)} for {timing.hours} hours
              {" · "}about <b>{inr(estimate("PAYG", timing.hours))}</b>
              {result.timingNote && <><br />{result.timingNote}</>}
            </p>
          </div>

          {result.helpers.length > 0 && (
            <div>
              <h4>Recommended Saathis</h4>
              <div className="ai-helpers">
                {result.helpers.map((h, i) => (
                  <label key={h.id} className={`ai-helper${helper === h.id ? " on" : ""}`}>
                    <input type="radio" name="ai-helper" checked={helper === h.id} onChange={() => setHelper(h.id)} />
                    <span className="avatar" aria-hidden="true">{h.name[0]}</span>
                    <span>
                      <b>{h.name}</b>{i === 0 && <span className="pill">Best match</span>}
                      {h.workTypes.length > 0 && <span className="saathi-tags">{h.workTypes.map((w) => <span key={w} className="tag">{w}</span>)}</span>}
                      <span className="muted small">{h.reasons.join(" · ") || h.area}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="muted small">We confirm the final helper with you on WhatsApp.</p>
            </div>
          )}

          <div className="cta-row">
            <button className="btn primary" type="button" onClick={book} disabled={!chosen.length}>Continue to booking</button>
            <button className="btn ghost" type="button" onClick={() => { setResult(null); setText(""); setError(""); }}>Start over</button>
          </div>
          <p className="muted small">You said: “{result.heard}”</p>
        </div>
      )}
    </div>
  );
}
