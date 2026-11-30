import "server-only";
import { db } from "./db";
import { parseServices, SERVICES, serviceGroups, type ServiceId } from "./services";

export type Request = {
  services: ServiceId[];
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  hours: number;
  area?: string | null;
  language?: string | null;
};

export type Match = {
  id: string;
  name: string;
  area: string;
  languages: string;
  verified: boolean;
  workTypes: string[]; // e.g. ["Cleaning", "Shopping"]
  jobsDone: number;
  reasons: string[];
  score: number;
};

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Rank active helpers for a request. Helpers already booked at an overlapping
 * time are left out. Scores: does this work, lives nearby, speaks the language,
 * available then, police verified, experience.
 */
export async function matchHelpers(r: Request, limit = 3): Promise<Match[]> {
  const day = new Date(r.date + "T00:00:00Z");
  const helpers = await db.helper.findMany({
    where: { status: "ACTIVE" },
    include: {
      bookings: { where: { date: day, status: { in: ["REQUESTED", "CONFIRMED", "IN_PROGRESS"] } }, select: { startTime: true, hours: true } },
      _count: { select: { bookings: { where: { status: "COMPLETED" } } } },
    },
  });

  const start = minutes(r.startTime);
  const end = start + r.hours * 60;
  const hour = Math.floor(start / 60);
  const weekend = [0, 6].includes(day.getUTCDay());
  const area = (r.area ?? "").toLowerCase().trim();
  const lang = (r.language ?? "").toLowerCase().split(/[\s/(,]/)[0];
  const wanted = new Set(r.services);
  const keywords = new Set(r.services.flatMap((id) => SERVICES[id].keywords));

  return helpers
    .filter((h) => !h.bookings.some((b) => minutes(b.startTime) < end && start < minutes(b.startTime) + b.hours * 60))
    .map((h) => {
      const skills = parseServices(h.skills);
      let score = 0;
      const reasons: string[] = [];

      const skillHits = skills.filter((s) => wanted.has(s)).length;
      if (skillHits) {
        score += 4 + 2 * skillHits;
        reasons.push(skillHits === wanted.size ? "Does all of this work" : "Does this kind of work");
      } else if ([...keywords].some((k) => h.about.toLowerCase().includes(k))) {
        score += 3;
        reasons.push("Has done similar work");
      }
      if (area && (h.area.toLowerCase().includes(area) || area.includes(h.area.toLowerCase()))) {
        score += 4;
        reasons.push(`Lives in ${h.area}`);
      }
      if (lang && lang !== "english" && h.languages.toLowerCase().includes(lang)) {
        score += 2;
        reasons.push(`Speaks ${r.language}`);
      }
      const fits =
        h.availability === "Full day" ||
        (h.availability === "Mornings" && hour < 12) ||
        (h.availability === "Afternoons" && hour >= 12) ||
        (h.availability === "Weekends only" && weekend);
      if (fits) score += 2;
      else score -= 3;
      if (h.verified) {
        score += 3;
        reasons.push("Police verified");
      }
      if (h._count.bookings > 0) {
        score += Math.min(3, h._count.bookings / 5);
        reasons.push(`${h._count.bookings} bookings done`);
      }
      if (h.hasBike && r.services.some((s) => ["ERRANDS", "RATION_GROCERY", "MEDICINES_DOCTOR"].includes(s))) {
        score += 1;
        reasons.push("Has a two-wheeler");
      }

      return {
        id: h.id,
        name: h.name,
        area: h.area,
        languages: h.languages,
        verified: h.verified,
        workTypes: serviceGroups(skills),
        jobsDone: h._count.bookings,
        reasons,
        score,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
