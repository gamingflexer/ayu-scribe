// The clinical note the ambient drafts fill, and how a new draft is merged
// into what is already on the prescription.

export interface Medicine {
  name: string; // as written on the prescription, e.g. "Tablet DOLO 650"
  heard?: string; // what the model heard, before the catalogue check
  form?: string;
  strength?: string;
  morning?: string;
  afternoon?: string;
  night?: string;
  frequency?: string; // free text when the 1-0-1 pattern does not fit
  duration?: string;
  instructions?: string;
  quote?: string; // the words in the transcript this row comes from
  composition?: string; // from the catalogue, when the name matched
  catalogueMatch?: "exact" | "close" | "none";
  source?: "heard" | "typed"; // typed = the doctor added or edited it; drafts leave it alone
}

export interface Vitals {
  bp?: string;
  pulse?: string;
  temperature?: string;
  spo2?: string;
  weight?: string;
  sugar?: string;
  height?: string;
}

export interface Note {
  patient: { name?: string; age?: string; sex?: string };
  complaints: string[];
  history: string[];
  vitals: Vitals;
  findings: string[];
  diagnosis: string[];
  medicines: Medicine[];
  tests: string[];
  advice: string[];
  followUp?: string;
  familyHistory: string[];
  referredTo?: string;
  notes?: string;
  otherPeople: string[]; // complaints of someone else in the room; never on this patient's paper
}

/** Pad fields the doctor can type in. A field he has typed in is never changed by a later draft. */
export type PadField =
  | "complaints"
  | "diagnosis"
  | "history"
  | "familyHistory"
  | "findings"
  | "tests"
  | "advice"
  | "followUp"
  | "referredTo"
  | "notes"
  | `vitals.${keyof Vitals}`;

export function emptyNote(): Note {
  return {
    patient: {},
    complaints: [],
    history: [],
    vitals: {},
    findings: [],
    diagnosis: [],
    medicines: [],
    tests: [],
    advice: [],
    familyHistory: [],
    otherPeople: [],
  };
}

export function medicineKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(tab|tablet|cap|capsule|syp|syrup|inj|injection|drops?|cream|gel|oint(ment)?|spray|susp(ension)?)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Merge a fresh draft into the note on screen.
 * Text sections follow the newest draft (it sees the whole consult so far),
 * but a draft that comes back empty for a section never wipes it.
 * Medicines are add-only: a later draft can update a row, never remove one.
 */
export function mergeDraft(current: Note, draft: Note, typed: Set<PadField> = new Set()): Note {
  const pick = (a: string[], b: string[], field?: PadField) => (field && typed.has(field) ? a : b.length ? b : a);
  const vitals = { ...current.vitals };
  for (const [k, v] of Object.entries(draft.vitals) as [keyof Vitals, string | undefined][]) {
    if (v && !typed.has(`vitals.${k}`)) vitals[k] = v;
  }
  const meds = [...current.medicines];
  for (const m of draft.medicines) {
    const k = medicineKey(m.name);
    const i = meds.findIndex((x) => medicineKey(x.name) === k);
    if (i === -1) meds.push(m);
    else if (meds[i].source !== "typed") meds[i] = { ...meds[i], ...Object.fromEntries(Object.entries(m).filter(([, v]) => v)) };
  }
  return {
    patient: { ...current.patient, ...Object.fromEntries(Object.entries(draft.patient).filter(([, v]) => v)) },
    complaints: pick(current.complaints, draft.complaints, "complaints"),
    history: pick(current.history, draft.history, "history"),
    vitals,
    findings: pick(current.findings, draft.findings, "findings"),
    diagnosis: pick(current.diagnosis, draft.diagnosis, "diagnosis"),
    medicines: meds,
    tests: pick(current.tests, draft.tests, "tests"),
    advice: pick(current.advice, draft.advice, "advice"),
    followUp: typed.has("followUp") ? current.followUp : draft.followUp || current.followUp,
    familyHistory: pick(current.familyHistory, draft.familyHistory, "familyHistory"),
    referredTo: current.referredTo,
    notes: current.notes,
    otherPeople: pick(current.otherPeople, draft.otherPeople),
  };
}

/** Coerce whatever the model returned into a Note, dropping junk. */
export function toNote(raw: unknown): Note {
  const r = (raw ?? {}) as Record<string, unknown>;
  const arr = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const s = (v: unknown) => (v === null || v === undefined ? undefined : String(v).trim() || undefined);
  const p = obj(r.patient);
  const vit = obj(r.vitals);
  return {
    patient: { name: s(p.name), age: s(p.age), sex: s(p.sex) },
    complaints: arr(r.complaints),
    history: arr(r.history),
    vitals: {
      bp: s(vit.bp),
      pulse: s(vit.pulse),
      temperature: s(vit.temperature),
      spo2: s(vit.spo2),
      weight: s(vit.weight),
      sugar: s(vit.sugar),
      height: s(vit.height),
    },
    findings: arr(r.findings),
    diagnosis: arr(r.diagnosis),
    medicines: (Array.isArray(r.medicines) ? r.medicines : [])
      .map((m) => {
        const o = obj(m);
        return {
          name: s(o.name) ?? "",
          form: s(o.form),
          strength: s(o.strength),
          morning: s(o.morning),
          afternoon: s(o.afternoon),
          night: s(o.night),
          frequency: s(o.frequency),
          duration: s(o.duration),
          instructions: s(o.instructions),
          quote: s(o.quote),
        } as Medicine;
      })
      .filter((m) => m.name),
    tests: arr(r.tests),
    advice: arr(r.advice),
    followUp: s(r.follow_up ?? r.followUp),
    familyHistory: arr(r.family_history ?? r.familyHistory),
    otherPeople: arr(r.other_people ?? r.otherPeople),
  };
}

export function hasContent(n: Note): boolean {
  return (
    n.complaints.length + n.history.length + n.findings.length + n.diagnosis.length + n.medicines.length + n.tests.length + n.advice.length > 0 ||
    Object.values(n.vitals).some(Boolean) ||
    !!n.followUp
  );
}

const SECTION_NAMES: [keyof Note, string][] = [
  ["complaints", "symptoms"],
  ["diagnosis", "diagnosis"],
  ["history", "past history"],
  ["familyHistory", "family history"],
  ["tests", "tests"],
  ["advice", "advice"],
  ["followUp", "follow-up"],
];
const VITAL_NAMES: Record<string, string> = { pulse: "pulse", bp: "BP", spo2: "SpO2", temperature: "temp", weight: "weight", height: "height", sugar: "sugar" };

const list = (items: string[], max = 2) => (items.length > max ? `${items.slice(0, max).join(", ")} +${items.length - max} more` : items.join(", "));

/** What a draft changed on the pad, said the way the dashboard's status line says it. */
export function fillSummary(before: Note, after: Note): string {
  const added = after.medicines.filter((m) => !before.medicines.some((b) => b.name === m.name)).map((m) => m.name.replace(/^(Tablet|Capsule|Syrup)\s+/i, ""));
  const filled: string[] = [];
  const updated: string[] = [];
  for (const [k, v] of Object.entries(after.vitals)) if (v && !before.vitals[k as keyof Vitals]) filled.push(VITAL_NAMES[k] || k);
  for (const [key, name] of SECTION_NAMES) {
    const a = JSON.stringify(after[key] ?? "");
    const b = JSON.stringify(before[key] ?? "");
    if (a === b) continue;
    const wasEmpty = !before[key] || (Array.isArray(before[key]) && (before[key] as string[]).length === 0);
    (wasEmpty ? filled : updated).push(name);
  }
  const parts = [
    added.length ? `Added ${list(added)}` : "",
    filled.length ? `Filled ${list(filled)}` : "",
    updated.length ? `Updated ${list(updated)}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}
