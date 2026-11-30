import "server-only";
import { transcribe, understand } from "../ai";
import { createBooking, type CreatedBooking, type NewBooking } from "../bookings";
import { matchHelpers } from "../matching";
import { estimate, formatDay, inr } from "../pricing";
import { SERVICES, serviceLabels } from "../services";
import { DRY_RUN, downloadMedia, markRead, phoneFromWaId, send, type ListRow } from "./api";
import { getSession, saveSession, type Session, type SessionData } from "./session";

/** One incoming WhatsApp message, reduced to what the bot needs. */
export type Incoming = {
  id: string;
  from: string; // WhatsApp id, e.g. 919876543210
  name: string; // WhatsApp profile name
  text?: string;
  buttonId?: string; // tapped reply button or list row
  audioId?: string;
  location?: { lat: number; lng: number; name?: string; address?: string };
  unsupported?: boolean;
};

const SITE_URL = (process.env.SITE_URL || "https://main.d5bqrxe2iasrh.amplifyapp.com").replace(/\/$/, "");

const GREETING = /^(hi+|hello|hey|namaste|namaskar|hii+|start|menu|help)\b[\s!.]*$/i;
const CANCEL = /^(cancel|stop|reset|band karo|rehne do|nahi chahiye)\b/i;

function prettyTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

/** Dates and times in India, whatever the server's time zone. */
function indiaNow() {
  const d = new Date(Date.now() + 5.5 * 36e5); // shift to IST, then read UTC fields
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function addDays(date: string, n: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- Messages ----------

const welcome = (name: string) =>
  `Namaste ${name.split(" ")[0]}! 🙏 I'm *Saathi*.\n\n` +
  `Tell me what you need, in any language. Type it or send a 🎤 voice note. For example:\n\n` +
  `• _Aaj raat ko saaf safai karwana hai_\n• _Kal Amma ke saath ration lene jaana hai_\n• _Saturday ko Papa ko doctor ke paas le jaana hai_\n` +
  `• _I need my house and bathroom cleaned this evening_\n• _Can someone wash my car tomorrow morning?_\n` +
  `• _Please take my mother to the hospital on Saturday at 10 am_\n• _I need help with grocery shopping this Sunday_`;

function summary(d: SessionData) {
  const labels = serviceLabels(d.services ?? []);
  return (
    `🧹 *${labels.join(", ") || "Help at home"}*\n` +
    `🗓 ${formatDay(d.date!)}, ${prettyTime(d.startTime!)} · ${d.hours} hours\n` +
    (d.area ? `📍 ${d.area}\n` : "") +
    `💰 About ${inr(estimate("PAYG", d.hours!))} + purchases at cost`
  );
}

async function sendSuggestion(to: string, d: SessionData, reply: string) {
  let helperLine = "";
  try {
    const [best] = await matchHelpers({ services: d.services!, date: d.date!, startTime: d.startTime!, hours: d.hours!, area: d.area, language: d.language });
    if (best) {
      d.helperId = best.id;
      helperLine = `\n\n👤 Suggested Saathi: *${best.name.split(" ")[0]}*${best.verified ? " ✓ Police verified" : ""}` +
        (best.workTypes.length ? `\n${best.workTypes.join(", ")}` : "");
    }
  } catch (err) {
    console.error("WhatsApp helper match failed", err);
  }
  await send(to, {
    type: "buttons",
    text: `${reply}\n\n${summary(d)}${helperLine}`,
    buttons: [
      { id: "BOOK", title: "✅ Book this" },
      { id: "TIME", title: "🕒 Change time" },
      { id: "EDIT", title: "✏️ Change details" },
    ],
  });
}

function timeSlots(): ListRow[] {
  const now = indiaNow();
  const rows: ListRow[] = [];
  for (let day = 0; day < 3 && rows.length < 10; day++) {
    const date = addDays(now.date, day);
    const dayName = day === 0 ? "Today" : day === 1 ? "Tomorrow" : formatDay(date);
    for (const t of ["09:00", "11:00", "13:00", "15:00", "17:00", "19:00"]) {
      const mins = Number(t.slice(0, 2)) * 60;
      if (day === 0 && mins < now.minutes + 60) continue;
      if (rows.length < 10) rows.push({ id: `T|${date}|${t}`, title: `${dayName} ${prettyTime(t)}` });
    }
  }
  return rows;
}

function confirmation(code: string, d: SessionData, address: string, booked: CreatedBooking) {
  const h = booked.helper;
  const saathi = h
    ? `👤 *Your Saathi: ${h.name}*${h.verified ? " ✓ Police verified" : ""}\n` +
      [h.workTypes.length ? `Work: ${h.workTypes.join(", ")}` : "", h.languages ? `Speaks ${h.languages}` : "", h.jobsDone ? `${h.jobsDone} bookings done` : ""]
        .filter(Boolean)
        .join(" · ")
    : "👤 We're finding the right Saathi for you and will send their name here soon.";
  return (
    `✅ *Booking request received!*\n\n${saathi}\n\n` +
    `🧹 ${booked.labels.join(", ")}\n` +
    `🗓 ${formatDay(d.date!)}, ${prettyTime(d.startTime!)} · ${d.hours} hours\n` +
    `📍 ${address}\n` +
    `💰 About ${inr(estimate("PAYG", d.hours!))} + purchases at cost, paid by UPI at the end\n\n` +
    `Booking code: *${code}*\nTrack it: ${SITE_URL}/track?code=${code}\n\n` +
    `We'll message you here before your Saathi leaves. Reply *cancel* to start over.`
  );
}

// ---------- Flow ----------

async function understandAndSuggest(msg: Incoming, s: Session, said: string) {
  // Keep earlier context so "kal 4 baje" after "saaf safai" still means cleaning.
  // Earlier details stay unless the customer changes them.
  const heard = s.state === "PENDING" && s.data.heard
    ? `${s.data.heard}\n(Then the customer said: ${said}. Keep everything from before unless this changes it.)`
    : said;
  const out = await understand(heard);
  if (!out.services.length) {
    await send(msg.from, {
      type: "text",
      text: `${out.reply || "Sorry, I didn't understand that."}\n\nTell me what you need, for example _ghar ki safai_, _ration shopping_, _house cleaning tomorrow_ or _doctor visit on Saturday_.`,
    });
    return;
  }
  s.state = "PENDING";
  s.data = {
    heard,
    language: out.language,
    services: out.services.map((x) => x.id),
    date: out.date,
    startTime: out.startTime,
    hours: out.hours,
    area: out.area ?? s.data.area ?? null,
    forWhom: out.forWhom ?? s.data.forWhom ?? null,
    tasks: out.tasks,
  };
  await sendSuggestion(msg.from, s.data, out.reply);
}

async function finishBooking(msg: Incoming, s: Session, addressText: string) {
  const d = s.data;
  const address = [addressText, d.pinLabel].filter(Boolean).join(", ");
  const input: NewBooking = {
    customerName: msg.name || "WhatsApp customer",
    customerPhone: phoneFromWaId(msg.from),
    forWhom: d.forWhom || "Self",
    area: d.area || d.pinLabel?.split(",").slice(-3, -2)[0]?.trim() || "Hyderabad",
    address,
    lat: d.lat ?? null,
    lng: d.lng ?? null,
    plan: "PAYG",
    date: d.date!,
    startTime: d.startTime!,
    hours: d.hours!,
    services: d.services!,
    tasks: d.tasks ?? "",
    preferredHelperId: d.helperId,
    source: "whatsapp",
  };
  const booked = DRY_RUN ? await dryRunBooking(input) : await createBooking(input);
  await send(msg.from, { type: "text", text: confirmation(booked.code, d, address, booked) });
  s.state = "IDLE";
  s.data = {};
}

/** Handle one message from a customer. */
export async function handleMessage(msg: Incoming): Promise<void> {
  const s = await getSession(msg.from);
  if (s.lastMessageId === msg.id) return; // WhatsApp delivered the same message twice
  s.lastMessageId = msg.id;
  await saveSession(msg.from, s); // record it straight away so retries are ignored
  await markRead(msg.id);

  try {
    // Voice note → text
    let said = msg.text?.trim() ?? "";
    if (msg.audioId) {
      const audio = await downloadMedia(msg.audioId);
      const ext = /mp4|m4a|aac/.test(audio.type) ? "m4a" : /mpeg|mp3/.test(audio.type) ? "mp3" : "ogg"; // WhatsApp voice notes are ogg
      said = await transcribe(audio, `voice.${ext}`);
      if (!said) {
        await send(msg.from, { type: "text", text: "Sorry, I couldn't hear that clearly. Please try the voice note again, or type it." });
        return;
      }
    }

    if (said && CANCEL.test(said)) {
      s.state = "IDLE";
      s.data = {};
      await send(msg.from, { type: "text", text: "Okay, cancelled. Tell me whenever you need a Saathi. 🙏" });
      return;
    }

    // Buttons and list choices
    if (msg.buttonId) {
      const [kind, a, b] = msg.buttonId.split("|");
      if (s.state === "IDLE" || !s.data.services?.length) {
        await send(msg.from, { type: "text", text: "That request has expired. Tell me again what you need and I'll set it up." });
        return;
      }
      if (kind === "BOOK") {
        s.state = "AWAITING_ADDRESS";
        await send(msg.from, {
          type: "location_request",
          text: "Great! 📍 Where should your Saathi come?\n\nTap *Send location* below, or type the full address (flat/house number, building, street, landmark).",
        });
        return;
      }
      if (kind === "TIME") {
        await send(msg.from, { type: "list", text: "Pick a time that suits you, or type one (for example _kal shaam 4 baje_).", button: "Pick a time", rows: timeSlots() });
        return;
      }
      if (kind === "EDIT") {
        await send(msg.from, { type: "text", text: "Tell me what to change. For example: _kitchen bhi saaf karna hai_, _5 ghante_, or _Kondapur mein_." });
        return;
      }
      if (kind === "T" && a && b) {
        s.state = "PENDING";
        s.data.date = a;
        s.data.startTime = b;
        s.data.heard = `${s.data.heard ?? ""}\n(The customer picked ${formatDay(a)} (${a}) at ${prettyTime(b)} (${b}).)`;
        await sendSuggestion(msg.from, s.data, "Done, time updated. 👍");
        return;
      }
    }

    // Address step
    if (s.state === "AWAITING_ADDRESS" || s.state === "AWAITING_FLAT") {
      if (msg.location) {
        s.data.lat = msg.location.lat;
        s.data.lng = msg.location.lng;
        s.data.pinLabel = [msg.location.name, msg.location.address].filter(Boolean).join(", ") || undefined;
        s.state = "AWAITING_FLAT";
        await send(msg.from, { type: "text", text: "📍 Got your location! Now type your *flat or house number and building name*, so your Saathi reaches the right door." });
        return;
      }
      if (said.length >= (s.state === "AWAITING_FLAT" ? 2 : 10)) {
        await finishBooking(msg, s, said);
        return;
      }
      await send(msg.from, {
        type: "text",
        text: s.state === "AWAITING_FLAT"
          ? "Please type your flat or house number and building name."
          : "Please share the full address: flat/house number, building, street and a landmark. Or send your 📍 location.",
      });
      return;
    }

    if (msg.unsupported || (!said && !msg.location)) {
      await send(msg.from, { type: "text", text: "I can read text and 🎤 voice notes. Tell me what you need, in any language." });
      return;
    }
    if (msg.location) {
      await send(msg.from, { type: "text", text: "Thanks for the location! First tell me what you need help with, and I'll set up the booking." });
      return;
    }
    if (GREETING.test(said)) {
      if (s.state === "PENDING" && s.data.services?.length) {
        // Mid-booking "hi": show where we are instead of re-reading the request.
        await sendSuggestion(msg.from, s.data, "Here's what I have so far. Tap *Book this* or tell me what to change:");
      } else {
        await send(msg.from, { type: "text", text: welcome(msg.name || "there") });
      }
      return;
    }

    await understandAndSuggest(msg, s, said);
  } catch (err) {
    console.error("WhatsApp bot error", err);
    await send(msg.from, { type: "text", text: "Sorry, something went wrong on our side. Please try again in a minute. 🙏" }).catch(() => {});
  } finally {
    await saveSession(msg.from, s);
  }
}

/** Dry runs: same reply as a real booking, but nothing is saved. */
async function dryRunBooking(b: NewBooking): Promise<CreatedBooking> {
  const matches = await matchHelpers({ services: b.services, date: b.date, startTime: b.startTime, hours: b.hours, area: b.area }).catch(() => []);
  return { code: "SA-TEST0", labels: b.services.map((id) => SERVICES[id].label), helper: matches.find((m) => m.id === b.preferredHelperId) ?? matches[0] ?? null };
}
