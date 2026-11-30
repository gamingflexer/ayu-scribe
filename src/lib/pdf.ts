// Renders the note as an A4 prescription on a sample letterhead, with pdf-lib (in the browser).

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { CLINIC } from "./clinic";
import type { Note } from "./note";

const A4: [number, number] = [595.28, 841.89];
const M = 40; // margin
const INK = rgb(0.2, 0.184, 0.235); // charcoal #332F3C
const MUTED = rgb(0.45, 0.44, 0.48);
const CORAL = rgb(0.945, 0.361, 0.243); // #F15C3E
const LINE = rgb(0.88, 0.87, 0.86);
const BAND = rgb(0.98, 0.969, 0.961); // offwhite #FAF7F5

// The standard PDF fonts only cover Latin text; anything else is dropped.
function latin(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/₹/g, "Rs ")
    .replace(/°/g, " deg ")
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

function drawLogo(page: PDFPage, x: number, y: number, size: number) {
  // A coral rounded square with a white medical cross: the sample clinic's mark.
  const r = size / 2;
  page.drawCircle({ x: x + r, y: y + r, size: r, color: CORAL });
  const arm = size * 0.16;
  const len = size * 0.56;
  page.drawRectangle({ x: x + r - arm / 2, y: y + r - len / 2, width: arm, height: len, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: x + r - len / 2, y: y + r - arm / 2, width: len, height: arm, color: rgb(1, 1, 1) });
}

export async function renderPrescription(note: Note, meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Prescription (sample)");
  doc.setProducer("Ayu Scribe demo");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const W = A4[0];
  const width = W - 2 * M;
  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;

  const right = (s: string, yy: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(latin(s), { x: W - M - font.widthOfTextAtSize(latin(s), size), y: yy, size, font, color });
  const text = (s: string, x: number, yy: number, size = 10, font = regular, color = INK) =>
    page.drawText(latin(s), { x, y: yy, size, font, color });

  // ── Letterhead ──
  drawLogo(page, M, y - 34, 40);
  text(CLINIC.name, M + 52, y - 14, 16, bold);
  text(CLINIC.tagline, M + 52, y - 28, 9, regular, MUTED);
  right(CLINIC.doctor, y - 12, 12, bold);
  right(CLINIC.degrees, y - 25, 9, regular, MUTED);
  right(CLINIC.registration, y - 36, 8, regular, MUTED);
  y -= 48;
  page.drawRectangle({ x: M, y: y - 2, width, height: 2, color: CORAL });
  y -= 13;
  text(`${CLINIC.address}  |  ${CLINIC.phone}  |  ${CLINIC.hours}`, M, y, 8, regular, MUTED);
  y -= 14;

  // ── Patient band ──
  const p = note.patient;
  const bandH = 34;
  page.drawRectangle({ x: M, y: y - bandH, width, height: bandH, color: BAND });
  const dateStr = meta.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const cells: [string, string][] = [
    ["Patient", p.name || "Walk-in patient"],
    ["Age / Sex", [p.age, p.sex].filter(Boolean).join(" / ") || "-"],
    ["Patient ID", CLINIC.patientId],
    ["Date", dateStr],
  ];
  const cw = width / cells.length;
  cells.forEach(([k, v], i) => {
    text(k.toUpperCase(), M + 10 + i * cw, y - 13, 6.5, bold, MUTED);
    text(v, M + 10 + i * cw, y - 26, 10, bold);
  });
  y -= bandH + 14;

  const v = note.vitals;
  const vitals = [
    v.pulse && `Pulse ${v.pulse} bpm`,
    v.bp && `BP ${v.bp} mmHg`,
    v.spo2 && `SpO2 ${v.spo2}%`,
    v.temperature && `Temp ${v.temperature}`,
    v.weight && `Wt ${v.weight} kg`,
    v.height && `Ht ${v.height} cm`,
    v.sugar && `Sugar ${v.sugar} mg/dL`,
  ].filter(Boolean) as string[];
  if (vitals.length) {
    text("VITALS", M, y, 7.5, bold, MUTED);
    text(vitals.join("   ·   "), M + 48, y, 9.5, bold);
    y -= 16;
  }

  const ensure = (h: number) => {
    if (y - h < M + 70) {
      page = doc.addPage(A4);
      y = A4[1] - M;
    }
  };

  const section = (title: string, items: string[], inline = false) => {
    if (!items.length) return;
    ensure(28);
    text(title.toUpperCase(), M, y, 7.5, bold, MUTED);
    if (inline) {
      const lines = wrap(items.join(", "), regular, 10, width - 110);
      lines.forEach((l, i) => text(l, M + 110, y - i * 13, 10));
      y -= lines.length * 13 + 5;
      return;
    }
    y -= 13;
    for (const item of items) {
      for (const [i, l] of wrap(item, regular, 10, width - 12).entries()) {
        ensure(14);
        if (i === 0) text("-", M + 2, y, 10, bold, CORAL);
        text(l, M + 12, y, 10);
        y -= 13;
      }
    }
    y -= 5;
  };

  section("Complaints", note.complaints, true);
  section("History", [...note.history, ...note.familyHistory.map((f) => `Family: ${f}`)], true);
  section("Examination", note.findings, true);
  section("Diagnosis", note.diagnosis, true);
  y -= 4;

  // ── Rx ──
  ensure(70);
  text("Rx", M, y - 6, 22, bold, CORAL);
  y -= 22;
  const cols = [M, M + 222, M + 282, M + 352, M + 422];
  const head = ["Medicine", "Dose", "M - A - N", "When", "Duration"];
  page.drawRectangle({ x: M, y: y - 6, width, height: 18, color: BAND });
  head.forEach((h, i) => text(h.toUpperCase(), cols[i] + 6, y, 7.5, bold, MUTED));
  y -= 22;
  if (!note.medicines.length) {
    text("No medicines yet", M + 6, y, 10, italic, MUTED);
    y -= 16;
  }
  note.medicines.forEach((m, idx) => {
    const strengthNum = (m.strength || "").match(/\d+(\.\d+)?/)?.[0];
    const showStrength = m.strength && !(strengthNum && m.name.includes(strengthNum));
    const nameLines = wrap(`${idx + 1}. ${m.name}${showStrength ? ` ${m.strength}` : ""}`, bold, 10, 210);
    const sub = m.composition ? wrap(m.composition, regular, 8, 206) : [];
    const verify = m.source !== "typed" && m.catalogueMatch === "none";
    const dose = [m.morning, m.afternoon, m.night].find((x) => x && x !== "0") || "";
    const pattern = m.morning || m.afternoon || m.night ? `${m.morning || "0"} - ${m.afternoon || "0"} - ${m.night || "0"}` : m.frequency || "";
    const when = wrap(m.instructions || "", regular, 9, 64);
    const rows = Math.max(nameLines.length + sub.length + (verify ? 1 : 0), when.length, 1);
    const h = rows * 12 + 8;
    ensure(h);
    const top = y;
    nameLines.forEach((l, i) => text(l, cols[0] + 6, top - i * 12, 10, bold));
    sub.forEach((l, i) => text(l, cols[0] + 18, top - (nameLines.length + i) * 12, 8, regular, MUTED));
    if (verify) text("verify name", cols[0] + 18, top - (nameLines.length + sub.length) * 12, 7.5, bold, CORAL);
    text(dose, cols[1] + 6, top, 10);
    text(pattern, cols[2] + 6, top, 10, bold);
    when.forEach((l, i) => text(l, cols[3] + 6, top - i * 12, 9));
    text(m.duration || "", cols[4] + 6, top, 10);
    y = top - h + 4;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE });
    y -= 14;
  });
  y -= 8;

  section("Investigations", note.tests, true);
  section("Advice", note.advice);
  if (note.followUp) section("Follow-up", [note.followUp], true);
  if (note.referredTo) section("Referred to", [note.referredTo], true);

  // ── Signature and footer on the last page ──
  ensure(80);
  const sy = Math.min(y - 20, M + 90);
  page.drawLine({ start: { x: W - M - 160, y: sy }, end: { x: W - M, y: sy }, thickness: 0.6, color: INK });
  right(CLINIC.doctor, sy - 12, 10, bold);
  right("Signature & stamp", sy - 23, 7.5, regular, MUTED);

  for (const pg of doc.getPages()) {
    pg.drawLine({ start: { x: M, y: M + 18 }, end: { x: W - M, y: M + 18 }, thickness: 0.6, color: LINE });
    pg.drawText("SAMPLE · not a valid prescription. AI-drafted from the consultation; the doctor reviews and signs before it is given.", {
      x: M, y: M + 6, size: 7, font: regular, color: MUTED,
    });
    if (meta.live) {
      const tag = "LIVE DRAFT";
      pg.drawText(tag, { x: W - M - bold.widthOfTextAtSize(tag, 8), y: M + 6, size: 8, font: bold, color: CORAL });
    }
  }
  return doc.save();
}
