import "server-only";
import { z } from "zod";
import { db } from "./db";
import { SERVICES, SERVICE_IDS, type ServiceId } from "./services";

// Open-source models through any OpenAI-compatible endpoint.
// Default: Groq (free tier) running Whisper for speech and gpt-oss (open-weight) for understanding.
// To switch, change AI_BASE_URL / AI_MODEL, e.g. OpenRouter, Together, or a local Ollama.
const BASE_URL = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
const API_KEY = process.env.AI_API_KEY || "";
const CHAT_MODEL = process.env.AI_MODEL || "openai/gpt-oss-120b";
const FALLBACK_MODEL = process.env.AI_FALLBACK_MODEL || "openai/gpt-oss-20b";
const STT_MODEL = process.env.AI_STT_MODEL || "whisper-large-v3";

export class AiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const aiConfigured = () => Boolean(API_KEY);

const headers = () => ({ Authorization: `Bearer ${API_KEY}` });

/** Speech in any language → text, with Whisper. */
export async function transcribe(audio: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("model", STT_MODEL);
  form.append("response_format", "json");
  // Hint so Hinglish / Indian-language speech is spelled sensibly.
  form.append("prompt", "Hindi, Hinglish, Telugu, Tamil, Kannada, Marathi, Bengali or English. Ghar ki safai, bathroom, car wash, doctor, dawai.");

  const res = await fetch(`${BASE_URL}/audio/transcriptions`, { method: "POST", headers: headers(), body: form });
  if (!res.ok) throw new AiError(res.status, `Transcription failed (${res.status}): ${await res.text()}`);
  const json = (await res.json()) as { text?: string };
  return (json.text ?? "").trim();
}

/** Current date and time in India, whatever the server's time zone. */
function nowInIndia() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", weekday: "long", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, weekday: parts.weekday };
}

const aiSchema = z.object({
  language: z.string().default("English"),
  reply: z.string().default(""),
  summary: z.string().default(""),
  services: z.array(z.object({ id: z.string(), reason: z.string().default("") })).default([]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  hours: z.coerce.number(),
  timingNote: z.string().default(""),
  area: z.string().nullable().default(null),
  forWhom: z.string().nullable().default(null),
  tasks: z.string().default(""),
});

export type Suggestion = {
  heard: string;
  language: string;
  reply: string;
  summary: string;
  services: { id: ServiceId; label: string; reason: string }[];
  date: string;
  startTime: string;
  hours: number;
  timingNote: string;
  area: string | null;
  forWhom: string | null;
  tasks: string;
  helpers: HelperPick[];
};

/** Text in any language → services, timing and booking details. */
export async function understand(text: string): Promise<Omit<Suggestion, "helpers">> {
  const now = nowInIndia();
  // A ready-made calendar so the model never has to count weekdays itself.
  const calendar = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(now.date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    const day = d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
    return `- ${d.toISOString().slice(0, 10)} ${day}${i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""}`;
  }).join("\n");
  const catalog = SERVICE_IDS.map((id) => `- ${id}: ${SERVICES[id].label} (usually ${SERVICES[id].hours} h)`).join("\n");

  const system = `You are Saathi's booking assistant in Hyderabad, India. Saathi sends a verified helper by the hour (2-hour minimum, up to 10 hours).
The customer speaks or types in any language (Hindi, Hinglish, Telugu, Tamil, English, ...). Work out what they need.

Right now in India it is ${now.weekday}, ${now.date}, ${now.time}.

Calendar (always take dates from here; "this Sunday" / "Sunday ko" = the first Sunday in this list, "next Sunday" = the second):
${calendar}

Services (use only these ids):
${catalog}

Timing rules:
- "aaj" = today, "kal" usually = tomorrow, "parson" = day after tomorrow.
- "subah" (morning) → 09:00, "dopahar" (afternoon) → 13:00, "shaam" (evening) → 17:00, "raat" (night) → 19:00, unless a clock time is given.
- If no day is given, use today if there is still time, else tomorrow. If no time is given, use 10:00.
- Never suggest a time in the past. If today's time has passed or is less than 1 hour away, pick the next practical slot and say why in timingNote.
- hours: sum the usual hours of the chosen services, at least 2, at most 10, adjusted if the customer says how long.
- For vague cleaning requests ("saaf safai"), suggest HOUSE_CLEANING and add BATHROOM_CLEANING / KITCHEN_CLEANING only if mentioned or clearly implied.

Reply with JSON only, in this shape:
{"language": "<customer's language>",
 "reply": "<one or two friendly sentences in the customer's language, written in the SAME script they used (Hinglish in Latin letters stays in Latin letters; Telugu script stays Telugu). Say what you understood and SUGGEST the time, e.g. 'Aaj raat 7 baje ghar ki safai ke liye ek Saathi bhej sakte hain. Neeche details check karke booking bhejiye.' Never say the booking is confirmed or done: the customer still has to send it and we confirm on WhatsApp. Use 12-hour times like 7 baje / 7 PM, not 19:00.>",
 "summary": "<one short English sentence for our team>",
 "services": [{"id": "<SERVICE_ID>", "reason": "<short English reason>"}],
 "date": "YYYY-MM-DD", "startTime": "HH:MM", "hours": <number>,
 "timingNote": "<short English note on why this time>",
 "area": "<Hyderabad area if mentioned, else null>",
 "forWhom": "<who the help is for if mentioned, else null>",
 "tasks": "<clear English task list for the helper>"}`;

  // Try the main model; if it's rate-limited or returns bad JSON, try the fallback model.
  let raw: unknown;
  let lastError: unknown;
  for (const model of [...new Set([CHAT_MODEL, FALLBACK_MODEL])]) {
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: text },
          ],
        }),
      });
      if (!res.ok) throw new AiError(res.status, `AI request failed (${model}, ${res.status}): ${await res.text()}`);
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      raw = JSON.parse(json.choices?.[0]?.message?.content ?? "");
      break;
    } catch (err) {
      lastError = err;
      if (err instanceof AiError && err.status !== 429 && err.status < 500) throw err; // bad key etc.: no point retrying
    }
  }
  if (raw === undefined) throw lastError;
  const out = aiSchema.parse(raw);

  // Keep only real services, without duplicates.
  const services = out.services
    .filter((s, i, all): s is { id: ServiceId; reason: string } =>
      SERVICE_IDS.includes(s.id as ServiceId) && all.findIndex((x) => x.id === s.id) === i)
    .map((s) => ({ ...s, label: SERVICES[s.id].label }));

  // Guard against a date/time in the past.
  let { date, startTime, timingNote } = out;
  // Earliest slot: an hour from now, rounded up to the next half hour (India time).
  const soon = nowInIndiaAt(new Date(Math.ceil((Date.now() + 36e5) / 18e5) * 18e5));
  if (`${date} ${startTime}` < `${soon.date} ${soon.time}`) {
    date = soon.date;
    startTime = soon.time;
    timingNote = "Moved to the next available slot, at least an hour from now.";
  }

  return {
    heard: text,
    language: out.language,
    reply: out.reply,
    summary: out.summary,
    services,
    date,
    startTime,
    hours: Math.min(10, Math.max(2, Math.round(out.hours * 2) / 2)),
    timingNote,
    area: out.area?.trim() || null,
    forWhom: out.forWhom?.trim() || null,
    tasks: out.tasks,
  };
}

function nowInIndiaAt(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export type HelperPick = { name: string; area: string; languages: string; verified: boolean; reasons: string[] };

/**
 * Rank active helpers for the request: same area, speaks the customer's language,
 * has done this kind of work, available at that time of day, not already busy.
 * Only the first name is returned, never the phone number.
 */
export async function recommendHelpers(s: Pick<Suggestion, "services" | "date" | "startTime" | "area" | "language">): Promise<HelperPick[]> {
  const helpers = await db.helper.findMany({
    where: { status: "ACTIVE" },
    include: {
      bookings: {
        where: { date: new Date(s.date + "T00:00:00Z"), status: { in: ["REQUESTED", "CONFIRMED", "IN_PROGRESS"] } },
        select: { id: true },
      },
    },
  });

  const hour = Number(s.startTime.slice(0, 2));
  const weekend = [0, 6].includes(new Date(s.date + "T00:00:00Z").getUTCDay());
  const keywords = new Set(s.services.flatMap((x) => SERVICES[x.id].keywords));
  const area = s.area?.toLowerCase() ?? "";
  const lang = s.language.toLowerCase();

  return helpers
    .map((h) => {
      let score = 0;
      const reasons: string[] = [];
      if (h.verified) { score += 3; reasons.push("Police verified"); }
      if (area && (h.area.toLowerCase().includes(area) || area.includes(h.area.toLowerCase()))) { score += 4; reasons.push(`Lives in ${h.area}`); }
      if (lang && !lang.startsWith("english") && h.languages.toLowerCase().includes(lang.split(/[\s/(]/)[0])) { score += 2; reasons.push(`Speaks ${s.language}`); }
      const about = h.about.toLowerCase();
      if ([...keywords].some((k) => about.includes(k))) { score += 3; reasons.push("Has done this kind of work"); }
      const fits =
        h.availability === "Full day" ||
        (h.availability === "Mornings" && hour < 12) ||
        (h.availability === "Afternoons" && hour >= 12) ||
        (h.availability === "Weekends only" && weekend);
      if (fits) { score += 2; reasons.push(`Available ${h.availability.toLowerCase()}`); } else score -= 3;
      if (h.bookings.length === 0) { score += 1; reasons.push("Free that day"); } else score -= h.bookings.length;
      if (s.services.some((x) => x.id === "ERRANDS" || x.id === "MEDICINES_DOCTOR") && h.hasBike) { score += 1; reasons.push("Has a bike"); }
      return { score, pick: { name: h.name.split(" ")[0], area: h.area, languages: h.languages, verified: h.verified, reasons } };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.pick);
}
