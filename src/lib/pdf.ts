// Renders the note as a one-page A4 prescription with pdf-lib (runs in the browser).

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Note } from "./note";

const A4: [number, number] = [595.28, 841.89];
const M = 42; // margin
const INK = rgb(0.11, 0.12, 0.14);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.2, 0.184, 0.235); // charcoal #332F3C
const LINE = rgb(0.85, 0.87, 0.89);

// The standard PDF fonts only cover Latin text; anything else is dropped.
function latin(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/₹/g, "Rs ")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = latin(text).split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export interface PdfMeta {
  date: Date;
  live: boolean; // still recording: stamp it as a live draft
}

export async function renderPrescription(note: Note, meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Prescription draft");
  doc.setProducer("Ayu Scribe demo");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;
  const width = A4[0] - 2 * M;

  const ensure = (h: number) => {
    if (y - h < M + 30) {
      page = doc.addPage(A4);
      y = A4[1] - M;
    }
  };
  const text = (s: string, x: number, size = 10, font = regular, color = INK) => {
    page.drawText(latin(s), { x, y, size, font, color });
  };

  // Letterhead
  text("Demo Clinic", M, 18, bold, ACCENT);
  y -= 16;
  text("Dr. Demo Doctor, MBBS, MD (General Medicine)", M, 10, regular, MUTED);
  const dateStr = meta.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  page.drawText(dateStr, { x: A4[0] - M - regular.widthOfTextAtSize(dateStr, 10), y, size: 10, font: regular, color: MUTED });
  y -= 12;
  page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 1.2, color: ACCENT });
  y -= 20;

  const p = note.patient;
  const patient = [p.name || "Patient", p.age && `${p.age}`, p.sex].filter(Boolean).join(" / ");
  text("Patient:", M, 10, bold);
  text(patient, M + 48, 10);
  if (meta.live) {
    const tag = "LIVE DRAFT";
    page.drawText(tag, { x: A4[0] - M - bold.widthOfTextAtSize(tag, 9), y, size: 9, font: bold, color: rgb(0.8, 0.35, 0.1) });
  }
  y -= 16;

  const v = note.vitals;
  const vitals = [
    v.bp && `BP ${v.bp}`,
    v.pulse && `Pulse ${v.pulse}`,
    v.temperature && `Temp ${v.temperature}`,
    v.spo2 && `SpO2 ${v.spo2}`,
    v.weight && `Wt ${v.weight}`,
    v.sugar && `Sugar ${v.sugar}`,
    v.height && `Ht ${v.height}`,
  ].filter(Boolean);
  if (vitals.length) {
    text("Vitals:", M, 10, bold);
    text(vitals.join("   "), M + 48, 10);
    y -= 16;
  }
  y -= 4;

  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    ensure(30);
    text(title.toUpperCase(), M, 8.5, bold, MUTED);
    y -= 13;
    for (const item of items) {
      for (const [i, l] of wrap(item, regular, 10, width - 12).entries()) {
        ensure(14);
        if (i === 0) text("-", M, 10, regular, MUTED);
        text(l, M + 12, 10);
        y -= 13;
      }
    }
    y -= 6;
  };

  section("Chief complaints", note.complaints);
  section("History", note.history);
  section("Examination", note.findings);
  section("Diagnosis", note.diagnosis);

  // Rx table
  ensure(60);
  text("Rx", M, 16, bold, ACCENT);
  y -= 16;
  const cols = [M, M + 210, M + 300, M + 380];
  const head = ["Medicine", "Dose (M-A-N)", "Duration", "Instructions"];
  head.forEach((h, i) => text(h, cols[i], 8.5, bold, MUTED));
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.6, color: LINE });
  y -= 13;
  if (!note.medicines.length) {
    text("No medicines yet", M, 10, regular, MUTED);
    y -= 14;
  }
  note.medicines.forEach((m, idx) => {
    const strengthNum = (m.strength || "").match(/\d+(\.\d+)?/)?.[0];
    const showStrength = m.strength && !(strengthNum && m.name.includes(strengthNum));
    const name = `${idx + 1}. ${m.name}${showStrength ? ` ${m.strength}` : ""}`;
    const nameLines = wrap(name, bold, 10, 200);
    const dose =
      m.morning || m.afternoon || m.night
        ? `${m.morning || "0"} - ${m.afternoon || "0"} - ${m.night || "0"}`
        : m.frequency || "";
    const instrLines = wrap(m.instructions || "", regular, 9, A4[0] - M - cols[3]);
    const rows = Math.max(nameLines.length + (m.catalogueMatch === "none" ? 1 : 0), instrLines.length, 1);
    ensure(rows * 13 + 6);
    const top = y;
    nameLines.forEach((l, i) => page.drawText(latin(l), { x: cols[0], y: top - i * 13, size: 10, font: bold, color: INK }));
    if (m.catalogueMatch === "none")
      page.drawText("verify name", { x: cols[0] + 12, y: top - nameLines.length * 13, size: 8, font: regular, color: rgb(0.8, 0.35, 0.1) });
    page.drawText(latin(dose), { x: cols[1], y: top, size: 10, font: regular, color: INK });
    page.drawText(latin(m.duration || ""), { x: cols[2], y: top, size: 10, font: regular, color: INK });
    instrLines.forEach((l, i) => page.drawText(latin(l), { x: cols[3], y: top - i * 13, size: 9, font: regular, color: INK }));
    y = top - rows * 13 - 6;
  });
  y -= 6;

  section("Investigations", note.tests);
  section("Advice", note.advice);
  if (note.followUp) section("Follow-up", [note.followUp]);

  // Footer on every page
  for (const pg of doc.getPages()) {
    const foot = "AI-drafted from the consultation. The doctor reviews and signs before it is given to the patient.";
    pg.drawLine({ start: { x: M, y: M + 14 }, end: { x: A4[0] - M, y: M + 14 }, thickness: 0.6, color: LINE });
    pg.drawText(foot, { x: M, y: M, size: 8, font: regular, color: MUTED });
  }
  return doc.save();
}
