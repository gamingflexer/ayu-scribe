"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PauseRecorder, type Chunk } from "@/lib/recorder";
import { emptyNote, hasContent, mergeDraft, toNote, type Note } from "@/lib/note";
import { checkMedicines, CATALOGUE } from "@/lib/medicines";
import { renderPrescription } from "@/lib/pdf";

type Mode = "demo" | "own";
interface Keys {
  sarvam: string;
  gemini: string;
}
interface DemoStatus {
  configured: boolean;
  open: boolean;
  left_rupees?: number;
  budget_rupees?: number;
  reason?: string;
}
type Phase = "idle" | "recording" | "finishing" | "done";

/** POST and read JSON; one retry on a network error or a 5xx. Never throws on an empty body. */
async function postJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  let last = { ok: false, status: 0, data: { error: "Network error" } as Record<string, unknown> };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, init);
      const text = await res.text();
      let data: Record<string, unknown>;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: `Server error (${res.status})` };
      }
      if (!res.ok && !data.error) data.error = `Server error (${res.status})`;
      last = { ok: res.ok, status: res.status, data };
      if (res.ok || res.status < 500) return last;
    } catch {
      /* network error: retry once */
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return last;
}

const DRAFT_MIN_NEW_WORDS = 12;
const DRAFT_MIN_GAP_MS = 20000;
const STORE = "ayu-scribe:settings";

function load(): { mode?: Mode; keys?: Keys } {
  try {
    return JSON.parse(localStorage.getItem(STORE) || "{}");
  } catch {
    return {};
  }
}
function save(v: { mode: Mode; keys: Keys }) {
  try {
    localStorage.setItem(STORE, JSON.stringify(v));
  } catch {
    /* private window: settings last for this visit only */
  }
}

export default function Scribe() {
  const [mode, setMode] = useState<Mode>("demo");
  const [keys, setKeys] = useState<Keys>({ sarvam: "", gemini: "" });
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [segments, setSegments] = useState<string[]>([]);
  const [note, setNote] = useState<Note>(emptyNote());
  const [pdfUrl, setPdfUrl] = useState<string>("");
  const [level, setLevel] = useState(0);
  const [silent, setSilent] = useState(false);
  const [error, setError] = useState("");
  const [stats, setStats] = useState({ chunks: 0, drafts: 0, lastDraftMs: 0 });
  const [drafting, setDrafting] = useState(false);

  const recorder = useRef<PauseRecorder | null>(null);
  const sampleRef = useRef<HTMLAudioElement | null>(null);
  const texts = useRef<string[]>([]);
  const pending = useRef<Set<Promise<void>>>(new Set());
  const noteRef = useRef<Note>(emptyNote());
  const draftState = useRef({ running: false, lastAt: 0, wordsAtLast: 0, again: false });
  const modeRef = useRef<Mode>("demo");
  const keysRef = useRef<Keys>({ sarvam: "", gemini: "" });

  useEffect(() => {
    // Settings live in this browser; read them after hydration so server and client HTML match.
    const s = load();
    /* eslint-disable react-hooks/set-state-in-effect */
    if (s.mode) setMode(s.mode);
    if (s.keys) setKeys(s.keys);
    if (!s.mode) setShowSettings(true); // first visit: ask how to run it
    fetch("/api/demo")
      .then((r) => r.json())
      .then(setDemo)
      .catch(() => setDemo({ configured: false, open: false, reason: "Demo API unreachable" }));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => {
    modeRef.current = mode;
    keysRef.current = keys;
  }, [mode, keys]);

  const missing =
    mode === "own"
      ? [!keys.sarvam && "Sarvam key not set", !keys.gemini && "Gemini key not set"].filter(Boolean).join(" · ")
      : !demo
        ? ""
        : !demo.configured
          ? "Demo key not set on this server"
          : !demo.open
            ? demo.reason || "The demo budget is used up"
            : "";

  const headers = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "x-mode": modeRef.current };
    if (modeRef.current === "own") {
      h["x-sarvam-key"] = keysRef.current.sarvam;
      h["x-gemini-key"] = keysRef.current.gemini;
    }
    return h;
  }, []);

  const noteBudget = (data: { left_rupees?: unknown; open?: unknown }) => {
    if (typeof data.left_rupees === "number")
      setDemo((d) => (d ? { ...d, left_rupees: data.left_rupees as number, open: typeof data.open === "boolean" ? data.open : d.open } : d));
  };

  const renderPdf = useCallback(async (n: Note, live: boolean) => {
    const bytes = await renderPrescription(n, { date: new Date(), live });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
    setPdfUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return url;
    });
  }, []);

  useEffect(() => {
    // The blank prescription, shown before anything is said.
    let alive = true;
    renderPrescription(emptyNote(), { date: new Date(), live: false }).then((bytes) => {
      if (alive) setPdfUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" })));
    });
    return () => {
      alive = false;
    };
  }, []);

  const transcriptText = () => texts.current.filter(Boolean).join(" ");
  const wordCount = (s: string) => (s.match(/\S+/g) || []).length;

  const runDraft = useCallback(
    async (final: boolean) => {
      const ds = draftState.current;
      if (ds.running) {
        ds.again = ds.again || final;
        return;
      }
      const transcript = transcriptText();
      if (!transcript) return;
      ds.running = true;
      setDrafting(true);
      const t0 = performance.now();
      try {
        const { ok, data } = await postJson("/api/draft", {
          method: "POST",
          headers: { ...headers(), "content-type": "application/json" },
          body: JSON.stringify({ transcript, final }),
        });
        noteBudget(data);
        if (!ok) throw new Error(String(data.error));
        const draft = toNote(data.note);
        draft.medicines = checkMedicines(draft.medicines);
        const merged = mergeDraft(noteRef.current, draft);
        noteRef.current = merged;
        setNote(merged);
        await renderPdf(merged, !final);
        ds.lastAt = Date.now();
        ds.wordsAtLast = wordCount(transcript);
        setStats((s) => ({ ...s, drafts: s.drafts + 1, lastDraftMs: Math.round(performance.now() - t0) }));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        ds.running = false;
        setDrafting(false);
        if (ds.again) {
          ds.again = false;
          runDraft(true);
        }
      }
    },
    [headers, renderPdf],
  );

  const maybeDraft = useCallback(() => {
    const ds = draftState.current;
    const words = wordCount(transcriptText());
    if (words - ds.wordsAtLast >= DRAFT_MIN_NEW_WORDS && Date.now() - ds.lastAt >= DRAFT_MIN_GAP_MS) runDraft(false);
  }, [runDraft]);

  const onChunk = useCallback(
    (chunk: Chunk) => {
      setStats((s) => ({ ...s, chunks: s.chunks + 1 }));
      const job = (async () => {
        const form = new FormData();
        form.append("audio", chunk.wav, `chunk_${chunk.index}.wav`);
        try {
          const { ok, data } = await postJson("/api/transcribe", { method: "POST", headers: headers(), body: form });
          noteBudget(data);
          if (!ok) throw new Error(String(data.error));
          texts.current[chunk.index] = String(data.text || "");
          setSegments([...texts.current]);
          maybeDraft();
        } catch (e) {
          texts.current[chunk.index] = "";
          setError(e instanceof Error ? e.message : String(e));
        }
      })();
      pending.current.add(job);
      job.finally(() => pending.current.delete(job));
    },
    [headers, maybeDraft],
  );

  const reset = () => {
    texts.current = [];
    noteRef.current = emptyNote();
    draftState.current = { running: false, lastAt: Date.now(), wordsAtLast: 0, again: false };
    setSegments([]);
    setNote(emptyNote());
    setStats({ chunks: 0, drafts: 0, lastDraftMs: 0 });
    setError("");
    renderPdf(emptyNote(), true);
  };

  const start = async (useSample = false) => {
    if (missing) {
      setShowSettings(true);
      return;
    }
    reset();
    const rec = new PauseRecorder({
      onChunk,
      onLevel: (db, speaking) => setLevel(speaking ? Math.min(1, Math.max(0, (db + 60) / 50)) : Math.max(0, (db + 60) / 120)),
      onSilentTooLong: setSilent,
    });
    recorder.current = rec;
    try {
      let sample: HTMLAudioElement | undefined;
      if (useSample) {
        sample = new Audio("/sample-consult.wav");
        sample.crossOrigin = "anonymous";
        sampleRef.current = sample;
        sample.addEventListener("ended", () => stop(), { once: true });
      }
      await rec.start(sample);
      setPhase("recording");
    } catch (e) {
      setError(e instanceof Error && e.name === "NotAllowedError" ? "Microphone permission was denied" : String(e));
      setPhase("idle");
    }
  };

  const stop = async () => {
    const rec = recorder.current;
    if (!rec) return;
    recorder.current = null;
    sampleRef.current?.pause();
    setPhase("finishing");
    setSilent(false);
    setLevel(0);
    await rec.stop();
    await Promise.allSettled([...pending.current]);
    await runDraft(true);
    // A draft that was already running when Stop came has queued the final one; wait for it.
    while (draftState.current.running) await new Promise((r) => setTimeout(r, 200));
    setPhase("done");
  };

  const download = () => {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = `prescription-${new Date().toISOString().slice(0, 10)}.pdf`;
    a.click();
  };

  const transcript = segments.filter(Boolean);
  const recording = phase === "recording";

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--ink)]">
      <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--accent)] text-sm font-bold text-white">A</span>
          <div>
            <h1 className="text-base font-semibold leading-tight">Ayu Scribe</h1>
            <p className="text-xs text-[var(--muted)]">Ambient prescription, filled while you talk</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-full border border-[var(--line)] px-2.5 py-1" data-testid="mode-badge">
            {mode === "demo"
              ? `Demo${typeof demo?.left_rupees === "number" ? ` · ₹${demo.left_rupees.toFixed(2)} left` : ""}`
              : "Your keys"}
          </span>
          <button
            onClick={() => setShowSettings(true)}
            disabled={phase === "recording" || phase === "finishing"}
            className="rounded-full border border-[var(--line)] px-3 py-1 hover:bg-[var(--soft)] disabled:opacity-50"
          >
            Keys
          </button>
        </div>
      </header>

      <main className="grid flex-1 grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(320px,2fr)_3fr]">
        <section className="flex min-h-0 flex-col gap-4">
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
            <p className="text-sm text-[var(--muted)]">
              Press Start and talk through a consultation in any mix of Marathi, Hindi, English or Kannada. Ayu cuts the
              audio at natural pauses, transcribes each piece, and fills the prescription on the right as you go. Press Stop
              for the final pass.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {recording ? (
                <button onClick={stop} className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700" data-testid="stop">
                  Stop
                </button>
              ) : (
                <button
                  onClick={() => start(false)}
                  disabled={phase === "finishing"}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
                  data-testid="start"
                >
                  {phase === "finishing" ? "Finishing…" : "Start transcribing"}
                </button>
              )}
              {!recording && phase !== "finishing" && (
                <button
                  onClick={() => start(true)}
                  className="rounded-xl border border-[var(--line)] px-4 py-2.5 text-sm hover:bg-[var(--soft)]"
                  data-testid="sample"
                >
                  Play a sample consult
                </button>
              )}
            </div>
            {missing && (
              <p className="mt-3 rounded-lg bg-[var(--warn-bg)] px-3 py-2 text-sm text-[var(--warn)]" data-testid="key-missing">
                {missing}. <button className="underline" onClick={() => setShowSettings(true)}>Set keys</button>
              </p>
            )}
            {recording && (
              <div className="mt-4">
                <div className="h-2 overflow-hidden rounded-full bg-[var(--soft)]">
                  <div className="h-full bg-[var(--accent)] transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
                </div>
                {silent && <p className="mt-2 text-sm text-[var(--warn)]">Ayu can&apos;t hear you. Check the microphone.</p>}
              </div>
            )}
            {error && (
              <p className="mt-3 rounded-lg bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err)]" data-testid="error">
                {error}
              </p>
            )}
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs text-[var(--muted)]">
              <div className="rounded-lg bg-[var(--soft)] py-2">
                <dt>Chunks</dt>
                <dd className="text-base font-semibold text-[var(--ink)]" data-testid="chunks">{stats.chunks}</dd>
              </div>
              <div className="rounded-lg bg-[var(--soft)] py-2">
                <dt>Drafts</dt>
                <dd className="text-base font-semibold text-[var(--ink)]" data-testid="drafts">{stats.drafts}</dd>
              </div>
              <div className="rounded-lg bg-[var(--soft)] py-2">
                <dt>Last draft</dt>
                <dd className="text-base font-semibold text-[var(--ink)]">{stats.lastDraftMs ? `${(stats.lastDraftMs / 1000).toFixed(1)} s` : "–"}</dd>
              </div>
            </dl>
          </div>

          <div className="flex min-h-[200px] flex-1 flex-col rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Live transcript</h2>
              {drafting && <span className="text-xs text-[var(--accent)]">Drafting…</span>}
              {phase === "done" && <span className="text-xs text-[var(--muted)]">Final pass done</span>}
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto text-sm leading-relaxed" data-testid="transcript">
              {transcript.length ? (
                transcript.map((t, i) => <p key={i}>{t}</p>)
              ) : (
                <p className="text-[var(--muted)]">The transcript appears here, a few seconds behind the speech.</p>
              )}
            </div>
            {note.otherPeople.length > 0 && (
              <div className="mt-3 rounded-lg bg-[var(--soft)] p-3 text-xs">
                <p className="font-semibold">Others in the room (kept off this prescription)</p>
                {note.otherPeople.map((o, i) => (
                  <p key={i}>{o}</p>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="flex min-h-[70vh] flex-col rounded-2xl border border-[var(--line)] bg-[var(--card)] p-3">
          <div className="mb-2 flex items-center justify-between px-2">
            <h2 className="text-sm font-semibold">Prescription {phase === "recording" ? "(live draft)" : ""}</h2>
            <div className="flex items-center gap-3 text-xs text-[var(--muted)]">
              <span data-testid="med-count">
                {note.medicines.length} medicine{note.medicines.length === 1 ? "" : "s"}
              </span>
              <button onClick={download} disabled={!hasContent(note)} className="rounded-full border border-[var(--line)] px-3 py-1 hover:bg-[var(--soft)] disabled:opacity-40">
                Download PDF
              </button>
            </div>
          </div>
          {pdfUrl ? (
            <iframe title="Prescription PDF" src={`${pdfUrl}#toolbar=0&navpanes=0&view=FitH`} className="h-full min-h-[65vh] w-full flex-1 rounded-xl border border-[var(--line)] bg-white" data-testid="pdf" />
          ) : (
            <div className="grid flex-1 place-items-center text-sm text-[var(--muted)]">Preparing…</div>
          )}
        </section>
      </main>

      <footer className="px-6 pb-4 text-xs text-[var(--muted)]">
        Demo only. Use test conversations, not real patient data. {CATALOGUE.length} medicines in the demo catalogue.
      </footer>

      {showSettings && (
        <Settings
          mode={mode}
          keys={keys}
          demo={demo}
          onClose={() => setShowSettings(false)}
          onSave={(m, k) => {
            setMode(m);
            setKeys(k);
            save({ mode: m, keys: k });
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}

function Settings(props: {
  mode: Mode;
  keys: Keys;
  demo: DemoStatus | null;
  onClose: () => void;
  onSave: (m: Mode, k: Keys) => void;
}) {
  const [mode, setMode] = useState<Mode>(props.mode);
  const [keys, setKeys] = useState<Keys>(props.keys);
  const demoNote = !props.demo
    ? "Checking…"
    : !props.demo.configured
      ? "Not available here: demo key not set on this server."
      : props.demo.open
        ? `Runs on Ayu's hosted models. Shared budget: ₹${(props.demo.left_rupees ?? 0).toFixed(2)} of ₹${props.demo.budget_rupees ?? 20} left.`
        : props.demo.reason || "The demo budget is used up.";
  return (
    <div className="fixed inset-0 z-10 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="How should Ayu Scribe run?">
      <div className="w-full max-w-md rounded-2xl bg-[var(--card)] p-5 shadow-xl">
        <h2 className="text-lg font-semibold">How should it run?</h2>
        <div className="mt-4 space-y-3">
          <label className={`block cursor-pointer rounded-xl border p-4 ${mode === "demo" ? "border-[var(--accent)]" : "border-[var(--line)]"}`}>
            <div className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "demo"} onChange={() => setMode("demo")} data-testid="mode-demo" />
              <span className="font-medium">Try the demo</span>
            </div>
            <p className="mt-1 text-sm text-[var(--muted)]">{demoNote}</p>
          </label>
          <label className={`block cursor-pointer rounded-xl border p-4 ${mode === "own" ? "border-[var(--accent)]" : "border-[var(--line)]"}`}>
            <div className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "own"} onChange={() => setMode("own")} data-testid="mode-own" />
              <span className="font-medium">Use my own keys</span>
            </div>
            <p className="mt-1 text-sm text-[var(--muted)]">Kept in this browser only and sent with each request. Never stored on a server.</p>
            {mode === "own" && (
              <div className="mt-3 space-y-2">
                <input
                  type="password"
                  placeholder="Sarvam API key"
                  value={keys.sarvam}
                  onChange={(e) => setKeys({ ...keys, sarvam: e.target.value.trim() })}
                  className="w-full rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-sm"
                  autoComplete="off"
                  data-testid="sarvam-key"
                />
                <input
                  type="password"
                  placeholder="Gemini API key"
                  value={keys.gemini}
                  onChange={(e) => setKeys({ ...keys, gemini: e.target.value.trim() })}
                  className="w-full rounded-lg border border-[var(--line)] bg-transparent px-3 py-2 text-sm"
                  autoComplete="off"
                  data-testid="gemini-key"
                />
              </div>
            )}
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={props.onClose} className="rounded-lg px-4 py-2 text-sm hover:bg-[var(--soft)]">
            Cancel
          </button>
          <button onClick={() => props.onSave(mode, keys)} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white" data-testid="save-settings">
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
