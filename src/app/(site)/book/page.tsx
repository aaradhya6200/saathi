import type { Metadata } from "next";
import { AiAssistant } from "@/components/AiAssistant";
import { BookingForm, type BookingPrefill } from "@/components/BookingForm";
import { PLAN_IDS, type PlanId } from "@/lib/pricing";
import { parseServices } from "@/lib/services";

export const metadata: Metadata = { title: "Book a Saathi" };

type Params = { plan?: string; date?: string; startTime?: string; hours?: string; tasks?: string; area?: string; forWhom?: string; services?: string; helper?: string };

export default async function BookPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { plan, ...q } = await searchParams;
  const initialPlan: PlanId = PLAN_IDS.includes(plan as PlanId) ? (plan as PlanId) : "PAYG";

  // Details filled in by the AI assistant (the form still validates everything).
  const prefill: BookingPrefill = {
    ...(q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? { date: q.date } : {}),
    ...(q.startTime && /^\d{2}:\d{2}$/.test(q.startTime) ? { startTime: q.startTime } : {}),
    ...(q.hours && +q.hours >= 2 && +q.hours <= 10 ? { hours: String(+q.hours) } : {}),
    ...(q.tasks ? { tasks: q.tasks.slice(0, 2000) } : {}),
    ...(q.area ? { area: q.area.slice(0, 80) } : {}),
    ...(q.forWhom ? { forWhom: q.forWhom.slice(0, 120) } : {}),
    ...(parseServices(q.services).length ? { services: parseServices(q.services) } : {}),
    ...(q.helper && /^[a-z0-9]{10,40}$/.test(q.helper) ? { preferredHelperId: q.helper } : {}),
  };
  const fromAi = Object.keys(prefill).length > 0;

  return (
    <main className="page">
      <div className="wrap page-grid">
        <div className="aside">
          <div className="head" style={{ margin: 0 }}>
            <span className="eyebrow">Book</span>
            <h1>Book a Saathi</h1>
            <p className="lead">
              {fromAi
                ? "We’ve filled in what you told us. Add your name, number and full address, check the details and send."
                : "Tell us what needs doing. We confirm your helper and time on WhatsApp."}
            </p>
          </div>
          <div className="card"><h3>What happens next</h3><p>We call or message you to confirm the tasks, then share your Saathi’s name before they arrive.</p></div>
          <div className="card"><h3>How you pay</h3><p>At the end, by UPI: time used plus purchases at the exact bill amount.</p></div>
          <div className="card"><h3>Cancelling</h3><p>Free up to 2 hours before the start time.</p></div>
        </div>
        <div className="aside" id="booking">
          {!fromAi && (
            <>
              <p className="muted" style={{ margin: 0 }}>Faster: tap the mic and say what you need, in any language.</p>
              <AiAssistant />
            </>
          )}
          <BookingForm key={JSON.stringify(prefill)} initialPlan={initialPlan} prefill={prefill} />
        </div>
      </div>
    </main>
  );
}
