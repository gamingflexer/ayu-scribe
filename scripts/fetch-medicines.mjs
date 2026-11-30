// Refreshes src/data/medicines.json (25-30 medicines per letter A-Z) from the
// hosted demo API. Needs AYU_DEMO_KEY in the environment.
//   AYU_DEMO_KEY=... node scripts/fetch-medicines.mjs
import { writeFileSync } from "node:fs";

const api = (process.env.AYU_DEMO_API || "https://api.ayuapp.com").replace(/\/$/, "");
const key = process.env.AYU_DEMO_KEY;
if (!key) {
  console.error("AYU_DEMO_KEY not set");
  process.exit(1);
}
const letters = {};
for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
  const res = await fetch(`${api}/hackathon/medicines?letter=${letter}`, { headers: { "X-Demo-Key": key } });
  if (!res.ok) {
    console.error(`${letter}: demo API answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    process.exit(1);
  }
  letters[letter] = (await res.json()).items;
}
const items = Object.keys(letters)
  .sort()
  .flatMap((l) => letters[l].map(({ name, form, composition }) => ({ name, form, composition })));
writeFileSync(
  new URL("../src/data/medicines.json", import.meta.url),
  JSON.stringify({ source: "demo catalogue, 25-30 per letter", items }, null, 1) + "\n",
);
const counts = Object.entries(letters).map(([l, v]) => `${l}:${v.length}`).join(" ");
console.log(`wrote ${items.length} medicines (${counts})`);
