"use client";

import Link from "next/link";
import { useState } from "react";
import { estimate, formatDay, inr, PLANS, PLAN_IDS, type PlanId } from "@/lib/pricing";
import { postJson } from "@/lib/postJson";
import { SERVICE_GROUPS, SERVICE_IDS, SERVICES, type ServiceId } from "@/lib/services";

function tomorrow() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
}

function prettyTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

export type BookingPrefill = Partial<Record<"date" | "startTime" | "hours" | "tasks" | "area" | "forWhom" | "preferredHelperId", string>> & {
  services?: ServiceId[];
};

type Booked = {
  code: string;
  services: string[];
  helper: { name: string; area: string; languages: string; verified: boolean; workTypes: string[]; jobsDone: number } | null;
};

export function BookingForm({ initialPlan, prefill = {} }: { initialPlan: PlanId; prefill?: BookingPrefill }) {
  const { services: prefillServices = [], ...prefillText } = prefill;
  const [form, setForm] = useState({
    customerName: "",
    customerPhone: "",
    forWhom: "",
    area: "",
    address: "",
    plan: initialPlan,
    hours: "3",
    date: tomorrow(),
    startTime: "10:00",
    tasks: "",
    preferredHelperId: "",
    website: "",
    ...prefillText,
  });
  const [services, setServices] = useState<ServiceId[]>(prefillServices);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<Booked | null>(null);

  // Clear a field's error as soon as it's edited.
  const clearError = (k: string) => {
    if (!errors[k]) return;
    setErrors((e) => {
      const next = { ...e };
      delete next[k];
      return next;
    });
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setForm({ ...form, [k]: e.target.value });
    clearError(k);
  };

  function toggleService(id: ServiceId) {
    setServices((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    clearError("services");
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setErrors((e) => ({ ...e, address: "Location isn’t available in this browser. Please type the address." }));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) });
        setLocating(false);
      },
      () => {
        setLocating(false);
        setErrors((e) => ({ ...e, address: "We couldn’t get your location. Allow location access, or just type the address." }));
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  const plan = form.plan as PlanId;
  const est = plan === "CARE" ? `${inr(PLANS.CARE.rate)}/month` : inr(estimate(plan, +form.hours));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await postJson<Booked>("/api/bookings", { ...form, services, lat: pin?.lat, lng: pin?.lng });
    setBusy(false);
    if (res.ok) {
      setBooked(res.data);
      window.scrollTo({ top: 0 });
    } else {
      setErrors(res.errors);
      setError(res.error ?? (Object.keys(res.errors).length ? "Please fix the highlighted fields." : "Something went wrong."));
      const first = Object.keys(res.errors)[0];
      if (first) document.getElementById(first)?.focus();
    }
  }

  if (booked) {
    const h = booked.helper;
    return (
      <div className="formcard success booked" role="status">
        <h3>Booking request received</h3>

        {h ? (
          <div className="saathi-card">
            <span className="avatar big" aria-hidden="true">{h.name[0]}</span>
            <div>
              <span className="muted small">Your Saathi</span>
              <b className="saathi-name">{h.name}</b>
              <div className="saathi-tags">
                {h.verified && <span className="pill">✓ Police verified</span>}
                {h.workTypes.map((w) => <span key={w} className="tag">{w}</span>)}
              </div>
              <span className="muted small">
                From {h.area}
                {h.languages && <> · Speaks {h.languages}</>}
                {h.jobsDone > 0 && <> · {h.jobsDone} bookings done</>}
              </span>
            </div>
          </div>
        ) : (
          <div className="saathi-card pending">
            <span className="avatar big" aria-hidden="true">?</span>
            <div>
              <b>We’re finding your Saathi</b>
              <span className="muted small">We’ll WhatsApp you their name and photo before they arrive.</span>
            </div>
          </div>
        )}

        <dl className="kv">
          <dt>Coming for</dt><dd>{booked.services.join(", ")}</dd>
          <dt>When</dt><dd>{formatDay(form.date)}, {prettyTime(form.startTime)} · {form.hours} hours</dd>
          <dt>Where</dt><dd>{form.address}, {form.area}</dd>
          <dt>Estimate</dt><dd>{est} + purchases at cost</dd>
        </dl>

        <div>
          <p className="muted small" style={{ margin: 0 }}>Your booking code</p>
          <div className="code">{booked.code}</div>
        </div>
        <p className="muted">
          We’ll WhatsApp you on {form.customerPhone} to confirm. Use the code and your phone number to track the booking,
          or share it with family.
        </p>
        <div className="cta-row">
          <Link className="btn primary" href={`/track?code=${booked.code}`}>Track this booking</Link>
          <button className="btn ghost" type="button" onClick={() => { setBooked(null); setForm({ ...form, tasks: "", preferredHelperId: "" }); setServices([]); }}>
            Book another
          </button>
        </div>
      </div>
    );
  }

  const field = (k: string) => ({ id: k, "aria-invalid": errors[k] ? true : undefined });
  const err = (k: string) => (errors[k] ? <span className="err">{errors[k]}</span> : null);

  return (
    <form className="formcard form" onSubmit={submit} noValidate>
      <div className="f full" id="services" tabIndex={-1}>
        <label>What kind of help?</label>
        <div className="svc-pick">
          {SERVICE_GROUPS.map((g) => (
            <div key={g} className="svc-group">
              <span className="svc-group-name">{g}</span>
              <div className="ai-chips">
                {SERVICE_IDS.filter((id) => SERVICES[id].group === g).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`chip${services.includes(id) ? " on" : ""}`}
                    aria-pressed={services.includes(id)}
                    onClick={() => toggleService(id)}
                  >
                    {services.includes(id) ? "✓ " : ""}{SERVICES[id].label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        {err("services")}
      </div>

      <div className="f"><label htmlFor="customerName">Your name</label><input {...field("customerName")} autoComplete="name" value={form.customerName} onChange={set("customerName")} placeholder="Priya Rao" />{err("customerName")}</div>
      <div className="f"><label htmlFor="customerPhone">Your WhatsApp number</label><input {...field("customerPhone")} type="tel" autoComplete="tel" value={form.customerPhone} onChange={set("customerPhone")} placeholder="98765 43210" />{err("customerPhone")}</div>
      <div className="f"><label htmlFor="forWhom">Who is the help for?</label><input {...field("forWhom")} value={form.forWhom} onChange={set("forWhom")} placeholder="My mother, Lakshmi" />{err("forWhom")}</div>
      <div className="f"><label htmlFor="area">Area in Hyderabad</label><input {...field("area")} value={form.area} onChange={set("area")} placeholder="Kukatpally" />{err("area")}</div>

      <div className="f full">
        <label htmlFor="address">Full address</label>
        <textarea
          {...field("address")}
          autoComplete="street-address"
          value={form.address}
          onChange={set("address")}
          rows={2}
          style={{ minHeight: 0 }}
          placeholder="Flat 302, Sai Residency, Road No. 4, KPHB Colony. Near Metro pillar 760."
        />
        <div className="loc-row">
          <button type="button" className="btn ghost small" onClick={useMyLocation} disabled={locating}>
            {locating ? "Finding you…" : pin ? "📍 Update my location" : "📍 Use my current location"}
          </button>
          {pin && (
            <span className="small">
              Location pin added ·{" "}
              <a href={`https://maps.google.com/?q=${pin.lat},${pin.lng}`} target="_blank" rel="noopener">Check on map</a> ·{" "}
              <button type="button" className="linklike" onClick={() => setPin(null)}>Remove</button>
            </span>
          )}
        </div>
        <span className="hint">House or flat number, building, street and a landmark, so your Saathi reaches the right door.</span>
        {err("address")}
      </div>

      <div className="f">
        <label htmlFor="plan">Plan</label>
        <select id="plan" value={form.plan} onChange={set("plan")}>
          {PLAN_IDS.map((p) => (
            <option key={p} value={p}>{PLANS[p].label} · {inr(PLANS[p].rate)}/{PLANS[p].unit}</option>
          ))}
        </select>
      </div>
      <div className="f">
        <label htmlFor="hours">Hours</label>
        <select id="hours" value={form.hours} onChange={set("hours")}>
          {[...new Set([2, 2.5, 3, 4, 5, 6, 8, +form.hours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{h} hours</option>)}
        </select>
        {err("hours")}
      </div>
      <div className="f"><label htmlFor="date">Date</label><input {...field("date")} type="date" min={new Date().toLocaleDateString("en-CA")} value={form.date} onChange={set("date")} />{err("date")}</div>
      <div className="f"><label htmlFor="startTime">Start time</label><input {...field("startTime")} type="time" value={form.startTime} onChange={set("startTime")} />{err("startTime")}</div>
      <div className="f full">
        <label htmlFor="tasks">Anything else we should know? <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
        <textarea {...field("tasks")} value={form.tasks} onChange={set("tasks")} placeholder="e.g. 5 kg atta, dal and oil from the ration shop. Amma will come along and pay." />
        {err("tasks")}
      </div>
      <div className="hp" aria-hidden="true"><label htmlFor="website">Website</label><input id="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} /></div>
      {error && <p className="notice full" role="alert">{error}</p>}
      <div className="formfoot full">
        <div><span className="muted">Estimate </span><b className="num" style={{ fontSize: "1.4rem" }}>{est}</b><span className="muted"> + purchases at cost</span></div>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send booking request"}</button>
      </div>
    </form>
  );
}
