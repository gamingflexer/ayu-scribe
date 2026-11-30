# Ayu Scribe

An ambient scribe for busy outpatient clinics. Talk through a consultation, in any mix of Marathi, Hindi, English or Kannada, and the prescription fills itself while you talk.

**Live demo:** <https://flow.ayuapp.com>

The left side records and shows the live transcript. The right side is the prescription PDF, re-drawn every time a new draft lands. Press Stop and one final pass finishes the note. The doctor reviews it and signs; nothing is final before that.

## Run it

You need Docker. No keys are needed to start.

```bash
git clone https://github.com/gamingflexer/ayu-scribe.git
cd ayu-scribe
docker compose up
```

Open <http://localhost:3000>. The app asks how to run:

- **Use my own keys.** Paste a [Sarvam](https://dashboard.sarvam.ai) key (speech) and a [Gemini](https://aistudio.google.com/apikey) key (note). They stay in your browser and pass through the app server with each request. They are never stored. A missing key shows **"key not set"** and nothing breaks.
- **Try the demo.** Uses the hosted demo, with a small shared budget, until 3 Dec 2026. It works only where the server has `AYU_DEMO_KEY` set, as on the live demo. Elsewhere it shows "Demo key not set on this server".

No microphone? Press **Sample consult**. It plays a recorded mock consultation (about 4 minutes, acted, no real patient) through the same pipeline.

Without Docker, with Node 22 and pnpm:

```bash
pnpm install
pnpm dev
```

## How it works

![Architecture](docs/architecture.svg)

1. **Cut at pauses.** The browser records 16 kHz audio and cuts a chunk after about half a second of quiet: never before 5 s, never after 28 s. Pure silence is never sent.
2. **Transcribe each chunk** as it arrives, so the text is only a second or two behind the speech.
3. **Draft while talking.** Once 12 new words have come in and 20 s have passed since the last draft, the whole transcript so far becomes a structured note: complaints, history, vitals, findings, diagnosis, medicines, tests, advice and follow-up.
4. **Check medicines in plain code.** Each name is matched to the doctor's usual medicines by spelling and by sound ("Wellgut" finds VELGUT). A confident match fixes the spelling. Anything else is marked "verify name". The model never picks a drug by itself.
5. **Merge, add-only.** A later draft can update a row but never removes one, so a medicine heard early stays on the pad.
6. **Stop runs one final pass**, and the PDF is ready to download.

![Ambient timeline](docs/ambient-flow.svg)

### What the note keeps apart

- **Denied symptoms** ("no cough") go to history, never to complaints.
- **Someone else in the room** (a spouse, a parent) gets their own box, never this patient's prescription.
- **Medicines discussed** are kept apart from medicines prescribed.

## Measured

![Timings from one run of the sample consult](docs/timings.svg)

From one run of the 73-second sample consult in the browser (`e2e/scribe.e2e.mjs demo`). The first text showed 12.5 s after Play. The prescription was complete 3.5 s after the audio ended.

## Project layout

```
src/
  app/page.tsx            the screen
  app/api/transcribe      speech for one chunk
  app/api/draft           transcript so far -> note
  app/api/demo            is the hosted demo open?
  components/Scribe.tsx   recorder, live transcript, PDF panel
  lib/recorder.ts         pause cutting and WAV encoding
  lib/medicines.ts        catalogue matching
  lib/note.ts             note shape and the add-only merge
  lib/pdf.ts              the prescription PDF
  data/medicines.json     demo catalogue, 25-30 medicines per letter
e2e/scribe.e2e.mjs        browser test
```

## Tests

```bash
pnpm build && pnpm start          # http://localhost:3000
APP_URL=http://localhost:3000 node e2e/scribe.e2e.mjs nokeys
SARVAM_KEY=... GEMINI_KEY=... APP_URL=http://localhost:3000 node e2e/scribe.e2e.mjs own
```

The browser test needs a Chrome. Set `CDP_URL` to attach to one that is already running.

## Privacy

Consultation audio and notes are health data. Use test conversations only. This demo stores nothing on a server.

## License

Not decided yet. Until then, all rights reserved.
