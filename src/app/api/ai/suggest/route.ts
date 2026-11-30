import { NextResponse } from "next/server";
import { AiError, aiConfigured, recommendHelpers, transcribe, understand } from "@/lib/ai";
import { clientIp, rateLimited } from "@/lib/rateLimit";

export const maxDuration = 30;

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // ~1 minute of speech is far less than this
const MAX_TEXT = 1000;

// POST /api/ai/suggest
//   JSON { text }                      → typed request
//   multipart/form-data with "audio"   → voice note in any language
// Returns recommended services, timing, booking details and helpers.
export async function POST(req: Request) {
  if (!aiConfigured()) {
    return NextResponse.json({ error: "The AI assistant isn’t set up yet. Please use the booking form." }, { status: 503 });
  }
  if (rateLimited("ai:" + clientIp(req), 15)) {
    return NextResponse.json({ error: "Too many requests. Please try again in a few minutes." }, { status: 429 });
  }

  let text = "";
  try {
    if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
      const form = await req.formData();
      const audio = form.get("audio");
      if (!(audio instanceof Blob) || audio.size === 0) {
        return NextResponse.json({ error: "We didn’t get any audio. Please try again." }, { status: 400 });
      }
      if (audio.size > MAX_AUDIO_BYTES) {
        return NextResponse.json({ error: "That recording is too long. Please keep it under a minute." }, { status: 413 });
      }
      const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : audio.type.includes("wav") ? "wav" : "webm";
      text = await transcribe(audio, `voice.${ext}`);
    } else {
      const body = await req.json().catch(() => ({}));
      text = String(body?.text ?? "").trim();
    }
  } catch (err) {
    console.error("AI transcription error", err);
    const busy = err instanceof AiError && err.status === 429;
    return NextResponse.json(
      { error: busy ? "Lots of people are asking right now. Please try again in a few seconds." : "We couldn’t hear that clearly. Please try again or type it." },
      { status: busy ? 503 : 502 },
    );
  }

  if (!text) return NextResponse.json({ error: "Tell us what you need, by typing or with the mic." }, { status: 400 });
  text = text.slice(0, MAX_TEXT);

  try {
    const suggestion = await understand(text);
    // Helper suggestions are a bonus: if the database is unreachable, still return the rest.
    const helpers = await recommendHelpers(suggestion).catch((err) => {
      console.error("Helper recommendation error", err);
      return [];
    });
    return NextResponse.json({ ...suggestion, helpers });
  } catch (err) {
    console.error("AI suggestion error", err);
    const busy = err instanceof AiError && err.status === 429;
    return NextResponse.json(
      { heard: text, error: busy ? "Lots of people are asking right now. Please try again in a few seconds." : "We couldn’t work that out. Please try saying it another way." },
      { status: busy ? 503 : 502 },
    );
  }
}
