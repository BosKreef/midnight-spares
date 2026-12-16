// Plain-text summaries + WhatsApp / Email / native share helpers.
import { state } from "./store.js";
import { fmtDateTime, fmtDate, money, waNumber, round2 } from "./util.js";

export const JOB_TYPES = {
  callout: { label: "Burst / Call-Out", icon: "🚨" },
  routine: { label: "Routine Work", icon: "🛠️" },
};

export const STATUSES = {
  open: { label: "Open – parts out", short: "Open" },
  completed: { label: "Job done", short: "Done" },
  invoiced: { label: "Invoiced", short: "Invoiced" },
  cancelled: { label: "Cancelled", short: "Cancelled" },
};

export function cardTotals(card) {
  let pieces = 0, used = 0, returned = 0, valueIncl = 0;
  for (const it of card.items || []) {
    pieces += it.qtyTaken || 0;
    const u = it.qtyUsed ?? it.qtyTaken ?? 0;
    used += u;
    returned += Math.max(0, (it.qtyTaken || 0) - u);
    valueIncl += u * (it.unitPriceIncl || 0);
  }
  return { lines: (card.items || []).length, pieces, used, returned, valueIncl: round2(valueIncl) };
}

/** Text for WhatsApp (uses *bold* formatting WhatsApp understands). */
export function jobCardWhatsAppText(card, { prices = false } = {}) {
  const t = cardTotals(card);
  const lines = [
    `*MIDNIGHT SPARES – JOB CARD*`,
    `*${card.number}*`,
    ``,
    `📅 ${fmtDateTime(card.jobDate)}`,
    `${JOB_TYPES[card.jobType]?.icon || ""} ${JOB_TYPES[card.jobType]?.label || card.jobType}`,
    `🏢 Dept: ${card.department}`,
    `📍 Client: ${card.clientName}${card.siteName ? ` – ${card.siteName}` : ""}`,
  ];
  if (card.locationNote) lines.push(`📝 Location: ${card.locationNote}`);
  if (card.workOrder) lines.push(`🔖 Work order: ${card.workOrder}`);
  if (card.labourHours) lines.push(`⏱ Hours on site: ${card.labourHours}${card.crewCount ? ` × ${card.crewCount} crew` : ""}`);
  if (card.vehicleReg) lines.push(`🚚 Vehicle: ${card.vehicleReg}`);
  lines.push(`👷 Foreman: ${card.foremanName}`, `Status: ${STATUSES[card.status]?.short || card.status}`, ``, `*Fittings / Spares (${t.pieces} pcs):*`);
  for (const it of card.items) {
    const used = it.qtyUsed ?? it.qtyTaken;
    const usedTxt = used !== it.qtyTaken ? ` (used ${used}, returned ${it.qtyTaken - used})` : "";
    const priceTxt = prices ? ` @ ${money(it.unitPriceIncl)}` : "";
    lines.push(`• ${it.qtyTaken} × ${it.name}${it.newPart ? " 🆕 NEW PART – please add to list" : ""}${priceTxt}${usedTxt}`);
  }
  if (prices) lines.push(``, `Value used (incl. VAT): ${money(t.valueIncl)}`);
  if (card.notes) lines.push(``, `Notes: ${card.notes}`);
  return lines.join("\n");
}

/** Plain email body (no formatting characters). */
export function jobCardEmailText(card, { prices = false } = {}) {
  const t = cardTotals(card);
  const s = state.settings;
  const rows = card.items.map((it) => {
    const used = it.qtyUsed ?? it.qtyTaken;
    const extra = used !== it.qtyTaken ? `  (used ${used}, returned ${it.qtyTaken - used})` : "";
    const priceTxt = prices ? `  @ ${money(it.unitPriceIncl)}` : "";
    return `  ${String(it.qtyTaken).padStart(3)} x ${it.name} [${it.code}]${it.newPart ? " (NEW PART - please add to list)" : ""}${priceTxt}${extra}`;
  });
  return [
    `JOB CARD ${card.number}`,
    `----------------------------------------`,
    `Date / Time : ${fmtDateTime(card.jobDate)}`,
    `Job Type    : ${JOB_TYPES[card.jobType]?.label || card.jobType}`,
    `Department  : ${card.department}`,
    `Client      : ${card.clientName}`,
    `Site        : ${card.siteName || "-"}`,
    `Location    : ${card.locationNote || "-"}`,
    `Foreman     : ${card.foremanName}`,
    `Work order  : ${card.workOrder || "-"}`,
    `Hours/crew  : ${card.labourHours ? `${card.labourHours} h${card.crewCount ? ` x ${card.crewCount} crew` : ""}` : "-"}`,
    `Vehicle     : ${card.vehicleReg || "-"}`,
    `Status      : ${STATUSES[card.status]?.label || card.status}`,
    ``,
    `FITTINGS / SPARES (${t.lines} lines, ${t.pieces} pcs)`,
    ...rows,
    ...(prices ? [``, `Value used (incl. VAT): ${money(t.valueIncl)}`] : []),
    ``,
    `Notes: ${card.notes || "-"}`,
    ``,
    `-- ${s.tradingAs || "Midnight Spares"}${s.companyPhone ? ` | ${s.companyPhone}` : ""}`,
  ].join("\n");
}

export function jobCardEmailSubject(card) {
  return `Job Card ${card.number} – ${card.clientName}${card.siteName ? ` (${card.siteName})` : ""} – ${fmtDate(card.jobDate)}`;
}

export function openWhatsApp(text, phone = "") {
  const num = waNumber(phone);
  const url = `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
  const win = window.open(url, "_blank");
  if (!win) window.location.href = url; // popup blocked → open in same tab (phones jump to the WhatsApp app)
}

export function openEmail({ to = "", subject, body }) {
  // Many mail apps cut very long mailto: links – keep under ~1800 chars and tell the user to paste the rest.
  let b = body;
  const max = 1800;
  if (encodeURIComponent(b).length > max * 3) {
    b = b.slice(0, max) + "\n\n[...summary was long – it has been copied, paste it here to finish]";
  }
  const href = `mailto:${encodeURIComponent(to).replace(/%40/g, "@").replace(/%2C/g, ",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(b)}`;
  window.location.href = href;
  return b !== body; // true → caller should copy full text
}

export function canNativeShare() {
  return typeof navigator.share === "function";
}

export async function nativeShare({ title, text }) {
  try {
    await navigator.share({ title, text });
    return true;
  } catch {
    return false;
  }
}
