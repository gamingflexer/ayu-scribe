// Matches medicine names the model heard against the demo catalogue, in plain
// code. A confident match fixes the spelling; anything else stays as heard
// and is marked for the doctor to check. The model is never asked to guess.

import catalogue from "@/data/medicines.json";
import common from "@/data/common-medicines.json";
import { medicineKey, type Medicine } from "./note";

export interface CatalogueItem {
  name: string;
  form?: string;
  composition?: string;
}

// The A-Z list (25-30 per letter) plus a short list of everyday brands.
export const CATALOGUE: CatalogueItem[] = (() => {
  const seen = new Set<string>();
  return [...(common as { items: CatalogueItem[] }).items, ...(catalogue as { items: CatalogueItem[] }).items].filter((c) => {
    const k = medicineKey(c.name);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
})();

const byKey = new Map(CATALOGUE.map((c) => [medicineKey(c.name), c]));

/** Rough sound-alike key: "Wellgut" and "VELGUT" end up close. */
function soundKey(s: string): string {
  return medicineKey(s)
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/[ck]/g, "k")
    .replace(/z/g, "s")
    .replace(/(.)\1+/g, "$1")
    .replace(/[aeiou]/g, "");
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return 1 - distance(a, b) / Math.max(a.length, b.length);
}

export function findMedicine(heard: string): { item: CatalogueItem; match: "exact" | "close" } | null {
  const key = medicineKey(heard);
  if (!key) return null;
  const exact = byKey.get(key);
  if (exact) return { item: exact, match: "exact" };

  let best: CatalogueItem | null = null;
  let bestScore = 0;
  const sk = soundKey(heard);
  for (const c of CATALOGUE) {
    const ck = medicineKey(c.name);
    // Compare against the brand word too, so "Dolo" finds "DOLO 650".
    const brand = ck.replace(/\d.*$/, "");
    const score = Math.max(
      similarity(key, ck),
      brand.length >= 4 ? similarity(key.replace(/\d.*$/, ""), brand) * 0.97 : 0,
      similarity(sk, soundKey(c.name)) * 0.95,
    );
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best && bestScore >= 0.8 ? { item: best, match: "close" } : null;
}

export function checkMedicines(meds: Medicine[]): Medicine[] {
  return meds.map((m) => {
    if (m.catalogueMatch) return m; // already checked in an earlier draft
    const hit = findMedicine(m.name);
    if (!hit) return { ...m, heard: m.name, catalogueMatch: "none" };
    return {
      ...m,
      heard: m.name,
      name: hit.item.name,
      // The catalogue name carries the strength ("DOLO 650"); a misheard one ("651 mg") must not ride along.
      strength: /\d/.test(hit.item.name) ? undefined : m.strength,
      form: m.form || hit.item.form,
      composition: hit.item.composition,
      catalogueMatch: hit.match,
    };
  });
}

/** The compact list sent to the model as "the doctor's usual medicines". */
export function catalogueForPrompt(): string {
  return CATALOGUE.map((c) => c.name).join("; ");
}

const GENERIC = /\b(medication|medications|medicine|medicines|tablets?|drugs?|pills?|treatment)\b/i;

/**
 * Tidy a draft's medicines in plain code:
 * - a row with no real drug name ("BP medication", from "continue your BP tablets")
 *   becomes an advice line, never a row on the prescription;
 * - a molecule row ("Metformin 500") folds into the brand row with that molecule ("GLYCOMET 500").
 */
export function tidyMedicines(meds: Medicine[]): { medicines: Medicine[]; advice: string[] } {
  const advice: string[] = [];
  const named = meds.filter((m) => {
    if (m.catalogueMatch === "none" && GENERIC.test(m.name) && !/\d/.test(m.name)) {
      advice.push(`Continue ${m.name.replace(/^continue\s+/i, "")}`);
      return false;
    }
    return true;
  });
  const molecule = (m: Medicine) => (m.heard || m.name).toLowerCase().replace(/\b(tab(let)?|cap(sule)?|syp|syrup|inj(ection)?)\b\.?/g, "").replace(/[^a-z]/g, " ").trim().split(/\s+/)[0] || "";
  const medicines = named.filter((m) => {
    if (m.catalogueMatch !== "none") return true;
    const word = molecule(m);
    if (word.length < 4) return true;
    return !named.some((o) => o !== m && o.catalogueMatch !== "none" && (o.composition || "").toLowerCase().includes(word));
  });
  return { medicines, advice };
}

/** Suggestions while the doctor types a medicine: brand starts with the text first, then brand or composition contains it. */
export function searchCatalogue(query: string, limit = 8): CatalogueItem[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (q.length < 2) return [];
  const brand = (c: CatalogueItem) => c.name.toLowerCase().replace(/^(tablet|capsule|syrup|suspension|injection|drops?|cream|gel|ointment|spray|tab|cap|syp|inj)\s+/, "");
  const starts: CatalogueItem[] = [];
  const contains: CatalogueItem[] = [];
  const byComposition: CatalogueItem[] = [];
  for (const c of CATALOGUE) {
    const b = brand(c);
    if (b.startsWith(q)) starts.push(c);
    else if (b.includes(q)) contains.push(c);
    else if ((c.composition || "").toLowerCase().includes(q)) byComposition.push(c);
  }
  return [...starts, ...contains, ...byComposition].slice(0, limit);
}
