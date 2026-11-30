import { NextResponse } from "next/server";
import { DRY_RUN, dryRunOutbox, validSignature, whatsappConfigured } from "@/lib/whatsapp/api";
import { handleMessage, type Incoming } from "@/lib/whatsapp/bot";
import { rateLimited } from "@/lib/rateLimit";

export const maxDuration = 30;

// GET /api/whatsapp — Meta checks the webhook URL once when you connect it.
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (p.get("hub.mode") === "subscribe" && token && p.get("hub.verify_token") === token) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

type WaMessage = {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  audio?: { id: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  interactive?: { type: string; button_reply?: { id: string }; list_reply?: { id: string } };
  button?: { payload?: string; text?: string };
};
type WaValue = { contacts?: { wa_id: string; profile?: { name?: string } }[]; messages?: WaMessage[] };

function toIncoming(m: WaMessage, value: WaValue): Incoming {
  const name = value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? "";
  const base = { id: m.id, from: m.from, name };
  switch (m.type) {
    case "text":
      return { ...base, text: m.text?.body ?? "" };
    case "audio":
      return { ...base, audioId: m.audio?.id };
    case "location":
      return m.location
        ? { ...base, location: { lat: m.location.latitude, lng: m.location.longitude, name: m.location.name, address: m.location.address } }
        : { ...base, unsupported: true };
    case "interactive":
      return { ...base, buttonId: m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id };
    case "button": // quick-reply button on a template message
      return { ...base, buttonId: m.button?.payload, text: m.button?.text };
    default:
      return { ...base, unsupported: true };
  }
}

// POST /api/whatsapp — Meta sends every incoming message (and delivery status) here.
export async function POST(req: Request) {
  if (!whatsappConfigured()) return NextResponse.json({ error: "WhatsApp is not set up" }, { status: 503 });

  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let body: { entry?: { changes?: { value?: WaValue }[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  const outboxStart = dryRunOutbox.length;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      for (const m of value.messages ?? []) {
        if (rateLimited("wa:" + m.from, 20, 5 * 60 * 1000)) continue; // ignore floods from one number
        await handleMessage(toIncoming(m, value));
      }
    }
  }

  // Always answer 200 quickly, or Meta retries the delivery.
  return NextResponse.json(DRY_RUN ? { ok: true, sent: dryRunOutbox.slice(outboxStart) } : { ok: true });
}
