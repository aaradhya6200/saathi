// Everything a Saathi can be booked for. Used by the booking form, the AI
// assistant, helper skills and matching. Add or edit services here.
// `hours` is the usual booking length; `keywords` match helpers' "about" text.

export const SERVICE_GROUPS = ["Cleaning", "Shopping", "Health", "Company", "Paperwork", "Home"] as const;
export type ServiceGroup = (typeof SERVICE_GROUPS)[number];

type Service = { label: string; group: ServiceGroup; hours: number; keywords: readonly string[] };

export const SERVICES = {
  // Cleaning
  HOUSE_CLEANING: { label: "House cleaning", group: "Cleaning", hours: 3, keywords: ["clean", "safai", "sweep", "mop", "jhadu", "pocha"] },
  BATHROOM_CLEANING: { label: "Bathroom cleaning", group: "Cleaning", hours: 2, keywords: ["clean", "bathroom", "toilet", "washroom"] },
  KITCHEN_CLEANING: { label: "Kitchen cleaning", group: "Cleaning", hours: 2, keywords: ["clean", "kitchen", "utensil", "bartan", "dishes"] },
  DEEP_CLEANING: { label: "Deep cleaning (whole home)", group: "Cleaning", hours: 5, keywords: ["clean", "deep"] },
  CAR_CLEANING: { label: "Car cleaning", group: "Cleaning", hours: 2, keywords: ["car", "wash", "vehicle"] },
  // Shopping
  RATION_GROCERY: { label: "Ration and grocery shopping", group: "Shopping", hours: 2, keywords: ["ration", "grocery", "kirana", "market", "shop"] },
  SHOP_TOGETHER: { label: "Go shopping together", group: "Shopping", hours: 2, keywords: ["shop", "market", "mall", "carry"] },
  ERRANDS: { label: "Errands, pickups and drops", group: "Shopping", hours: 2, keywords: ["errand", "pickup", "delivery", "courier", "bike"] },
  // Health
  MEDICINES_DOCTOR: { label: "Doctor visit and medicines", group: "Health", hours: 3, keywords: ["hospital", "doctor", "medicine", "pharmacy", "clinic"] },
  // Company
  COMPANY: { label: "Company and care for an elder", group: "Company", hours: 2, keywords: ["elder", "care", "company", "patient", "old"] },
  WALK_TOGETHER: { label: "Walk together", group: "Company", hours: 2, keywords: ["walk", "park", "elder"] },
  OUTING: { label: "Outing together (temple, relatives, park)", group: "Company", hours: 3, keywords: ["temple", "outing", "travel", "elder"] },
  // Paperwork
  PAPERWORK: { label: "Bills, bank and paperwork", group: "Paperwork", hours: 3, keywords: ["bank", "bill", "office", "paper", "queue"] },
  // Home
  HOME_PRESENCE: { label: "Be home for a repair or delivery", group: "Home", hours: 2, keywords: ["home", "repair", "delivery", "wait"] },
} as const satisfies Record<string, Service>;

export type ServiceId = keyof typeof SERVICES;
export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];

export const isServiceId = (s: string): s is ServiceId => (SERVICE_IDS as string[]).includes(s);

/** "HOUSE_CLEANING,RATION_GROCERY" → ["HOUSE_CLEANING", "RATION_GROCERY"] (unknown ids dropped). */
export function parseServices(csv: string | null | undefined): ServiceId[] {
  return [...new Set((csv ?? "").split(",").map((s) => s.trim()).filter(isServiceId))];
}

export const serviceLabels = (ids: ServiceId[]) => ids.map((id) => SERVICES[id].label);

/** Group names covered by a list of services, e.g. ["Cleaning", "Shopping"]. */
export const serviceGroups = (ids: ServiceId[]) => [...new Set(ids.map((id) => SERVICES[id].group))];
