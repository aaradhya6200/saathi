import "server-only";
import { z } from "zod";
import { matchHelpers } from "./matching";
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

// Words that always mean a service (Latin and Devanagari script).
const KEYWORD_SERVICES: [ServiceId, RegExp, string][] = [
  ["MEDICINES_DOCTOR", /hospital|clinic|apollo|yashoda|kims|doctor|dr\.|check-?up|report|scan|x-?ray|blood test|medicine|dawai|dawa|pharmacy|अस्पताल|डॉक्टर|दवा|रिपोर्ट/i, "Hospital, doctor or medicines mentioned"],
  ["PAPERWORK", /\bbank\b|pension|\batm\b|cash nikal|bill pay|bijli (ka )?bill|electricity bill|post office|passport|aadhaar|aadhar|बैंक|पेंशन/i, "Bank, bills or paperwork mentioned"],
  ["RATION_GROCERY", /ration|sabzi|sabji|\bmandi\b|grocery|groceries|kirana|vegetable|राशन|सब्ज़ी|सब्जी|मंडी/i, "Groceries mentioned"],
  ["OUTING", /temple|mandir|gurudwara|church|masjid|मंदिर/i, "Temple or outing mentioned"],
  ["CAR_CLEANING", /car (wash|clean)|car dhul|गाड़ी धो/i, "Car cleaning mentioned"],
];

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
- "ration", "kirana", "sabzi", "grocery" → RATION_GROCERY. If the customer wants the helper to come WITH them ("saath chalo", "mere saath", "go together", "carry the bags") → SHOP_TOGETHER (and RATION_GROCERY if it is ration).
- Someone to sit with, talk to or look after an elder → COMPANY; a walk → WALK_TOGETHER; temple, relatives, park, a day out → OUTING.
- Waiting at home for a plumber, electrician, delivery → HOME_PRESENCE.
- Pick EVERY service the request needs, not just one. Multi-stop requests are common.
- Hospital or clinic (Apollo, Yashoda, KIMS, Care, any "hospital"), doctor, check-up, tests, reports, scans, medicines, pharmacy → MEDICINES_DOCTOR (at least 3 hours: travel + waiting in queues). Add COMPANY only if they also want someone to stay with the person.
- Bank, pension, ATM, cash withdrawal, bills, post office, government office, passport, Aadhaar → PAPERWORK.
- Vegetables, sabzi, mandi, market → RATION_GROCERY (plus SHOP_TOGETHER if the helper goes with the person).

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

  // Safety net: obvious keywords always add their service, whatever the model chose.
  for (const [id, re, reason] of KEYWORD_SERVICES) {
    if (re.test(text) && !services.some((x) => x.id === id)) services.push({ id, reason, label: SERVICES[id].label });
  }
  // Long multi-stop jobs need enough time: at least the longest single service.
  const minHours = Math.max(2, ...services.map((x) => SERVICES[x.id].hours));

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
    hours: Math.min(10, Math.max(minHours, Math.round(out.hours * 2) / 2)),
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

export type HelperPick = { id: string; name: string; area: string; languages: string; verified: boolean; workTypes: string[]; reasons: string[] };

/** Best helpers for the suggestion. Before booking, only first names are shown. */
export async function recommendHelpers(s: Pick<Suggestion, "services" | "date" | "startTime" | "hours" | "area" | "language">): Promise<HelperPick[]> {
  const matches = await matchHelpers({ ...s, services: s.services.map((x) => x.id) });
  return matches.map((m) => ({
    id: m.id, name: m.name.split(" ")[0], area: m.area, languages: m.languages,
    verified: m.verified, workTypes: m.workTypes, reasons: m.reasons,
  }));
}
