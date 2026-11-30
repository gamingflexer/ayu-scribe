# ayu-scribe

@AGENTS.md

## Hackathon-only (until 3 Dec 2026)

- The "Try the demo" mode calls a hosted demo API with `AYU_DEMO_KEY` (server env only, never in the browser or the repo). It has one small shared budget and closes by itself on 4 Dec 2026.
- **After 3 Dec 2026:** remove `AYU_DEMO_KEY` from Vercel, have the hosted demo routes deleted on the API side, and leave "Use my own keys" as the only mode. The steps are in `todos.md`.
- Nothing added for the hackathon may outlive it: no keys, no routes, no scheduled jobs.

## Rules for this repo

- The repo is public. Never commit keys, `.env*` (except `.env.example`), patient data, prod figures, costs or internal URLs beyond the public demo API.
- Do not add GitHub topics, SEO keywords or hashtags. The repo should not be easy to search for.
- The app must start with `docker compose up` and show its main screen with no keys. A feature without its key shows "key not set".
- pnpm only (never npm or npx).
