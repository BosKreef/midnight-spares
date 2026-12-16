// Builds the "Fittings taken" PDF for one slip (real PDF file, A4).
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { state } from "./store.js";
import { fmtDay, fmtTime, money, round2 } from "./util.js";

const OLIVE = [45, 86, 116]; // HSSE navy
const TAN = [45, 86, 116];
const DARK = [30, 29, 27];

const images = {};
async function image(url) {
  if (url in images) return images[url];
  try {
    const r0 = await fetch(url);
    if (!r0.ok) throw new Error();
    const blob = await r0.blob();
    images[url] = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => res("");
      r.readAsDataURL(blob);
    });
  } catch {
    images[url] = "";
  }
  return images[url];
}

// Standard PDF fonts can't draw emoji or some symbols – keep text safe.
const safe = (t) => String(t ?? "").replace(/[^\x20-\x7E -ÿ–—‘’“”•\n]/g, "");

export function slipFileName(slip) {
  return `${slip.number} HSSE fittings.pdf`.replace(/[\\/:*?"<>|]/g, "-");
}

export async function buildSlipPDF(slip) {
  const s = state.settings;
  const prices = !!slip.showPrices;
  const vatRate = Number(slip.vatRate ?? s.vatRate ?? 15) || 0;
  const excl = (incl) => round2(incl / (1 + vatRate / 100));
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;

  // ---- header: title + slip details (left) · company logo + details (right)
  const coLogo = await image("/company-logo.jpg");
  const tx = M;
  doc.setFont("helvetica", "bold").setFontSize(22).setTextColor(...TAN);
  doc.text("HSSE FITTINGS", tx, 17);
  doc.setFontSize(11).setTextColor(...DARK);
  doc.text("FITTINGS TAKEN FROM STORE", tx, 24);
  doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(...DARK);
  doc.text(safe(slip.number), tx, 35);
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(60);
  doc.text(safe(`${fmtDay(slip.date)}   ${fmtTime(slip.date)}`), tx, 42);

  // company block, right-aligned
  const CL = 24;
  if (coLogo) doc.addImage(coLogo, "JPEG", W - M - CL, 8, CL, CL);
  let cy = coLogo ? 8 + CL + 5 : 14;
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...DARK);
  if (s.companyName) { doc.text(safe(s.companyName), W - M, cy, { align: "right" }); cy += 4.6; }
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(70);
  const coLines = [
    ...String(s.companyAddress || "").split(/\n+/),
    s.companyVatNo ? `VAT no. ${s.companyVatNo}` : "",
    s.companyPhone ? `Tel: ${s.companyPhone}` : "",
  ].map((l) => safe(l).trim()).filter(Boolean);
  for (const line of coLines) { doc.text(line, W - M, cy, { align: "right" }); cy += 4.2; }

  const lineY = Math.max(56, cy + 1);
  doc.setDrawColor(...TAN).setLineWidth(0.8).line(M, lineY, W - M, lineY);

  // ---- who / what for
  let y = lineY + 8;
  const field = (label, value) => {
    doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...DARK);
    doc.text(label, M, y);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(safe(value) || "-", W - M * 2 - 32);
    doc.text(lines, M + 32, y);
    y += 6 * lines.length;
  };
  field("Taken by:", slip.takenBy);
  if (slip.storeman) field("Booked out by:", `${slip.storeman} (storeman)`);
  field("For job / site:", slip.jobRef);
  if (slip.note) field("Note:", slip.note);

  // ---- table
  const head = [["#", "Code", "Description", "Qty", ...(prices ? ["Unit excl. VAT", "Unit incl. VAT", "Total incl. VAT"] : [])]];
  const body = slip.items.map((it, i) => [
    i + 1,
    safe(it.code),
    safe(it.name),
    it.qty,
    ...(prices ? (it.priceIncl ? [money(excl(it.priceIncl)), money(it.priceIncl), money(it.qty * it.priceIncl)] : ["-", "-", "-"]) : []),
  ]);
  autoTable(doc, {
    startY: y + 2,
    head,
    body,
    theme: "grid",
    margin: { left: M, right: M },
    styles: { font: "helvetica", fontSize: prices ? 9 : 10, cellPadding: 2.2, textColor: DARK, lineColor: [210, 205, 196], lineWidth: 0.2 },
    headStyles: { fillColor: OLIVE, textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [241, 245, 249] },
    columnStyles: {
      0: { cellWidth: 9, halign: "center" },
      1: { cellWidth: prices ? 31 : 34, fontSize: 7.5 },
      3: { cellWidth: prices ? 11 : 14, halign: "center", fontStyle: "bold", fontSize: 12 },
      ...(prices ? { 4: { cellWidth: 23, halign: "right" }, 5: { cellWidth: 23, halign: "right" }, 6: { cellWidth: 25, halign: "right", fontStyle: "bold" } } : {}),
    },
  });

  // ---- totals
  y = doc.lastAutoTable.finalY + 8;
  const pcs = slip.items.reduce((a, it) => a + it.qty, 0);
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...DARK);
  doc.text(`Total: ${slip.items.length} item${slip.items.length === 1 ? "" : "s"}, ${pcs} piece${pcs === 1 ? "" : "s"}`, M, y);
  if (prices) {
    // Work back from the total incl. VAT so the three figures always add up exactly
    const totalIncl = round2(slip.items.reduce((a, it) => a + it.qty * it.priceIncl, 0));
    const totalExcl = excl(totalIncl);
    const vat = round2(totalIncl - totalExcl);
    const lx = W - M - 78;
    const row = (label, value, bold = false, yy) => {
      doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(bold ? 12 : 10.5).setTextColor(...DARK);
      doc.text(label, lx, yy);
      doc.text(value, W - M, yy, { align: "right" });
    };
    row("Total excl. VAT", money(totalExcl), false, y);
    row(`VAT ${vatRate}%`, money(vat), false, y + 6.5);
    doc.setDrawColor(...DARK).setLineWidth(0.5).line(lx, y + 9.5, W - M, y + 9.5);
    row("Total incl. VAT", money(totalIncl), true, y + 15.5);
    y += 15.5;
    if (slip.items.some((it) => !it.priceIncl)) {
      doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(110);
      doc.text("- = no price on the list yet", W - M, y + 5.5, { align: "right" });
      y += 3;
    }
  }

  // ---- signatures (move to a new page if there's no room)
  y += 22;
  if (y > doc.internal.pageSize.getHeight() - 30) {
    doc.addPage();
    y = 30;
  }
  doc.setDrawColor(120).setLineWidth(0.3);
  doc.line(M, y, M + 75, y);
  doc.line(W - M - 75, y, W - M, y);
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(90);
  doc.text(safe(slip.storeman ? `Booked out by (storeman): ${slip.storeman}` : "Booked out by (storeman)"), M, y + 5);
  doc.text(safe(`Received by: ${slip.takenBy}`), W - M - 75, y + 5);

  // ---- footer on every page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8).setTextColor(140);
    doc.text(safe(`${slip.number}  -  HSSE Fittings  -  page ${p} of ${pages}`), W / 2, doc.internal.pageSize.getHeight() - 8, { align: "center" });
  }

  const blob = doc.output("blob");
  return { blob, file: new File([blob], slipFileName(slip), { type: "application/pdf" }) };
}
