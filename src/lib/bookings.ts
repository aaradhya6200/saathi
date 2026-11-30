import "server-only";
import { db } from "./db";
import { newBookingCode } from "./bookingCode";
import { matchHelpers, type Match } from "./matching";
import { notifyTeam } from "./notify";
import { estimate, inr, PLANS, type PlanId } from "./pricing";
import { serviceLabels, type ServiceId } from "./services";

export type NewBooking = {
  customerName: string;
  customerPhone: string;
  forWhom: string;
  area: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  plan: PlanId;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  hours: number;
  services: ServiceId[];
  tasks: string;
  preferredHelperId?: string | null;
  source?: "website" | "whatsapp";
};

export type CreatedBooking = { code: string; labels: string[]; helper: Match | null };

/**
 * Create a booking (website or WhatsApp). The best available helper is assigned
 * straight away; the team can change it in the admin.
 */
export async function createBooking(b: NewBooking): Promise<CreatedBooking> {
  const labels = serviceLabels(b.services);

  // The helper the customer chose (if still free), else the best match.
  let helper: Match | null = null;
  try {
    const matches = await matchHelpers({ services: b.services, date: b.date, startTime: b.startTime, hours: b.hours, area: b.area }, 10);
    helper = matches.find((m) => m.id === b.preferredHelperId) ?? matches[0] ?? null;
  } catch (err) {
    console.error("Helper matching failed; booking without a helper", err);
  }

  const events = [
    { message: `Booking request received${b.source === "whatsapp" ? " on WhatsApp" : ""} for ${labels.join(", ")}.` },
    helper
      ? { message: `${helper.name} will be your Saathi${helper.verified ? " (police verified)" : ""}. We’ll confirm on WhatsApp.` }
      : { message: "We’re finding the right Saathi for you and will share their name on WhatsApp." },
  ];

  // Retry on the rare code collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newBookingCode();
    try {
      await db.booking.create({
        data: {
          code,
          customerName: b.customerName,
          customerPhone: b.customerPhone,
          forWhom: b.forWhom,
          area: b.area,
          address: b.address,
          lat: b.lat ?? null,
          lng: b.lng ?? null,
          plan: b.plan,
          date: new Date(b.date + "T00:00:00Z"), // stored as UTC midnight of the chosen day
          startTime: b.startTime,
          hours: b.hours,
          services: b.services.join(","),
          tasks: b.tasks,
          helperId: helper?.id ?? null,
          events: { create: events },
        },
      });
      await notifyTeam(
        `New booking ${code}${b.source === "whatsapp" ? " (WhatsApp)" : ""}: ${b.customerName} (${b.customerPhone}) for ${b.forWhom}.\n` +
          `Where: ${b.address}, ${b.area}${b.lat != null ? ` (https://maps.google.com/?q=${b.lat},${b.lng})` : ""}\n` +
          `When: ${b.date} ${b.startTime}, ${b.hours} h, ${PLANS[b.plan].label}, est. ${inr(estimate(b.plan, b.hours))}\n` +
          `Help: ${labels.join(", ")}${b.tasks ? `\nNotes: ${b.tasks}` : ""}\n` +
          `Saathi: ${helper ? helper.name : "NOT ASSIGNED, no free helper matched"}`,
      );
      return { code, labels, helper };
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err;
    }
  }
  throw new Error("Could not create a unique booking code");
}
