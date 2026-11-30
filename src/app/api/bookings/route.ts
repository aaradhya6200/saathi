import { NextResponse } from "next/server";
import { bookingSchema, fieldErrors } from "@/lib/validation";
import { type PlanId } from "@/lib/pricing";
import { clientIp, rateLimited } from "@/lib/rateLimit";
import { createBooking } from "@/lib/bookings";
import { type ServiceId } from "@/lib/services";

// POST /api/bookings — a customer requests a booking on the website.
// The best available helper is assigned straight away (see src/lib/bookings.ts),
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

  try {
    const { code, labels, helper } = await createBooking({
      ...b,
      plan: b.plan as PlanId,
      services: b.services as ServiceId[],
      source: "website",
    });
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
    console.error("Booking failed", err);
    return NextResponse.json({ error: "Could not create the booking. Please try again." }, { status: 500 });
  }
}
