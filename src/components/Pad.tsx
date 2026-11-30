"use client";

// The prescription pad, laid out like the Ayu doctor dashboard's Prescription tab:
// vitals row, symptoms, diagnosis, history, the medicines table, then tests,
// follow-up, advice, referred to and notes. Ayu fills it while the doctor talks;
// anything the doctor types stays as typed.

import { useState } from "react";
import { AlertTriangle, Check, Download, Printer, Users, X } from "lucide-react";
import type { Medicine, Note, PadField, Vitals } from "@/lib/note";

type ListField = "complaints" | "diagnosis" | "history" | "familyHistory" | "tests" | "advice" | "findings";
type TextField = "followUp" | "referredTo" | "notes";

export interface PadProps {
  note: Note;
  onEdit: (field: PadField, value: string) => void;
  onRemoveMedicine: (index: number) => void;
  onPrint: () => void;
  onDownload: () => void;
}

const VITALS: { key: keyof Vitals; label: string; unit: string }[] = [
  { key: "pulse", label: "Pulse", unit: "bpm" },
  { key: "bp", label: "BP", unit: "mmHg" },
  { key: "spo2", label: "SpO2", unit: "%" },
  { key: "temperature", label: "Temp", unit: "°F" },
  { key: "weight", label: "Weight", unit: "kg" },
  { key: "height", label: "Height", unit: "cm" },
];
// Not on the dashboard's default row; shown once Ayu hears it.
const EXTRA_VITALS: { key: keyof Vitals; label: string; unit: string }[] = [{ key: "sugar", label: "Sugar", unit: "mg/dL" }];

const FOLLOW_UP_CHIPS = ["3 days", "1 week", "2 weeks", "1 month"];

const boxClass =
  "w-full resize-none rounded-[12px] bg-gray/70 px-3 py-2 text-shortnote font-semibold tracking-[-0.05em] text-charcoal outline-none placeholder:font-medium placeholder:text-charcoal/35 focus:bg-white focus:ring-1 focus:ring-charcoal/20";

export function joinList(field: ListField, items: string[]): string {
  return items.join(field === "advice" || field === "findings" ? "\n" : ", ");
}

/** A box that shows what Ayu filled, and becomes the doctor's own text once he types in it. */
function Box({
  value,
  placeholder,
  rows = 1,
  label,
  onCommit,
}: {
  value: string;
  placeholder: string;
  rows?: number;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="relative">
      {editing === null && value && <span key={value} aria-hidden className="rx-filled pointer-events-none absolute inset-0 rounded-[12px]" />}
      <textarea
        aria-label={label}
        rows={Math.max(rows, editing === null ? Math.min(6, value.split("\n").length) : rows)}
        value={editing ?? value}
        placeholder={placeholder}
        onFocus={() => setEditing(value)}
        onChange={(e) => setEditing(e.target.value)}
        onBlur={() => {
          if (editing !== null && editing !== value) onCommit(editing);
          setEditing(null);
        }}
        className={boxClass}
      />
    </div>
  );
}

function Section({ label, children, right }: { label: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[16px] px-2 py-1.5">
      <span className="flex items-center justify-between gap-2 px-2">
        <span className="rx-label">{label}</span>
        {right}
      </span>
      {children}
    </div>
  );
}

function VitalBox({ label, unit, value, onCommit }: { label: string; unit: string; value: string; onCommit: (v: string) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <label className="flex min-w-0 flex-col gap-0.5" data-testid="rx-vital-box">
      <span className="truncate text-description font-semibold tracking-[-0.05em] text-charcoal/60">
        {label} <span className="text-charcoal/35">{unit}</span>
      </span>
      <span className="relative">
      {editing === null && value && <span key={value} aria-hidden className="rx-filled pointer-events-none absolute inset-0 rounded-[10px]" />}
      <input
        aria-label={`${label} (${unit})`}
        value={editing ?? value}
        onFocus={() => setEditing(value)}
        onChange={(e) => setEditing(e.target.value)}
        onBlur={() => {
          if (editing !== null && editing !== value) onCommit(editing);
          setEditing(null);
        }}
        className="h-9 w-full min-w-0 rounded-[10px] border border-charcoal/10 bg-offwhite px-2 text-shortnote font-semibold text-charcoal outline-none focus:border-charcoal/40"
      />
      </span>
    </label>
  );
}

function frequency(m: Medicine): string {
  if (m.morning || m.afternoon || m.night) return `${m.morning || "0"}-${m.afternoon || "0"}-${m.night || "0"}`;
  return m.frequency || "";
}

function MedicineRow({ m, onRemove }: { m: Medicine; onRemove: () => void }) {
  const dose = [m.morning, m.afternoon, m.night].find((x) => x && x !== "0") || "";
  return (
    <div className="rx-filled grid grid-cols-[minmax(0,2.2fr)_repeat(5,minmax(0,1fr))_28px] items-start gap-0 border-t border-charcoal/[0.07] px-2 py-2.5 text-shortnote">
      <div className="min-w-0 px-2">
        <p className="font-semibold text-charcoal">{m.name}</p>
        {m.composition && <p className="text-body text-charcoal/50">{m.composition}</p>}
        {m.catalogueMatch === "none" ? (
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-light px-2 py-0.5 text-body font-semibold text-amber-dark">
            <AlertTriangle size={11} /> Not in the list · verify name
          </span>
        ) : (
          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-light px-2 py-0.5 text-body font-semibold text-amber-dark">
            heard · verify <Check size={11} />
          </span>
        )}
        {m.quote && <p className="mt-0.5 truncate text-body text-charcoal/40" title={m.quote}>“{m.quote}”</p>}
      </div>
      <span className="px-2 font-semibold">{dose}</span>
      <span className="px-2 text-charcoal/70">{m.form || ""}</span>
      <span className="px-2 text-charcoal/70">{m.instructions || ""}</span>
      <span className="px-2 font-semibold">{frequency(m)}</span>
      <span className="px-2 text-charcoal/70">{m.duration || ""}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove ${m.name}`} className="grid size-6 place-items-center rounded-full text-charcoal/35 hover:bg-gray hover:text-charcoal">
        <X size={14} />
      </button>
    </div>
  );
}

export default function Pad({ note, onEdit, onRemoveMedicine, onPrint, onDownload }: PadProps) {
  const list = (field: ListField, label: string, placeholder: string, rows = 1) => (
    <Section label={label}>
      <Box label={label} value={joinList(field, note[field])} placeholder={placeholder} rows={rows} onCommit={(v) => onEdit(field, v)} />
    </Section>
  );
  const text = (field: TextField, label: string, placeholder: string) => (
    <Box label={label} value={note[field] || ""} placeholder={placeholder} onCommit={(v) => onEdit(field, v)} />
  );

  return (
    <div className="flex flex-col gap-3" data-testid="rx-pad">
      <section aria-label="Vitals and Lab Findings" className="rounded-[16px] bg-white px-3 py-2.5">
        <p className="mb-1.5 text-description font-semibold tracking-[-0.05em] text-charcoal/50">Vitals and Lab Findings</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {[...VITALS, ...EXTRA_VITALS.filter((v) => note.vitals[v.key])].map((v) => (
            <VitalBox key={v.key} label={v.label} unit={v.unit} value={note.vitals[v.key] || ""} onCommit={(val) => onEdit(`vitals.${v.key}`, val)} />
          ))}
        </div>
      </section>

      <div className="flex flex-col gap-1 rounded-[20px] bg-white p-2">
        {list("complaints", "Symptoms", "Type symptoms · comma between them")}
        {list("diagnosis", "Diagnosis", "Type 2–3 letters · comma for another")}
        {list("history", "Past history", "From the patient's record · comma for another")}
        {list("familyHistory", "Family history", "Father – diabetes, mother – hypertension")}
      </div>

      <div className="overflow-x-auto rounded-[20px] bg-white" data-testid="rx-medicine-table">
        <div className="min-w-[620px]">
          <div className="grid grid-cols-[minmax(0,2.2fr)_repeat(5,minmax(0,1fr))_28px] px-2 pb-1.5 pt-3">
            {["Medicine", "Dosage", "Unit", "When", "Frequency", "Duration"].map((h) => (
              <span key={h} className="rx-label px-2">
                {h}
              </span>
            ))}
            <span />
          </div>
          {note.medicines.map((m, i) => (
            <MedicineRow key={`${m.name}-${i}`} m={m} onRemove={() => onRemoveMedicine(i)} />
          ))}
          <p className="border-t border-charcoal/[0.07] px-4 py-3 text-shortnote font-semibold text-charcoal/40">
            {note.medicines.length ? "Medicines heard so far. Remove any that are wrong." : "Medicines appear here as they are said."}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1 rounded-[20px] bg-white p-2">
        {list("tests", "Tests", "Type 2–3 letters · comma for another")}
        <Section
          label="Follow-up"
          right={
            <span className="flex flex-wrap gap-1">
              {FOLLOW_UP_CHIPS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onEdit("followUp", c)}
                  className="rounded-full bg-gray/70 px-2.5 py-1 text-body font-semibold text-charcoal hover:bg-gray"
                >
                  {c}
                </button>
              ))}
            </span>
          }
        >
          {text("followUp", "Follow-up", "7 days, 2 weeks, 30 Nov… or tap for your usual")}
        </Section>
        {list("advice", "Advice", "Tap for your usual advice · Return for another", 2)}
        <Section label="Referred to">{text("referredTo", "Referred to", "Dr. name, specialty")}</Section>
        {list("findings", "Notes", "Tap for your past notes, or type", 2)}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-[16px] bg-white px-4 py-2.5" data-testid="rx-bottom-bar">
        <p className="mr-auto text-description font-semibold text-charcoal/50">
          {note.medicines.length > 0 && <span className="text-amber-dark">{note.medicines.length} to verify · </span>}1 page
        </p>
        <button type="button" onClick={onPrint} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-shortnote font-semibold text-charcoal/70 hover:bg-gray/60">
          <Printer size={15} /> Print
        </button>
        <button type="button" onClick={onDownload} className="inline-flex items-center gap-1.5 rounded-[32px] bg-charcoal px-4 py-2 text-shortnote font-semibold text-white hover:opacity-90">
          <Download size={15} /> Download PDF
        </button>
      </div>

      {note.otherPeople.length > 0 && (
        <div className="flex gap-2.5 rounded-[16px] bg-blue-light px-4 py-3 text-description" data-testid="rx-others">
          <Users size={16} className="mt-0.5 shrink-0 text-charcoal/60" />
          <div>
            <p className="font-semibold text-charcoal">Someone else in the room · kept off this paper</p>
            {note.otherPeople.map((o, i) => (
              <p key={i} className="mt-0.5 text-charcoal/70">
                {o}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
