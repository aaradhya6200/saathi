import "server-only";
import crypto from "node:crypto";

// WhatsApp Business Platform (Cloud API) by Meta.
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
const VERSION = process.env.WHATSAPP_API_VERSION || "v23.0";
const TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
const APP_SECRET = process.env.WHATSAPP_APP_SECRET || "";
const GRAPH = `https://graph.facebook.com/${VERSION}`;

/** Dry run (local testing only): nothing is sent to Meta; outgoing messages are collected instead. */
export const DRY_RUN = process.env.WHATSAPP_DRY_RUN === "1" && process.env.NODE_ENV !== "production";

export const whatsappConfigured = () => DRY_RUN || Boolean(TOKEN && PHONE_ID);

export type Button = { id: string; title: string }; // title: max 20 characters, max 3 buttons
export type ListRow = { id: string; title: string; description?: string }; // title: max 24 characters, max 10 rows

export type Outgoing =
  | { type: "text"; text: string }
  | { type: "buttons"; text: string; buttons: Button[] }
  | { type: "list"; text: string; button: string; rows: ListRow[] }
  | { type: "location_request"; text: string };

/** Messages "sent" during a dry run, so the test can read them back. */
export const dryRunOutbox: { to: string; message: Outgoing }[] = [];

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function toPayload(to: string, m: Outgoing) {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to };
  switch (m.type) {
    case "text":
      return { ...base, type: "text", text: { body: clip(m.text, 4096), preview_url: true } };
    case "buttons":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: clip(m.text, 1024) },
          action: { buttons: m.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: clip(b.id, 256), title: clip(b.title, 20) } })) },
        },
      };
    case "list":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: clip(m.text, 1024) },
          action: {
            button: clip(m.button, 20),
            sections: [{ title: "Options", rows: m.rows.slice(0, 10).map((r) => ({ id: clip(r.id, 200), title: clip(r.title, 24), ...(r.description ? { description: clip(r.description, 72) } : {}) })) }],
          },
        },
      };
    case "location_request":
      return { ...base, type: "interactive", interactive: { type: "location_request_message", body: { text: clip(m.text, 1024) }, action: { name: "send_location" } } };
  }
}

/** Send one message. Throws if Meta rejects it. */
export async function send(to: string, message: Outgoing): Promise<void> {
  if (DRY_RUN) {
    dryRunOutbox.push({ to, message });
    return;
  }
  const res = await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(toPayload(to, message)),
  });
  if (!res.ok) throw new Error(`WhatsApp send failed (${res.status}): ${await res.text()}`);
}

/** Send, but never throw (for notifications that must not break the main action). */
export async function trySend(to: string, message: Outgoing): Promise<boolean> {
  if (!whatsappConfigured()) return false;
  try {
    await send(to, message);
    return true;
  } catch (err) {
    console.error("WhatsApp message not sent", err);
    return false;
  }
}

/** Mark the customer's message as read (blue ticks). */
export async function markRead(messageId: string): Promise<void> {
  if (DRY_RUN) return;
  await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: messageId }),
  }).catch(() => {});
}

/** Download a voice note or other media the customer sent. */
export async function downloadMedia(mediaId: string): Promise<Blob> {
  if (DRY_RUN && mediaId.startsWith("file:")) {
    const fs = await import("node:fs/promises");
    const path = mediaId.slice(5);
    return new Blob([await fs.readFile(path)], { type: path.endsWith(".m4a") ? "audio/mp4" : "audio/ogg" });
  }
  const meta = await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!meta.ok) throw new Error(`Media lookup failed (${meta.status}): ${await meta.text()}`);
  const { url, mime_type } = (await meta.json()) as { url: string; mime_type?: string };
  const file = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!file.ok) throw new Error(`Media download failed (${file.status})`);
  return new Blob([await file.arrayBuffer()], { type: mime_type || "audio/ogg" });
}

/** Check the X-Hub-Signature-256 header so only Meta can call the webhook. */
export function validSignature(rawBody: string, header: string | null): boolean {
  if (DRY_RUN) return true;
  if (!APP_SECRET || !header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");
  const given = header.slice(7);
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** WhatsApp id (e.g. 919876543210) → the 10-digit number we store for Indian customers. */
export function phoneFromWaId(waId: string): string {
  return /^91[6-9]\d{9}$/.test(waId) ? waId.slice(2) : waId;
}

/** 10-digit Indian number → WhatsApp id. */
export function waIdFromPhone(phone: string): string {
  return /^[6-9]\d{9}$/.test(phone) ? "91" + phone : phone;
}
