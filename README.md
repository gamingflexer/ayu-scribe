# Ayu Scribe

An ambient clinical scribe for busy outpatient clinics in India.

Ayu Scribe listens to a doctor–patient consultation and turns it into a structured note and a draft prescription while the consult is still going. The doctor stays with the patient and only reviews and signs.

> **Status: early.** This repository holds the plan and, soon, a small app you can run. Some sections below describe the target and are marked *planned*.

## What it does

1. **Capture.** The browser records the consult and cuts the audio at natural pauses into short chunks.
2. **Transcribe.** Each chunk is sent to a speech-to-text model as it arrives, and the text shows up live on screen.
3. **Draft.** At pauses, and again at Stop, a language model pulls the clinical facts from the transcript so far: complaints, history, vitals, findings, diagnosis, medicines, tests, advice and follow-up.
4. **Check.** Medicine names are matched against a catalogue in plain code, so a misheard brand is corrected or flagged and never invented.
5. **Review.** The doctor edits the draft and saves it. Nothing is final until the doctor saves it.

### Design goals

- **Code-mixed speech.** Consults switch between Marathi, Hindi, English and Kannada, often in the same sentence.
- **Real clinic rooms.** Several people speak, phones ring, and there is fan or AC noise. Facts about someone else in the room must not land on this patient's note.
- **Medicine names first.** Each doctor uses a few hundred medicines again and again. That list is given to the system, and every medicine on the note links back to what was said.
- **Doctor in control.** Ayu fills empty fields and offers changes. It never overwrites what the doctor typed.

## Quick start *(planned)*

You need Docker. No API keys are needed to start.

```bash
git clone https://github.com/gamingflexer/ayu-scribe.git
cd ayu-scribe
docker compose up
```

Then open <http://localhost:8000>.

The app starts and shows its main screen without any keys. A feature that needs a key shows **"key not set"** instead of failing.

## Configuration *(planned)*

All keys are optional. Put them in a `.env` file next to `docker-compose.yml`.

| Variable | Used for | Without it |
|---|---|---|
| `SARVAM_API_KEY` | Speech-to-text for Indian languages | Transcription shows "key not set" |
| `GEMINI_API_KEY` | Drafting the note | Drafting shows "key not set" |

Never commit `.env`. It is listed in `.gitignore`.

## Stack *(planned)*

- **Backend:** Django, with Celery workers on Redis for the speech and drafting jobs, and Postgres for sessions, notes and the medicine catalogue.
- **Frontend:** a single web page that records, shows the live transcript and edits the draft note.
- **Live updates:** WebSockets.

## Project layout *(planned)*

```
ayu-scribe/
├── docker-compose.yml   # web, worker, redis, postgres
├── backend/             # Django app, Celery tasks
├── frontend/            # recorder + note editor
└── docs/                # design notes
```

## Privacy

Consult audio and notes are health data. This project is for development and demos. Use your own test recordings, not real patient data, unless you have the patient's consent and the right setup to store it.

## License

To be decided.
