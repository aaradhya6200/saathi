import "server-only";
import { db } from "../db";
import { DRY_RUN } from "./api";
import type { ServiceId } from "../services";

export type State = "IDLE" | "PENDING" | "AWAITING_ADDRESS" | "AWAITING_FLAT";

/** What the bot remembers for one customer. */
export type SessionData = {
  heard?: string; // everything the customer has asked for so far
  language?: string;
  services?: ServiceId[];
  date?: string;
  startTime?: string;
  hours?: number;
  area?: string | null;
  forWhom?: string | null;
  tasks?: string;
  helperId?: string | null;
  lat?: number;
  lng?: number;
  pinLabel?: string; // address WhatsApp attached to a shared location, if any
};

export type Session = { state: State; data: SessionData; lastMessageId: string | null };

const EXPIRY_MS = 24 * 60 * 60 * 1000; // a conversation older than a day starts fresh
const fresh = (): Session => ({ state: "IDLE", data: {}, lastMessageId: null });

// Dry runs keep sessions in memory so local tests don't touch the database.
const memory = new Map<string, Session & { updatedAt: number }>();

export async function getSession(waId: string): Promise<Session> {
  if (DRY_RUN) {
    const s = memory.get(waId);
    return s && Date.now() - s.updatedAt < EXPIRY_MS ? s : fresh();
  }
  const row = await db.waSession.findUnique({ where: { waId } });
  if (!row || Date.now() - row.updatedAt.getTime() > EXPIRY_MS) return { ...fresh(), lastMessageId: row?.lastMessageId ?? null };
  let data: SessionData = {};
  try {
    data = JSON.parse(row.data);
  } catch {}
  return { state: row.state as State, data, lastMessageId: row.lastMessageId };
}

export async function saveSession(waId: string, s: Session): Promise<void> {
  if (DRY_RUN) {
    memory.set(waId, { ...s, updatedAt: Date.now() });
    return;
  }
  const values = { state: s.state, data: JSON.stringify(s.data), lastMessageId: s.lastMessageId };
  await db.waSession.upsert({ where: { waId }, create: { waId, ...values }, update: values });
}
