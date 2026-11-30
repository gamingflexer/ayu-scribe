# To do (hackathon)

These items exist only for the hackathon.

- [ ] **After 3 Dec 2026: switch the hosted demo off.** It closes by itself on 4 Dec. After that:
  - remove `AYU_DEMO_KEY` from the Vercel project;
  - delete the demo routes on the hosted API side (tracked privately);
  - keep "Use my own keys" working, and change the "Try the demo" card to say the demo has ended.
- [ ] Refresh `src/data/medicines.json` once with `node --env-file=.env.local scripts/fetch-medicines.mjs`.
- [ ] Record the demo video.
