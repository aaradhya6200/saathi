// Services the AI assistant can recommend. Add or edit services here.
// `hours` is the usual booking length; `keywords` help match helpers whose
// "about" text mentions this kind of work.

export const SERVICES = {
  HOUSE_CLEANING: { label: "House cleaning", hours: 3, keywords: ["clean", "safai", "sweep", "mop", "jhadu", "pocha", "house"] },
  BATHROOM_CLEANING: { label: "Bathroom cleaning", hours: 2, keywords: ["clean", "bathroom", "toilet", "washroom"] },
  KITCHEN_CLEANING: { label: "Kitchen cleaning", hours: 2, keywords: ["clean", "kitchen", "utensil", "bartan", "dishes"] },
  DEEP_CLEANING: { label: "Deep cleaning (whole home)", hours: 5, keywords: ["clean", "deep", "house"] },
  CAR_CLEANING: { label: "Car cleaning", hours: 2, keywords: ["car", "wash", "vehicle", "bike"] },
  ERRANDS: { label: "Shopping and errands", hours: 2, keywords: ["shop", "market", "grocery", "errand", "bike"] },
  MEDICINES_DOCTOR: { label: "Doctor visit and medicines", hours: 3, keywords: ["hospital", "doctor", "medicine", "elder", "care"] },
  PAPERWORK: { label: "Bills, bank and paperwork", hours: 3, keywords: ["bank", "bill", "office", "paper", "queue"] },
  COMPANY: { label: "Company for an elder", hours: 2, keywords: ["elder", "care", "company", "patient", "walk"] },
} as const;

export type ServiceId = keyof typeof SERVICES;
export const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];
