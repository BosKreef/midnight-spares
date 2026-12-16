// Invoice maths + printable document.
import { state } from "./store.js";
import { esc, money, round2, fmtDate } from "./util.js";

export const exclFromIncl = (incl, vatRate) => round2((incl || 0) / (1 + (vatRate ?? 15) / 100));

/** Price on the job card, or – for a new part priced later by the office – today's list price. */
function itemIncl(it) {
  if (it.unitPriceIncl) return it.unitPriceIncl;
  return state.catalog.find((p) => p.code === it.code)?.priceIncl || 0;
}

/**
 * Build invoice lines from job cards.
 *  combine = true  → one line per product (qty summed), with the job card numbers it came from
 *  combine = false → lines grouped under each job card
 * rateOverrides: { [code]: unitExcl } edited by the office.
 * Billed quantity = quantity USED (taken minus returned).
 */
export function buildLines(cards, { combine = true, rateOverrides = {}, vatRate = 15 } = {}) {
  const lines = [];
  const sorted = [...cards].sort((a, b) => new Date(a.jobDate) - new Date(b.jobDate));
  if (combine) {
    const map = new Map();
    for (const c of sorted)
      for (const it of c.items) {
        const qty = it.qtyUsed ?? it.qtyTaken;
        if (!qty) continue;
        const unit = rateOverrides[it.code] ?? exclFromIncl(itemIncl(it), vatRate);
        const key = `${it.code}|${unit}`;
        if (!map.has(key)) map.set(key, { type: "item", code: it.code, desc: it.name, qty: 0, unitExcl: unit, refs: [] });
        const l = map.get(key);
        l.qty += qty;
        if (!l.refs.includes(c.number)) l.refs.push(c.number);
      }
    lines.push(...[...map.values()].sort((a, b) => a.desc.localeCompare(b.desc, undefined, { numeric: true })));
  } else {
    for (const c of sorted) {
      const items = c.items.filter((it) => (it.qtyUsed ?? it.qtyTaken) > 0);
      if (!items.length) continue;
      lines.push({
        type: "head",
        desc: `${c.number}${c.workOrder ? ` (WO ${c.workOrder})` : ""} · ${fmtDate(c.jobDate)} · ${c.siteName || c.clientName}${c.locationNote ? " – " + c.locationNote : ""}`,
      });
      for (const it of items) {
        const unit = rateOverrides[it.code] ?? exclFromIncl(itemIncl(it), vatRate);
        lines.push({ type: "item", code: it.code, desc: it.name, qty: it.qtyUsed ?? it.qtyTaken, unitExcl: unit, refs: [c.number] });
      }
    }
  }
  for (const l of lines) if (l.type === "item") l.totalExcl = round2(l.qty * l.unitExcl);
  return lines;
}

export function totals(lines, extras = [], vatRate = 15) {
  const all = [...lines, ...extras.map((x) => ({ ...x, type: "item", totalExcl: round2((x.qty || 0) * (x.unitExcl || 0)) }))];
  const subtotal = round2(all.filter((l) => l.type === "item").reduce((s, l) => s + l.totalExcl, 0));
  const vat = round2((subtotal * vatRate) / 100);
  return { subtotal, vat, total: round2(subtotal + vat) };
}

/** Full A4 invoice (used for on-screen preview and printing / Save as PDF). */
export function invoiceDocHTML(inv) {
  const s = state.settings;
  const c = inv.client || {};
  const extras = (inv.extras || []).filter((x) => x.desc && x.qty);
  const row = (l) =>
    l.type === "head"
      ? `<tr class="inv-sec"><td colspan="4">${esc(l.desc)}</td></tr>`
      : `<tr>
          <td>${esc(l.desc)}${l.code ? `<div class="inv-sub">${esc(l.code)}${inv.combine && l.refs?.length ? ` · ${esc(l.refs.join(", "))}` : ""}</div>` : ""}</td>
          <td class="num">${l.qty}</td>
          <td class="num">${money(l.unitExcl)}</td>
          <td class="num">${money(l.totalExcl ?? l.qty * l.unitExcl)}</td>
        </tr>`;
  return `
  <article class="invoice-doc">
    <header class="inv-head">
      <div class="inv-brand">
        <img src="/logo.jpg" alt="" class="inv-logo" />
        <div>
          <div class="inv-company">${esc(s.companyName || "")}</div>
          ${s.tradingAs ? `<div>t/a ${esc(s.tradingAs)}</div>` : ""}
          ${s.companyAddress ? `<div class="pre">${esc(s.companyAddress)}</div>` : ""}
          ${s.companyPhone ? `<div>Tel: ${esc(s.companyPhone)}</div>` : ""}
          ${s.companyEmail ? `<div>${esc(s.companyEmail)}</div>` : ""}
          ${s.companyVatNo ? `<div>VAT No: ${esc(s.companyVatNo)}</div>` : ""}
        </div>
      </div>
      <div class="inv-title">
        <h1>${inv.status === "void" ? "VOID – " : ""}TAX INVOICE</h1>
        <table class="inv-kv">
          <tr><th>Invoice No</th><td>${esc(inv.number)}</td></tr>
          <tr><th>Date</th><td>${esc(fmtDate(inv.invoiceDate))}</td></tr>
          <tr><th>Period</th><td>${esc(fmtDate(inv.from))} – ${esc(fmtDate(inv.to))}</td></tr>
          ${inv.reference ? `<tr><th>Your ref / PO</th><td>${esc(inv.reference)}</td></tr>` : ""}
        </table>
      </div>
    </header>

    <section class="inv-to">
      <div class="inv-label">Bill to</div>
      <div class="inv-company">${esc(inv.clientName)}</div>
      ${c.address ? `<div class="pre">${esc(c.address)}</div>` : ""}
      ${c.vatNo ? `<div>VAT No: ${esc(c.vatNo)}</div>` : ""}
      ${c.email ? `<div>${esc(c.email)}</div>` : ""}
    </section>

    <table class="inv-lines">
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit (excl.)</th><th class="num">Amount (excl.)</th></tr></thead>
      <tbody>
        ${inv.lines.map(row).join("")}
        ${extras.length ? `<tr class="inv-sec"><td colspan="4">Labour &amp; other charges</td></tr>${extras.map((x) => row({ ...x, type: "item" })).join("")}` : ""}
      </tbody>
    </table>

    <table class="inv-totals">
      <tr><th>Subtotal (excl. VAT)</th><td>${money(inv.subtotal)}</td></tr>
      <tr><th>VAT ${inv.vatRate}%</th><td>${money(inv.vat)}</td></tr>
      <tr class="grand"><th>TOTAL DUE</th><td>${money(inv.total)}</td></tr>
    </table>

    <section class="inv-foot">
      <div><strong>Job cards included (${inv.cardNumbers.length}):</strong> ${esc(inv.cardNumbers.join(", "))}</div>
      ${inv.workOrders?.length ? `<div><strong>Your work orders:</strong> ${esc(inv.workOrders.join(", "))}</div>` : ""}
      ${inv.notes ? `<div class="pre">${esc(inv.notes)}</div>` : ""}
      ${s.bankDetails ? `<div class="inv-bank"><strong>Banking details</strong><div class="pre">${esc(s.bankDetails)}</div></div>` : ""}
      ${s.invoiceTerms ? `<div class="muted">${esc(s.invoiceTerms)}</div>` : ""}
    </section>
  </article>`;
}

export function invoiceText(inv) {
  const s = state.settings;
  const lines = inv.lines.filter((l) => l.type === "item");
  return [
    `${s.tradingAs || s.companyName} – Invoice ${inv.number}`,
    `Client: ${inv.clientName}`,
    `Period: ${fmtDate(inv.from)} – ${fmtDate(inv.to)}`,
    `Job cards: ${inv.cardNumbers.join(", ")}`,
    ...(inv.workOrders?.length ? [`Work orders: ${inv.workOrders.join(", ")}`] : []),
    ``,
    ...lines.map((l) => `${l.qty} x ${l.desc} = ${money(l.totalExcl)}`),
    ...(inv.extras || []).filter((x) => x.desc && x.qty).map((x) => `${x.qty} x ${x.desc} = ${money(x.qty * x.unitExcl)}`),
    ``,
    `Subtotal (excl. VAT): ${money(inv.subtotal)}`,
    `VAT ${inv.vatRate}%: ${money(inv.vat)}`,
    `TOTAL DUE: ${money(inv.total)}`,
    ...(s.bankDetails ? [``, `Banking details:`, s.bankDetails] : []),
  ].join("\n");
}

export function printInvoice(inv) {
  const area = document.getElementById("print-area");
  area.innerHTML = invoiceDocHTML(inv);
  const title = document.title;
  document.title = `${inv.number} ${inv.clientName}`; // becomes the PDF file name
  const img = area.querySelector("img");
  const go = () => {
    window.print();
    document.title = title;
  };
  if (img && !img.complete) {
    img.onload = img.onerror = go;
  } else go();
}
