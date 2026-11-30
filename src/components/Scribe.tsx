"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PauseRecorder, type Chunk } from "@/lib/recorder";
import {
  AlertTriangle,
  AudioLines,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  PlayCircle,
  Printer,
  Settings2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { emptyNote, fillSummary, hasContent, medicineKey, mergeDraft, toNote, type Note, type PadField } from "@/lib/note";
import Pad from "./Pad";
import { toast, Toaster } from "sonner";
import { CLINIC } from "@/lib/clinic";
import { checkMedicines, CATALOGUE, tidyMedicines } from "@/lib/medicines";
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
  const [today, setToday] = useState("");
  const [lastFill, setLastFill] = useState("");

  const recorder = useRef<PauseRecorder | null>(null);
  const sampleRef = useRef<HTMLAudioElement | null>(null);
  const texts = useRef<string[]>([]);
  const pending = useRef<Set<Promise<void>>>(new Set());
  const noteRef = useRef<Note>(emptyNote());
  const typed = useRef<Set<PadField>>(new Set());
  const removed = useRef<Set<string>>(new Set());
  const draftState = useRef({ running: false, lastAt: 0, wordsAtLast: 0, again: false });
  const modeRef = useRef<Mode>("demo");
  const keysRef = useRef<Keys>({ sarvam: "", gemini: "" });

  useEffect(() => {
    // Settings live in this browser; read them after hydration so server and client HTML match.
    const s = load();
    /* eslint-disable react-hooks/set-state-in-effect */
    setToday(new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }));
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
      toast.loading(final ? "Final pass · writing the prescription" : "Writing the prescription draft…", { id: "draft" });
      try {
        const { ok, data } = await postJson("/api/draft", {
          method: "POST",
          headers: { ...headers(), "content-type": "application/json" },
          body: JSON.stringify({ transcript, final }),
        });
        noteBudget(data);
        if (!ok) throw new Error(String(data.error));
        const draft = toNote(data.note);
        const tidy = tidyMedicines(checkMedicines(draft.medicines));
        draft.medicines = tidy.medicines;
        draft.advice = [...draft.advice, ...tidy.advice.filter((a) => !draft.advice.some((x) => x.toLowerCase() === a.toLowerCase()))];
        draft.medicines = draft.medicines.filter((m) => !removed.current.has(medicineKey(m.name)));
        const merged = mergeDraft(noteRef.current, draft, typed.current);
        const summary = fillSummary(noteRef.current, merged);
        if (summary) setLastFill(summary);
        toast.success(summary || (final ? "Prescription ready" : "Draft checked · nothing new"), { id: "draft", duration: 2500 });
        noteRef.current = merged;
        setNote(merged);
        await renderPdf(merged, !final);
        ds.lastAt = Date.now();
        ds.wordsAtLast = wordCount(transcript);
        setStats((s) => ({ ...s, drafts: s.drafts + 1, lastDraftMs: Math.round(performance.now() - t0) }));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        toast.error("The draft failed; it will try again at the next pause", { id: "draft" });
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
      const tid = `stt-${chunk.index}`;
      toast.loading("Processing audio · transcript incoming", { id: tid, description: `${Math.round(chunk.durationMs / 1000)} s piece, cut at a ${chunk.cutReason === "pause" ? "pause" : "long stretch"}` });
      const job = (async () => {
        const form = new FormData();
        form.append("audio", chunk.wav, `chunk_${chunk.index}.wav`);
        try {
          const { ok, data } = await postJson("/api/transcribe", { method: "POST", headers: headers(), body: form });
          noteBudget(data);
          if (!ok) throw new Error(String(data.error));
          texts.current[chunk.index] = String(data.text || "");
          const words = (String(data.text || "").match(/\S+/g) || []).length;
          toast.success(words ? `Transcript in · ${words} words` : "Nothing said in that piece", { id: tid, description: undefined, duration: 1800 });
          setSegments([...texts.current]);
          maybeDraft();
        } catch (e) {
          texts.current[chunk.index] = "";
          setError(e instanceof Error ? e.message : String(e));
          toast.error("That piece could not be transcribed", { id: tid, description: undefined });
        }
      })();
      pending.current.add(job);
      job.finally(() => pending.current.delete(job));
    },
    [headers, maybeDraft],
  );


  // The doctor's own edits: a typed field is never changed by a later draft, a removed medicine never comes back.
  const editNote = (field: PadField, value: string) => {
    typed.current.add(field);
    const n: Note = { ...noteRef.current, vitals: { ...noteRef.current.vitals } };
    const split = (v: string, sep: RegExp) => v.split(sep).map((x) => x.trim()).filter(Boolean);
    if (field.startsWith("vitals.")) n.vitals[field.slice(7) as keyof Note["vitals"]] = value.trim() || undefined;
    else if (field === "advice" || field === "findings") n[field] = split(value, /\n/);
    else if (field === "followUp" || field === "referredTo" || field === "notes") n[field] = value.trim() || undefined;
    else n[field as "complaints" | "diagnosis" | "history" | "familyHistory" | "tests"] = split(value, /[,;\n]/);
    noteRef.current = n;
    setNote(n);
    renderPdf(n, phase === "recording");
  };
  const addMedicine = (item: { name: string; form?: string; composition?: string }) => {
    const key = medicineKey(item.name);
    removed.current.delete(key);
    if (noteRef.current.medicines.some((m) => medicineKey(m.name) === key)) return;
    const row: Note["medicines"][number] = { name: item.name, form: item.form, composition: item.composition, catalogueMatch: "exact", source: "typed" };
    const n = { ...noteRef.current, medicines: [...noteRef.current.medicines, row] };
    noteRef.current = n;
    setNote(n);
    renderPdf(n, phase === "recording");
  };
  const editMedicine = (index: number, patch: Partial<Note["medicines"][number]>) => {
    const medicines = noteRef.current.medicines.map((m, i) => (i === index ? { ...m, ...patch, source: "typed" as const } : m));
    const n = { ...noteRef.current, medicines };
    noteRef.current = n;
    setNote(n);
    renderPdf(n, phase === "recording");
  };
  const removeMedicine = (index: number) => {
    const m = noteRef.current.medicines[index];
    if (!m) return;
    removed.current.add(medicineKey(m.name));
    const n = { ...noteRef.current, medicines: noteRef.current.medicines.filter((_, i) => i !== index) };
    noteRef.current = n;
    setNote(n);
    renderPdf(n, phase === "recording");
  };

  const reset = () => {
    typed.current = new Set();
    removed.current = new Set();
    setLastFill("");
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
        sample = new Audio("/sample-consult.m4a");
        sample.crossOrigin = "anonymous";
        sampleRef.current = sample;
        sample.addEventListener("ended", () => stop(), { once: true });
      }
      await rec.start(sample);
      setPhase("recording");
      toast(useSample ? "Playing the sample consult" : "Listening", { description: "Ayu cuts the audio at each pause and fills the pad as you talk." });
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

  const printPdf = () => {
    const frame = document.querySelector<HTMLIFrameElement>('[data-testid="pdf"]');
    try {
      frame?.contentWindow?.print();
    } catch {
      if (pdfUrl) window.open(pdfUrl, "_blank");
    }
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
  const busy = recording || phase === "finishing";
  const fillLead = recording ? "Filling as you talk…" : phase === "finishing" ? "Final pass…" : phase === "done" ? "Filled from the recording" : "Ready";
  const fillText =
    phase === "idle"
      ? "Press Start and talk. Ayu fills this pad at each pause."
      : lastFill || `${stats.chunks} piece${stats.chunks === 1 ? "" : "s"} heard · listening for the first details`

  return (
    <div className="flex h-dvh flex-col bg-offwhite text-charcoal">
      <Toaster position="bottom-right" richColors closeButton toastOptions={{ style: { fontFamily: "var(--font-inter)", letterSpacing: "-0.02em" } }} />
      {/* Clinic bar: the sample clinic's logo and the signed-in doctor. */}
      <div className="flex items-center gap-3 border-b border-line bg-white px-4 py-2">
        <span className="grid size-8 place-items-center rounded-full bg-coral text-white" aria-hidden>
          <Plus size={18} strokeWidth={3} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-shortnote font-semibold">{CLINIC.name}</p>
          <p className="truncate text-body text-charcoal/50">{CLINIC.tagline}</p>
        </div>
        <span className="ml-1 hidden rounded-full bg-amber-light px-2 py-0.5 text-body font-semibold text-amber-dark sm:inline">Sample clinic</span>
        <div className="ml-auto flex items-center gap-2">
          <div className="hidden text-right sm:block">
            <p className="text-description font-semibold">{CLINIC.doctor}</p>
            <p className="text-body text-charcoal/50">{CLINIC.degrees}</p>
          </div>
          <span className="grid size-8 place-items-center rounded-full bg-blue-light text-description font-semibold text-charcoal">{CLINIC.initials}</span>
        </div>
      </div>
      {/* Header: title, the one next step, keys and download. */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-white px-4 py-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-gray/70 px-3 py-1.5 text-shortnote font-semibold text-charcoal">
          <FileText size={15} /> Prescription
          <span className="font-medium text-charcoal/50">· draft</span>
        </span>
        <div className="min-w-0">
          <p className="truncate text-headline font-semibold">
            {note.patient.name || "Walk-in patient"}
            {(note.patient.age || note.patient.sex) && <span className="font-medium text-charcoal/50"> · {[note.patient.age, note.patient.sex].filter(Boolean).join(" ")}</span>}
          </p>
          <p className="text-body text-charcoal/50">{CLINIC.patientId} · {today}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray/70 px-3 py-1.5 text-description font-semibold text-charcoal/70" data-testid="mode-badge">
            {mode === "demo" ? <Sparkles size={13} /> : <KeyRound size={13} />}
            {mode === "demo"
              ? `Demo${typeof demo?.left_rupees === "number" ? ` · ₹${demo.left_rupees.toFixed(2)} left` : ""}`
              : "Your keys"}
          </span>
          <button
            onClick={() => setShowSettings(true)}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-shortnote font-semibold text-charcoal/60 hover:bg-gray/60 disabled:opacity-40"
          >
            <Settings2 size={15} /> Keys
          </button>
          <button
            onClick={download}
            disabled={!hasContent(note)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-shortnote font-semibold text-charcoal ring-1 ring-charcoal/15 hover:bg-offwhite disabled:opacity-40"
          >
            <Download size={15} /> PDF
          </button>
          {!recording && phase !== "finishing" && (
            <button
              onClick={() => start(true)}
              className="inline-flex items-center gap-1.5 rounded-[32px] bg-white px-4 py-2 text-shortnote font-semibold text-charcoal ring-1 ring-charcoal/15 hover:bg-offwhite"
              data-testid="sample"
            >
              <PlayCircle size={16} /> Sample consult
            </button>
          )}
          {recording ? (
            <button onClick={stop} className="inline-flex items-center gap-1.5 rounded-[32px] bg-charcoal px-4 py-2 text-shortnote font-semibold text-white hover:opacity-90" data-testid="stop">
              <Square size={14} fill="currentColor" /> Stop
            </button>
          ) : (
            <button
              onClick={() => start(false)}
              disabled={phase === "finishing"}
              className="inline-flex items-center gap-1.5 rounded-[32px] bg-coral px-4 py-2 text-shortnote font-semibold text-white hover:opacity-90 disabled:opacity-60"
              data-testid="start"
            >
              {phase === "finishing" ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} />}
              {phase === "finishing" ? "Finishing…" : "Start transcribing"}
            </button>
          )}
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:overflow-hidden">
        {/* Left: the software, the prescription pad. */}
        <section className="min-h-0 p-4 md:overflow-y-auto" aria-label="Prescription editor">
          <div className="flex flex-col gap-3 pb-6">
            <div className="flex min-h-10 items-center gap-2 rounded-[16px] bg-white py-1.5 pl-3 pr-2" role="status" data-testid="rx-fill-strip">
              <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${recording ? "bg-coral motion-safe:animate-pulse" : "bg-charcoal/30"}`} />
              <p
                className="min-w-0 flex-1 truncate text-description font-semibold tracking-[-0.03em] text-charcoal"
                title={`${stats.chunks} pieces heard · ${stats.drafts} drafts${stats.lastDraftMs ? ` · last draft ${(stats.lastDraftMs / 1000).toFixed(1)} s` : ""}`}
              >
                <span className="text-charcoal/50">{fillLead}</span> · {fillText}
              </p>
              {drafting && <Loader2 size={14} className="shrink-0 animate-spin text-charcoal/40" />}
              {phase === "done" && <span className="shrink-0 rounded-full bg-green-light px-2.5 py-1 text-description font-semibold text-green-dark">Final pass done</span>}
              <span className="sr-only">
                <span data-testid="chunks">{stats.chunks}</span>
                <span data-testid="drafts">{stats.drafts}</span>
              </span>
            </div>

            {recording && (
              <div className="flex items-center gap-3 rounded-[16px] bg-white px-3 py-2">
                <Mic size={14} className={silent ? "text-alert" : "text-charcoal/50"} />
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray/70">
                  <div className="h-full rounded-full bg-coral transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
                </div>
                {silent && <span className="text-description font-semibold text-alert">Ayu can&apos;t hear you</span>}
              </div>
            )}

            {missing && (
              <p className="flex items-center gap-2 rounded-[16px] bg-amber-light px-4 py-2.5 text-shortnote font-semibold text-amber-dark" data-testid="key-missing">
                <KeyRound size={15} className="shrink-0" />
                <span className="flex-1">{missing}.</span>
                <button className="underline" onClick={() => setShowSettings(true)}>
                  Set keys
                </button>
              </p>
            )}
            {error && (
              <p className="flex items-center gap-2 rounded-[16px] bg-pink px-4 py-2.5 text-shortnote font-semibold text-alert" data-testid="error">
                <AlertTriangle size={15} className="shrink-0" />
                <span className="flex-1">{error}</span>
                <button onClick={() => setError("")} aria-label="Dismiss" className="text-alert/60 hover:text-alert">
                  <X size={14} />
                </button>
              </p>
            )}

            <Pad note={note} onEdit={editNote} onRemoveMedicine={removeMedicine} onAddMedicine={addMedicine} onEditMedicine={editMedicine} onPrint={printPdf} onDownload={download} />

            <details className="rounded-[16px] bg-white px-4 py-3" open={transcript.length > 0}>
              <summary className="flex cursor-pointer items-center gap-2 text-shortnote font-semibold text-charcoal/70">
                <AudioLines size={15} /> Heard so far
                <span className="font-medium text-charcoal/40">· {transcript.length ? `${transcript.length} pieces` : "nothing yet"}</span>
              </summary>
              <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto text-description leading-relaxed text-charcoal/80" data-testid="transcript">
                {transcript.length ? transcript.map((t, i) => <p key={i}>{t}</p>) : <p className="text-charcoal/40">The transcript appears here, a few seconds behind the speech.</p>}
              </div>
            </details>

            <p className="px-1 text-body text-charcoal/40">
              Demo only. Use test conversations, not real patient data. {CATALOGUE.length} medicines in the demo catalogue.{" "}
              <span data-testid="med-count">{note.medicines.length} medicines</span> on this pad.
            </p>
          </div>
        </section>

        {/* Right: the patient's paper. */}
        <section className="flex min-h-[70vh] flex-col bg-paper p-3 md:min-h-0" aria-label="The patient's paper">
          <p className="mb-2 flex items-center gap-1.5 px-1 text-description font-semibold text-charcoal/50">
            <Printer size={14} /> The patient&apos;s paper {recording && <span className="text-coral">· updating</span>}
          </p>
          {pdfUrl ? (
            <iframe title="Prescription PDF" src={`${pdfUrl}#toolbar=0&navpanes=0&view=FitH`} className="min-h-[60vh] w-full flex-1 rounded-[12px] bg-white shadow-sm" data-testid="pdf" />
          ) : (
            <div className="grid flex-1 place-items-center text-shortnote text-charcoal/40">Preparing…</div>
          )}
        </section>
      </main>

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
      <div className="w-full max-w-md rounded-[20px] bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold">How should it run?</h2>
        <div className="mt-4 space-y-3">
          <label className={`block cursor-pointer rounded-[16px] border p-4 ${mode === "demo" ? "border-coral" : "border-line"}`}>
            <div className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "demo"} onChange={() => setMode("demo")} data-testid="mode-demo" />
              <span className="font-medium">Try the demo</span>
            </div>
            <p className="mt-1 text-sm text-charcoal/50">{demoNote}</p>
          </label>
          <label className={`block cursor-pointer rounded-[16px] border p-4 ${mode === "own" ? "border-coral" : "border-line"}`}>
            <div className="flex items-center gap-2">
              <input type="radio" name="mode" checked={mode === "own"} onChange={() => setMode("own")} data-testid="mode-own" />
              <span className="font-medium">Use my own keys</span>
            </div>
            <p className="mt-1 text-sm text-charcoal/50">Kept in this browser only and sent with each request. Never stored on a server.</p>
            {mode === "own" && (
              <div className="mt-3 space-y-2">
                <input
                  type="password"
                  placeholder="Sarvam API key"
                  value={keys.sarvam}
                  onChange={(e) => setKeys({ ...keys, sarvam: e.target.value.trim() })}
                  className="w-full rounded-[12px] bg-gray/70 px-3 py-2 text-shortnote font-semibold outline-none focus:bg-white focus:ring-1 focus:ring-charcoal/20"
                  autoComplete="off"
                  data-testid="sarvam-key"
                />
                <input
                  type="password"
                  placeholder="Gemini API key"
                  value={keys.gemini}
                  onChange={(e) => setKeys({ ...keys, gemini: e.target.value.trim() })}
                  className="w-full rounded-[12px] bg-gray/70 px-3 py-2 text-shortnote font-semibold outline-none focus:bg-white focus:ring-1 focus:ring-charcoal/20"
                  autoComplete="off"
                  data-testid="gemini-key"
                />
              </div>
            )}
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={props.onClose} className="rounded-[32px] px-4 py-2 text-shortnote font-semibold hover:bg-gray/60">
            Cancel
          </button>
          <button onClick={() => props.onSave(mode, keys)} className="rounded-[32px] bg-coral px-4 py-2 text-shortnote font-semibold text-white" data-testid="save-settings">
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
