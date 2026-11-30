import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { bookingSchema, fieldErrors } from "@/lib/validation";
import { newBookingCode } from "@/lib/bookingCode";
import { estimate, inr, PLANS, type PlanId } from "@/lib/pricing";
import { clientIp, rateLimited } from "@/lib/rateLimit";
import { notifyTeam } from "@/lib/notify";
import { matchHelpers, type Match } from "@/lib/matching";
import { serviceLabels, type ServiceId } from "@/lib/services";

// POST /api/bookings — a customer requests a booking.
// The best available helper is assigned straight away (the team can change it in the admin),
// so the customer sees who is coming and what they do.
export async function POST(req: Request) {
  if (rateLimited("booking:" + clientIp(req))) {
    return NextResponse.json({ error: "Too many requests. Please try again in a few minutes." }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = bookingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ errors: fieldErrors(parsed.error) }, { status: 400 });
  }
  const b = parsed.data;
  if (b.website) return NextResponse.json({ ok: true, code: "SA-00000" }); // bot

  const services = b.services as ServiceId[];
  const labels = serviceLabels(services);

  // Pick a helper: the one the customer chose (if still free and a good fit), else the best match.
  let helper: Match | null = null;
  try {
    const matches = await matchHelpers({ services, date: b.date, startTime: b.startTime, hours: b.hours, area: b.area }, 10);
    helper = matches.find((m) => m.id === b.preferredHelperId) ?? matches[0] ?? null;
  } catch (err) {
    console.error("Helper matching failed; booking without a helper", err);
  }

  const events = [
    { message: `Booking request received for ${labels.join(", ")}.` },
    ...(helper
      ? [{ message: `${helper.name} will be your Saathi${helper.verified ? " (police verified)" : ""}. We’ll confirm on WhatsApp.` }]
      : [{ message: "We’re finding the right Saathi for you and will share their name on WhatsApp." }]),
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
          services: services.join(","),
          tasks: b.tasks,
          helperId: helper?.id ?? null,
          events: { create: events },
        },
      });
      const plan = b.plan as PlanId;
      await notifyTeam(
        `New booking ${code}: ${b.customerName} (${b.customerPhone}) for ${b.forWhom}.\n` +
          `Where: ${b.address}, ${b.area}${b.lat != null ? ` (https://maps.google.com/?q=${b.lat},${b.lng})` : ""}\n` +
          `When: ${b.date} ${b.startTime}, ${b.hours} h, ${PLANS[plan].label}, est. ${inr(estimate(plan, b.hours))}\n` +
          `Help: ${labels.join(", ")}${b.tasks ? `\nNotes: ${b.tasks}` : ""}\n` +
          `Saathi: ${helper ? helper.name : "NOT ASSIGNED, no free helper matched"}`,
      );
      return NextResponse.json(
        {
          ok: true,
          code,
          services: labels,
          helper: helper
            ? {
                name: helper.name,
                area: helper.area,
                languages: helper.languages,
                verified: helper.verified,
                workTypes: helper.workTypes,
                jobsDone: helper.jobsDone,
              }
            : null,
        },
        { status: 201 },
      );
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err;
    }
  }
  return NextResponse.json({ error: "Could not create the booking. Please try again." }, { status: 500 });
}
