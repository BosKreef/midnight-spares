// OFFICE – PIN-protected: Weekly Invoice builder, saved invoices, settings.
import { state, save, upsertCard, nextInvoiceNumber, findClient, exportBackup, importBackup } from "../store.js";
import {
  esc, uuid, money, round2, fmtDate, fmtDay, toDateInput, parseDateInput, weekRange,
  copyText, downloadFile, toCSV, parseCSV, isValidEmail, toInt,
} from "../util.js";
import { toast, modal, confirmBox, promptBox } from "../ui.js";
import { isOfficeUnlocked, verifyOfficePin, lockOffice, touchOffice, usingDefaultPin, changeOfficePin } from "../pin.js";
import { buildLines, totals, invoiceDocHTML, invoiceText, printInvoice, exclFromIncl } from "../invoice.js";
import { cardTotals, STATUSES, openWhatsApp, openEmail } from "../share.js";
import { flushQueue, syncStatus } from "../sync.js";
import { CATEGORY_ICONS } from "../seed.js";
import { go } from "../main.js";
import { publishCatalog, checkForCatalogUpdate, unpublishedCount } from "../catalogSync.js";

let root;
const SUBS = { invoice: "🧾 Invoice", invoices: "📁 History", settings: "⚙️ Settings" };

export function renderOffice(el) {
  root = el;
  if (!isOfficeUnlocked()) return renderPin();
  touchOffice();
  const [, sub = "invoice", id] = location.hash.replace(/^#/, "").split("/");
  root.innerHTML = `
    <section class="page office">
      <div class="office-top">
        <div class="seg" role="tablist">
          ${Object.entries(SUBS).map(([k, v]) => `<button type="button" role="tab" class="seg-btn ${sub === k || (sub === "inv" && k === "invoices") ? "sel" : ""}" data-sub="${k}">${v}</button>`).join("")}
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-act="lock" title="Lock office" aria-label="Lock office">🔒</button>
      </div>
      ${usingDefaultPin() ? `<div class="alert">⚠️ The office PIN is still the default (2580). Change it in Settings → Security.</div>` : ""}
      <div id="office-body"></div>
    </section>`;
  root.onclick = (e) => {
    const t = e.target.closest("[data-sub],[data-act='lock']");
    if (!t) return;
    if (t.dataset.sub) return go("office", t.dataset.sub);
    lockOffice();
    toast("Office locked 🔒");
    renderPin();
  };
  const body = root.querySelector("#office-body");
  body.addEventListener("click", touchOffice);
  if (sub === "settings") renderSettings(body);
  else if (sub === "invoices") renderInvoiceList(body);
  else if (sub === "inv" && id) renderSavedInvoice(body, id);
  else renderBuilder(body);
}

// ======================================================================= PIN
function renderPin() {
  let entered = "";
  root.onclick = null;
  root.innerHTML = `
    <section class="page pin-page">
      <div class="pin-lock" aria-hidden="true">🔒</div>
      <h1>Office only</h1>
      <p class="muted">Enter the office PIN to build invoices and change prices.</p>
      <div class="pin-dots" aria-live="polite"></div>
      <div class="pin-pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="pin-key" data-k="${n}">${n}</button>`).join("")}
        <button type="button" class="pin-key ghost" data-k="clear" aria-label="Clear">C</button>
        <button type="button" class="pin-key" data-k="0">0</button>
        <button type="button" class="pin-key ghost" data-k="ok" aria-label="Enter">OK</button>
      </div>
      <button type="button" class="btn btn-ghost" data-act="field">← Back to job cards</button>
    </section>`;
  const dots = root.querySelector(".pin-dots");
  const show = (err = false) => {
    dots.innerHTML = entered.length ? [...entered].map(() => "<span>●</span>").join("") : "<span class='muted'>– – – –</span>";
    dots.classList.toggle("shake", err);
  };
  const tryPin = async () => {
    if (await verifyOfficePin(entered)) {
      toast("Office unlocked");
      renderOffice(root);
    } else {
      entered = "";
      show(true);
      toast("Wrong PIN", "err");
      navigator.vibrate?.(200);
    }
  };
  root.querySelector(".pin-pad").addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (!k) return;
    if (k === "clear") entered = "";
    else if (k === "ok") return tryPin();
    else if (entered.length < 8) entered += k;
    show();
    // Auto-submit at 4 digits when the default / a 4-digit PIN is used
    if (entered.length === 4 && usingDefaultPin()) tryPin();
  });
  const onKey = (e) => {
    if (!root.querySelector(".pin-pad")) return document.removeEventListener("keydown", onKey);
    if (/^\d$/.test(e.key) && entered.length < 8) { entered += e.key; show(); }
    else if (e.key === "Backspace") { entered = entered.slice(0, -1); show(); }
    else if (e.key === "Enter") tryPin();
  };
  document.addEventListener("keydown", onKey);
  root.querySelector('[data-act="field"]').onclick = () => go("cards");
  show();
}

// ======================================================================= BUILDER
const b = {
  client: "",
  from: toDateInput(weekRange(new Date(), -1).start),
  to: toDateInput(weekRange(new Date(), -1).end),
  excluded: new Set(),
  includeOpen: false,
  combine: null,
  rates: {},
  extras: [],
  reference: "",
  notes: "",
};

function matchingCards() {
  if (!b.client) return [];
  const from = parseDateInput(b.from), to = parseDateInput(b.to, true);
  return state.jobCards
    .filter((c) => c.clientName === b.client && !c.invoiceId && c.status !== "cancelled")
    .filter((c) => b.includeOpen || c.status === "completed")
    .filter((c) => {
      const d = new Date(c.jobDate);
      return d >= from && d <= to;
    })
    .sort((x, y) => new Date(x.jobDate) - new Date(y.jobDate));
}

function renderBuilder(el) {
  if (b.combine === null) b.combine = !!state.settings.combineInvoiceLines;
  const vatRate = Number(state.settings.vatRate) || 0;
  // Clients with un-invoiced cards first
  const pendingByClient = {};
  for (const c of state.jobCards) if (!c.invoiceId && c.status !== "cancelled") pendingByClient[c.clientName] = (pendingByClient[c.clientName] || 0) + 1;
  const clientNames = [...new Set([...Object.keys(pendingByClient), ...state.clients.map((c) => c.name)])].sort(
    (a, z) => (pendingByClient[z] || 0) - (pendingByClient[a] || 0) || a.localeCompare(z)
  );
  const openInRange = b.client
    ? state.jobCards.filter((c) => c.clientName === b.client && !c.invoiceId && c.status === "open").length
    : 0;

  const cards = matchingCards();
  const chosen = cards.filter((c) => !b.excluded.has(c.id));
  const lines = buildLines(chosen, { combine: b.combine, rateOverrides: b.rates, vatRate });
  const t = totals(lines, b.extras, vatRate);
  const noPrice = lines.filter((l) => l.type === "item" && !l.unitExcl);
  const hours = round2(chosen.reduce((sum, c) => sum + (Number(c.labourHours) || 0) * Math.max(1, Number(c.crewCount) || 1), 0));
  const weekBtn = (off, label) => {
    const r = weekRange(new Date(), off);
    const on = b.from === toDateInput(r.start) && b.to === toDateInput(r.end);
    return `<button type="button" class="chip ${on ? "sel" : ""}" data-week="${off}">${label}</button>`;
  };

  el.innerHTML = `
    <div class="builder">
      <div class="panel">
        <h2 class="q">🧾 Weekly Client Invoice</h2>
        <h2 class="q">1. Client</h2>
        <select class="input" id="b-client">
          <option value="">— Choose client —</option>
          ${clientNames.map((n) => `<option value="${esc(n)}" ${b.client === n ? "selected" : ""}>${esc(n)}${pendingByClient[n] ? ` (${pendingByClient[n]} not invoiced)` : ""}</option>`).join("")}
        </select>

        <h2 class="q">2. Week</h2>
        <div class="chip-row wrap">${weekBtn(-1, "Last week")}${weekBtn(0, "This week")}${weekBtn(-2, "2 weeks ago")}</div>
        <div class="row">
          <label class="field"><span>From</span><input class="input" type="date" id="b-from" value="${b.from}" /></label>
          <label class="field"><span>To</span><input class="input" type="date" id="b-to" value="${b.to}" /></label>
        </div>
        <label class="check"><input type="checkbox" id="b-open" ${b.includeOpen ? "checked" : ""}/> <span>Also include cards still marked <em>Open</em> (job not marked done yet)</span></label>
      </div>

      ${b.client ? `
      <div class="panel">
        <h2 class="q">3. Job cards <small>(${chosen.length} of ${cards.length} ticked)</small></h2>
        ${!b.includeOpen && openInRange ? `<p class="muted">ℹ️ ${openInRange} open card(s) for this client are hidden until marked done – or tick “Also include Open” above.</p>` : ""}
        ${cards.length ? `
          <div class="pick-all"><button type="button" class="link" data-act="all">Tick all</button> · <button type="button" class="link" data-act="none">Untick all</button></div>
          <div class="pick-list">
          ${cards.map((c) => {
            const ct = cardTotals(c);
            return `<label class="pick">
              <input type="checkbox" data-card="${esc(c.id)}" ${b.excluded.has(c.id) ? "" : "checked"} />
              <span class="pick-main"><strong>${esc(c.number)}</strong> · ${esc(fmtDay(c.jobDate))}<br/>
              <small>${esc(c.siteName || "-")} · ${esc(c.department)} · ${ct.used} pcs used · ${esc(c.foremanName)}${c.workOrder ? ` · WO ${esc(c.workOrder)}` : ""}${c.labourHours ? ` · ${c.labourHours} h` : ""}</small></span>
              <span class="pill st-${c.status}">${esc(STATUSES[c.status].short)}</span>
            </label>`;
          }).join("")}</div>` : `<div class="empty">No job cards for ${esc(b.client)} in this date range.</div>`}
      </div>` : ""}

      ${chosen.length ? `
      <div class="panel">
        <h2 class="q">4. Check the invoice</h2>
        <div class="row wrap">
          <label class="check"><input type="checkbox" id="b-combine" ${b.combine ? "checked" : ""}/> Combine same items into one line</label>
        </div>
        ${noPrice.length ? `<div class="alert">⚠️ ${noPrice.length} item(s) have no price. Tap the price to set it.</div>` : ""}
        <div class="table-wrap">
        <table class="tbl inv-check">
          <thead><tr><th>Item</th><th class="num">Qty used</th><th class="num">Unit excl.</th><th class="num">Amount</th></tr></thead>
          <tbody>
          ${lines.map((l) => l.type === "head"
            ? `<tr class="sec"><td colspan="4">${esc(l.desc)}</td></tr>`
            : `<tr><td>${esc(l.desc)}<br/><small class="muted">${esc(l.code)}${b.combine ? " · " + esc(l.refs.join(", ")) : ""}</small></td>
                <td class="num">${l.qty}</td>
                <td class="num"><button type="button" class="rate ${l.unitExcl ? "" : "zero"} ${b.rates[l.code] !== undefined ? "edited" : ""}" data-rate="${esc(l.code)}" data-cur="${l.unitExcl}">${money(l.unitExcl)} ✎</button></td>
                <td class="num">${money(l.totalExcl)}</td></tr>`).join("")}
          </tbody>
        </table>
        </div>

        <h3 class="sub">Labour, call-out fees & other charges</h3>
        <div class="extras">
          ${b.extras.map((x, i) => `
            <div class="extra" data-x="${i}">
              <input class="input" data-xf="desc" value="${esc(x.desc)}" placeholder="Description" />
              <input class="input num" data-xf="qty" type="number" inputmode="decimal" step="0.5" min="0" value="${x.qty}" placeholder="Qty" aria-label="Quantity" />
              <input class="input num" data-xf="unitExcl" type="number" inputmode="decimal" step="0.01" min="0" value="${x.unitExcl}" placeholder="Rate excl." aria-label="Rate excl. VAT" />
              <button type="button" class="icon-btn" data-xdel="${i}" aria-label="Remove">🗑</button>
            </div>`).join("")}
          <div class="chip-row wrap">
            ${hours ? `<button type="button" class="chip chip-add" data-act="labour-cards">＋ Labour from job cards (${hours} h)</button>` : ""}
            <button type="button" class="chip chip-add" data-xadd="Call-out fee">＋ Call-out fee</button>
            <button type="button" class="chip chip-add" data-xadd="Labour (hours)">＋ Labour hours</button>
            <button type="button" class="chip chip-add" data-xadd="Travel (km)">＋ Travel km</button>
            <button type="button" class="chip chip-add" data-xadd="">＋ Other</button>
          </div>
        </div>

        <div class="row">
          <label class="field grow"><span>Client order / PO number <small>(optional)</small></span><input class="input" id="b-ref" value="${esc(b.reference)}" /></label>
        </div>
        <label class="field"><span>Note on invoice <small>(optional)</small></span><textarea class="input" id="b-notes" rows="2">${esc(b.notes)}</textarea></label>

        <div class="totals-box">
          <div><span>Subtotal excl. VAT</span><strong>${money(t.subtotal)}</strong></div>
          <div><span>VAT ${vatRate}%</span><strong>${money(t.vat)}</strong></div>
          <div class="grand"><span>Total</span><strong>${money(t.total)}</strong></div>
        </div>

        <div class="row wrap">
          <button type="button" class="btn btn-ghost btn-lg" data-act="preview">👁 Preview</button>
          <button type="button" class="btn btn-save btn-lg grow" data-act="create">✅ Create Invoice</button>
        </div>
        <p class="muted small">Creating the invoice gives it a number and locks the ticked job cards so they can't be billed twice.</p>
      </div>` : ""}
    </div>`;

  const rerender = () => renderBuilder(el);
  const resetPicks = () => { b.excluded.clear(); b.rates = {}; };

  el.querySelector("#b-client").onchange = (e) => { b.client = e.target.value; resetPicks(); rerender(); };
  el.querySelector("#b-from").onchange = (e) => { b.from = e.target.value || b.from; rerender(); };
  el.querySelector("#b-to").onchange = (e) => { b.to = e.target.value || b.to; rerender(); };
  el.querySelector("#b-open").onchange = (e) => { b.includeOpen = e.target.checked; rerender(); };
  el.querySelector("#b-combine")?.addEventListener("change", (e) => { b.combine = e.target.checked; rerender(); });
  el.querySelector("#b-ref")?.addEventListener("input", (e) => (b.reference = e.target.value));
  el.querySelector("#b-notes")?.addEventListener("input", (e) => (b.notes = e.target.value));

  el.querySelectorAll("[data-card]").forEach((cb) =>
    cb.addEventListener("change", () => {
      cb.checked ? b.excluded.delete(cb.dataset.card) : b.excluded.add(cb.dataset.card);
      rerender();
    })
  );
  el.querySelectorAll(".extra input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const x = b.extras[+inp.closest(".extra").dataset.x];
      x[inp.dataset.xf] = inp.dataset.xf === "desc" ? inp.value : round2(Number(inp.value) || 0);
      rerender();
    })
  );

  el.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.week !== undefined) {
      const r = weekRange(new Date(), +t.dataset.week);
      b.from = toDateInput(r.start);
      b.to = toDateInput(r.end);
      return rerender();
    }
    if (t.dataset.rate) {
      const v = await promptBox("Unit price (excl. VAT)", `Price for ${t.dataset.rate} on this invoice`, t.dataset.cur, { type: "number", inputmode: "decimal" });
      if (v !== null && v !== undefined && v !== "") {
        b.rates[t.dataset.rate] = round2(Number(v) || 0);
        const prod = state.catalog.find((p) => p.code === t.dataset.rate);
        if (prod && !prod.priceIncl && b.rates[t.dataset.rate] > 0) {
          prod.priceIncl = round2(b.rates[t.dataset.rate] * (1 + (Number(state.settings.vatRate) || 0) / 100));
          if (!prod.localOnly) prod.dirty = true;
          await save("catalog");
          toast("Price also saved to the parts list – publish it in Settings", "info", 4000);
        }
        rerender();
      }
      return;
    }
    if (t.dataset.xadd !== undefined) {
      const fee = t.dataset.xadd === "Call-out fee" ? Number(state.settings.callOutFee) || 0 : 0;
      b.extras.push({ desc: t.dataset.xadd, qty: 1, unitExcl: fee });
      return rerender();
    }
    if (t.dataset.xdel !== undefined) {
      b.extras.splice(+t.dataset.xdel, 1);
      return rerender();
    }
    switch (t.dataset.act) {
      case "labour-cards": {
        const refs = chosen.filter((c) => c.labourHours).map((c) => c.number).join(", ");
        b.extras.push({ desc: `Labour – man-hours on site (${refs})`, qty: hours, unitExcl: Number(state.settings.labourRate) || 0 });
        return rerender();
      }
      case "all": b.excluded.clear(); return rerender();
      case "none": cards.forEach((c) => b.excluded.add(c.id)); return rerender();
      case "preview": {
        const draft = draftInvoice(chosen, lines, t, "DRAFT");
        return modal({ title: "Invoice preview", html: `<div class="paper">${invoiceDocHTML(draft)}</div>`, wide: true, buttons: [{ label: "Close", value: true, cls: "btn-primary" }] });
      }
      case "create": return createInvoice(chosen, lines);
    }
  };
}

function draftInvoice(chosen, lines, _t, number) {
  const vatRate = Number(state.settings.vatRate) || 0;
  const tt = totals(lines, b.extras, vatRate);
  const c = findClient(b.client) || {};
  return {
    id: uuid(),
    number,
    status: "issued",
    createdAt: new Date().toISOString(),
    invoiceDate: new Date().toISOString(),
    clientName: b.client,
    client: { email: c.email || "", phone: c.phone || "", vatNo: c.vatNo || "", address: c.address || "" },
    from: parseDateInput(b.from).toISOString(),
    to: parseDateInput(b.to, true).toISOString(),
    cardIds: chosen.map((x) => x.id),
    cardNumbers: chosen.map((x) => x.number),
    workOrders: [...new Set(chosen.map((x) => x.workOrder).filter(Boolean))],
    combine: b.combine,
    lines,
    extras: b.extras.filter((x) => x.desc && x.qty).map((x) => ({ ...x, totalExcl: round2(x.qty * x.unitExcl) })),
    vatRate,
    ...tt,
    reference: b.reference.trim(),
    notes: b.notes.trim(),
  };
}

async function createInvoice(chosen, lines) {
  const zero = lines.filter((l) => l.type === "item" && !l.unitExcl).length;
  const msg = `${chosen.length} job card(s) for ${b.client} will be locked on one invoice.${zero ? `\n\n⚠️ ${zero} item(s) are R 0.00.` : ""}`;
  if (!(await confirmBox("Create invoice?", msg, "Create invoice", "Not yet"))) return;
  const inv = draftInvoice(chosen, lines, null, await nextInvoiceNumber());
  state.invoices.unshift(inv);
  await save("invoices");
  for (const c of chosen) {
    c.invoiceId = inv.id;
    c.invoiceNumber = inv.number;
    c.statusBeforeInvoice = c.status;
    c.status = "invoiced";
    c.history = [...(c.history || []), { at: new Date().toISOString(), what: `Added to invoice ${inv.number}` }];
    await upsertCard(c);
  }
  flushQueue();
  Object.assign(b, { excluded: new Set(), rates: {}, extras: [], reference: "", notes: "" });
  toast(`Invoice ${inv.number} created ✓`);
  go("office", `inv/${inv.id}`);
}

// ======================================================================= INVOICES
function renderInvoiceList(el) {
  const list = state.invoices;
  el.innerHTML = list.length
    ? `<div class="jc-list">${list.map((inv) => `
        <button type="button" class="jc" data-inv="${esc(inv.id)}">
          <div class="jc-top"><span class="jc-num">${esc(inv.number)}</span><span class="pill inv-${inv.status}">${esc({ issued: "Issued", paid: "Paid", void: "Void" }[inv.status] || inv.status)}</span></div>
          <div class="jc-client">${esc(inv.clientName)}</div>
          <div class="jc-meta">${esc(fmtDate(inv.from))} – ${esc(fmtDate(inv.to))} · ${inv.cardNumbers.length} job cards · <strong>${money(inv.total)}</strong></div>
        </button>`).join("")}</div>
       <div class="row"><button type="button" class="btn btn-ghost" data-act="csv">⬇ Download invoices list (CSV)</button></div>`
    : `<div class="empty big">No invoices yet.<br/><button type="button" class="btn btn-primary btn-lg" data-sub2="invoice">🧾 Build this week's invoice</button></div>`;
  el.onclick = (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.inv) return go("office", `inv/${t.dataset.inv}`);
    if (t.dataset.sub2) return go("office", t.dataset.sub2);
    if (t.dataset.act === "csv") {
      const rows = [["Invoice", "Date", "Client", "From", "To", "Job cards", "Subtotal excl", "VAT", "Total", "Status"]];
      for (const i of list) rows.push([i.number, fmtDate(i.invoiceDate), i.clientName, fmtDate(i.from), fmtDate(i.to), i.cardNumbers.join(" "), i.subtotal, i.vat, i.total, i.status]);
      downloadFile(`midnight-spares-invoices-${toDateInput()}.csv`, toCSV(rows), "text/csv");
    }
  };
}

function renderSavedInvoice(el, id) {
  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) return renderInvoiceList(el);
  el.innerHTML = `
    <button type="button" class="btn btn-ghost back" data-act="back">← All invoices</button>
    <div class="inv-actions">
      <button type="button" class="btn btn-primary btn-lg" data-act="print">🖨 Print / Save as PDF</button>
      <button type="button" class="btn btn-mail" data-act="email">✉️ Email</button>
      <button type="button" class="btn btn-wa" data-act="wa">💬 WhatsApp</button>
      <button type="button" class="btn btn-ghost" data-act="copy">📋 Copy summary</button>
      <button type="button" class="btn btn-ghost" data-act="csv">⬇ CSV</button>
      ${inv.status === "issued" ? `<button type="button" class="btn btn-ghost" data-act="paid">💰 Mark paid</button>` : ""}
      ${inv.status === "paid" ? `<button type="button" class="btn btn-ghost" data-act="unpaid">Mark unpaid</button>` : ""}
      ${inv.status !== "void" ? `<button type="button" class="btn btn-danger" data-act="void">Void invoice</button>` : ""}
    </div>
    <p class="muted small">Tip: to email a PDF, tap Print → “Save as PDF”, then attach the file to the email.</p>
    <div class="paper">${invoiceDocHTML(inv)}</div>`;

  el.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const client = findClient(inv.clientName) || {};
    switch (t.dataset.act) {
      case "back": return go("office", "invoices");
      case "print": return printInvoice(inv);
      case "email": {
        const to = [client.email].filter(isValidEmail).join(",");
        const body = `Good day,\n\nPlease find our invoice ${inv.number} for ${fmtDate(inv.from)} – ${fmtDate(inv.to)} attached.\n\n${invoiceText(inv)}\n\nKind regards\n${state.settings.tradingAs || state.settings.companyName}`;
        if (openEmail({ to, subject: `Invoice ${inv.number} – ${state.settings.tradingAs || state.settings.companyName}`, body })) {
          await copyText(body);
          toast("Long invoice – full text copied. Paste it into the email.", "info", 5000);
        }
        return;
      }
      case "wa": return openWhatsApp(invoiceText(inv), client.phone || "");
      case "copy": return (await copyText(invoiceText(inv))) && toast("Invoice summary copied ✓");
      case "csv": {
        const rows = [["Invoice", inv.number], ["Client", inv.clientName], ["Period", `${fmtDate(inv.from)} - ${fmtDate(inv.to)}`], [], ["Code", "Description", "Qty", "Unit excl", "Amount excl", "Job cards"]];
        for (const l of inv.lines) if (l.type === "item") rows.push([l.code, l.desc, l.qty, l.unitExcl, l.totalExcl, (l.refs || []).join(" ")]);
        for (const x of inv.extras || []) rows.push(["", x.desc, x.qty, x.unitExcl, x.totalExcl]);
        rows.push([], ["", "Subtotal", "", "", inv.subtotal], ["", `VAT ${inv.vatRate}%`, "", "", inv.vat], ["", "Total", "", "", inv.total]);
        return downloadFile(`${inv.number}.csv`, toCSV(rows), "text/csv");
      }
      case "paid":
      case "unpaid":
        inv.status = t.dataset.act === "paid" ? "paid" : "issued";
        await save("invoices");
        return renderSavedInvoice(el, id);
      case "void": {
        if (!(await confirmBox("Void this invoice?", "The invoice stays in the list marked VOID, and its job cards are unlocked so they can go on a new invoice.", "Void it", "Keep", true))) return;
        inv.status = "void";
        await save("invoices");
        for (const c of state.jobCards.filter((x) => x.invoiceId === inv.id)) {
          c.invoiceId = null;
          c.invoiceNumber = "";
          c.status = c.statusBeforeInvoice || "completed";
          c.history = [...(c.history || []), { at: new Date().toISOString(), what: `Invoice ${inv.number} voided` }];
          await upsertCard(c);
        }
        flushQueue();
        toast("Invoice voided – job cards unlocked");
        return renderSavedInvoice(el, id);
      }
    }
  };
}

// ======================================================================= SETTINGS
let catSearch = "";

function renderSettings(el) {
  const s = state.settings;
  // remember which sections were open so re-drawing doesn't fold them away
  const wasOpen = [...el.querySelectorAll("details.panel")].map((d) => d.open);
  const scrollY = window.scrollY;
  const sync = syncStatus();
  const f = (key, label, opts = {}) => {
    const v = s[key] ?? "";
    if (opts.area) return `<label class="field"><span>${label}</span><textarea class="input" data-set="${key}" rows="${opts.rows || 3}" placeholder="${esc(opts.ph || "")}">${esc(v)}</textarea></label>`;
    return `<label class="field"><span>${label}</span><input class="input" data-set="${key}" type="${opts.type || "text"}" ${opts.im ? `inputmode="${opts.im}"` : ""} value="${esc(v)}" placeholder="${esc(opts.ph || "")}" ${opts.max ? `maxlength="${opts.max}"` : ""}/></label>`;
  };
  const tog = (key, label) => `<label class="check"><input type="checkbox" data-set="${key}" ${s[key] ? "checked" : ""}/> ${label}</label>`;

  el.innerHTML = `
  <div class="settings">
    <details class="panel" open>
      <summary>🏢 Company & invoice details</summary>
      ${f("companyName", "Company name")}
      ${f("tradingAs", "Trading as")}
      ${f("companyAddress", "Address", { area: true, rows: 3 })}
      <div class="row">${f("companyPhone", "Phone", { type: "tel" })}${f("companyEmail", "Email", { type: "email" })}</div>
      <div class="row">${f("companyVatNo", "VAT number")}${f("vatRate", "VAT %", { type: "number", im: "decimal" })}</div>
      ${f("bankDetails", "Banking details (printed on invoice)", { area: true, rows: 4, ph: "Bank: …\nAccount name: …\nAccount no: …\nBranch code: …" })}
      ${f("invoiceTerms", "Payment terms", { area: true, rows: 2 })}
      <div class="row">${f("invoicePrefix", "Invoice prefix", { max: 8 })}${f("callOutFee", "Default call-out fee (excl. VAT)", { type: "number", im: "decimal" })}</div>
      ${f("labourRate", "Labour rate per man-hour (excl. VAT)", { type: "number", im: "decimal" })}
      ${tog("combineInvoiceLines", "Combine same items into one invoice line (default)")}
    </details>

    <details class="panel">
      <summary>📤 Sending & job card numbers</summary>
      ${f("officeEmail", "Office email (job cards are emailed here)", { type: "email", ph: "office@example.co.za" })}
      ${f("officeWhatsApp", "Office WhatsApp number", { type: "tel", ph: "082 123 4567" })}
      <div class="row">${f("jobPrefix", "Job card prefix", { max: 6 })}${f("deviceCode", "This phone's letter (optional)", { max: 2, ph: "e.g. B" })}</div>
      <p class="muted small">Using more than one phone? Give each phone its own letter (A, B, C…) so two phones offline never make the same number: MS-2026-B001.</p>
      ${tog("showPricesToCrew", "Show prices to the crew on job cards")}
    </details>

    <details class="panel">
      <summary>👷 Crew (${state.workers.length})</summary>
      ${listEditor("workers", state.workers.map((w) => ({ id: w.id, label: w.name })))}
      <button type="button" class="btn btn-ghost" data-add="workers">＋ Add person</button>
    </details>

    <details class="panel">
      <summary>🏷 Departments (${state.departments.length})</summary>
      ${listEditor("departments", state.departments.map((d) => ({ id: d.id, label: `${d.icon || ""} ${d.name}` })))}
      <button type="button" class="btn btn-ghost" data-add="departments">＋ Add department</button>
    </details>

    <details class="panel">
      <summary>🏢 Clients & sites (${state.clients.length})</summary>
      <div class="list-ed">
        ${state.clients.map((c) => `<div class="le-row"><span>${esc(c.name)}<small>${c.sites.length} sites${c.email ? " · " + esc(c.email) : ""}</small></span>
          <button type="button" class="btn btn-ghost btn-sm" data-client-edit="${esc(c.id)}">Edit</button></div>`).join("")}
      </div>
      <button type="button" class="btn btn-ghost" data-client-edit="new">＋ Add client</button>
    </details>

    <details class="panel" id="catalog-panel">
      <summary>🔧 Spares & prices (${state.catalog.length})</summary>
      <div class="publish-bar ${unpublishedCount() ? "pending" : ""}">
        <div>
          <strong>${unpublishedCount() ? `${unpublishedCount()} change(s) only on this phone` : "Parts list is up to date ✓"}</strong>
          <small>Shared list: ${state.meta.catalogVersion ? esc(fmtDate(state.meta.catalogVersion)) + " " + esc(new Date(state.meta.catalogVersion).toTimeString().slice(0, 5)) : "not loaded yet"}${state.meta.lastPublished ? ` · last published from this phone ${esc(fmtDate(state.meta.lastPublished))}` : ""}</small>
        </div>
        <div class="row wrap">
          <button type="button" class="btn btn-save" data-act="publish" ${unpublishedCount() ? "" : "disabled"}>📤 Publish to all phones</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="check-catalog">🔄 Check for updates</button>
        </div>
      </div>
      <p class="muted small">Prices are the selling price <strong>incl. VAT</strong> (as in Odyssey). Invoices show them excl. VAT. ⭐ = on the crew's Quick Spares strip. <span class="tag">new</span> / <span class="tag">changed</span> = not yet shared with other phones.</p>
      <input class="input search" type="search" id="cat-search" value="${esc(catSearch)}" placeholder="🔍 Find a product" />
      <div class="cat-ed" id="cat-ed">${catalogRows()}</div>
      <div class="row wrap">
        <button type="button" class="btn btn-ghost" data-act="add-product">＋ Add product</button>
        <button type="button" class="btn btn-ghost" data-act="add-category">＋ Add category</button>
        <label class="btn btn-ghost">⬆ Import products CSV<input type="file" accept=".csv,text/csv" id="import-csv" hidden /></label>
        <button type="button" class="btn btn-ghost" data-act="export-catalog">⬇ Export products CSV</button>
      </div>
      <p class="muted small">Import: in Odyssey/Excel save the product list as <em>CSV</em>. Columns used: Product code, Product description, Selling price inclusive, Stock on hand, Sub 2 department description. Existing codes are updated, new ones added.</p>
    </details>

    <details class="panel">
      <summary>🔒 Security</summary>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-act="change-pin">Change office PIN</button>
        ${f("autoLockMinutes", "Auto-lock after (minutes)", { type: "number", im: "numeric" })}
      </div>
    </details>

    <details class="panel">
      <summary>☁️ Cloud & sharing (optional)</summary>
      <h3 class="sub">Share the parts list with all phones</h3>
      <p class="muted small">Needs GITHUB_TOKEN, GITHUB_REPO and CATALOG_PUBLISH_KEY on Netlify (see README). Type the same publish key here on the office phone only.</p>
      ${f("publishKey", "Publish key (same as CATALOG_PUBLISH_KEY)", { type: "password" })}
      <h3 class="sub">Send job cards to a database</h3>
      <p class="muted small">Off = everything stays on this phone (back it up below). On = job cards are also sent to your Supabase database through Netlify when there is signal. See README for setup.</p>
      ${tog("syncEnabled", "Switch on cloud sync")}
      ${f("syncKey", "Sync key (same as SYNC_SHARED_KEY on Netlify)", { type: "password" })}
      <div class="row wrap">
        <button type="button" class="btn btn-ghost" data-act="test-sync">Test connection</button>
        <button type="button" class="btn btn-ghost" data-act="sync-now">Send now (${sync.pending} waiting)</button>
      </div>
      ${sync.lastError ? `<div class="alert">Last error: ${esc(sync.lastError)}</div>` : ""}
    </details>

    <details class="panel">
      <summary>💾 Backup & export</summary>
      <p class="muted small">Data lives on this phone. Download a backup every week and keep it safe (email it to yourself or save to Google Drive).</p>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-act="backup">⬇ Download full backup</button>
        <label class="btn btn-ghost">⬆ Restore backup<input type="file" accept=".json,application/json" id="restore" hidden /></label>
        <button type="button" class="btn btn-ghost" data-act="export-cards">⬇ Job cards CSV</button>
      </div>
      <p class="muted small">Last backup: ${state.meta.lastBackup ? esc(fmtDate(state.meta.lastBackup)) : "never"}</p>
    </details>
  </div>`;

  if (wasOpen.length) {
    el.querySelectorAll("details.panel").forEach((d, i) => (d.open = !!wasOpen[i]));
    window.scrollTo({ top: scrollY });
  }

  // ---- simple fields: save on change
  el.querySelectorAll("[data-set]").forEach((inp) =>
    inp.addEventListener("change", async () => {
      const k = inp.dataset.set;
      let v = inp.type === "checkbox" ? inp.checked : inp.value;
      if (inp.type === "number") v = Number(v) || 0;
      if (k === "deviceCode") v = String(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (k === "vatRate" && (v < 0 || v > 50)) return toast("VAT % looks wrong", "err");
      s[k] = v;
      await save("settings");
      toast("Saved ✓");
      if (k === "syncEnabled" && v) flushQueue();
    })
  );

  const catEd = el.querySelector("#cat-ed");
  el.querySelector("#cat-search").addEventListener("input", (e) => {
    catSearch = e.target.value;
    catEd.innerHTML = catalogRows();
  });
  catEd.addEventListener("click", (e) => {
    const b2 = e.target.closest("[data-add-in]");
    if (b2) addProduct(el, b2.dataset.addIn);
  });
  catEd.addEventListener("change", async (e) => {
    const row = e.target.closest("[data-pcode]");
    if (!row) return;
    const p = state.catalog.find((x) => x.code === row.dataset.pcode);
    if (e.target.dataset.pf === "priceIncl") {
      p.priceIncl = round2(Number(e.target.value) || 0);
      row.querySelector(".excl").textContent = `excl. ${money(exclFromIncl(p.priceIncl, s.vatRate))}`;
    } else if (e.target.dataset.pf === "quick") p.quick = e.target.checked;
    else if (e.target.dataset.pf === "active") p.active = e.target.checked;
    if (!p.localOnly) p.dirty = true;
    await save("catalog");
    toast("Saved ✓ – tap Publish to share it");
    refreshPublishBar(el);
  });

  el.querySelector("#import-csv").addEventListener("change", (e) => importCatalogCSV(e.target.files[0], el));
  el.querySelector("#restore").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!(await confirmBox("Restore backup?", `This replaces the data on this phone with the backup from ${data.exportedAt ? fmtDate(data.exportedAt) : "the file"}.`, "Restore", "Cancel", true))) return;
      await importBackup(data);
      toast("Backup restored ✓");
    } catch (err) {
      toast(err.message || "Could not read that file", "err", 5000);
    }
  });

  el.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const ds = t.dataset;
    if (ds.add) return addListItem(ds.add, el);
    if (ds.leEdit) return editListItem(ds.list, ds.leEdit, el);
    if (ds.leDel) return deleteListItem(ds.list, ds.leDel, el);
    if (ds.clientEdit) return editClient(ds.clientEdit, el);
    switch (ds.act) {
      case "change-pin": {
        const p1 = await promptBox("New office PIN", "4 to 8 numbers", "", { type: "password", inputmode: "numeric" });
        if (!p1) return;
        const p2 = await promptBox("Type it again", "Confirm new PIN", "", { type: "password", inputmode: "numeric" });
        if (p1 !== p2) return toast("PINs did not match", "err");
        try {
          await changeOfficePin(p1);
          toast("PIN changed ✓");
          renderOffice(root);
        } catch (err) {
          toast(err.message, "err");
        }
        return;
      }
      case "test-sync": {
        try {
          const r = await fetch("/.netlify/functions/sync-job-card", { cache: "no-store" });
          const d = await r.json();
          toast(d.configured ? `Server is set up ✓${d.keyRequired ? " (sync key required)" : ""}` : "Server reached, but database variables are missing on Netlify", d.configured ? "ok" : "err", 5000);
        } catch {
          toast("Could not reach the sync function. Is the site deployed on Netlify?", "err", 5000);
        }
        return;
      }
      case "sync-now":
        await flushQueue();
        return renderSettings(el);
      case "backup": {
        downloadFile(`midnight-spares-backup-${toDateInput()}.json`, JSON.stringify(exportBackup(), null, 1), "application/json");
        state.meta.lastBackup = new Date().toISOString();
        await save("meta");
        return toast("Backup downloaded ✓");
      }
      case "export-cards": {
        const rows = [["Job card", "Job date", "Status", "Job type", "Department", "Client", "Site", "Location", "Foreman", "Code", "Item", "Qty taken", "Qty used", "Unit price incl", "Invoice", "Notes", "Work order", "Hours on site", "Crew", "Vehicle", "Number typed by hand"]];
        for (const c of state.jobCards)
          for (const it of c.items)
            rows.push([c.number, new Date(c.jobDate).toLocaleString("en-ZA"), c.status, c.jobType, c.department, c.clientName, c.siteName, c.locationNote, c.foremanName, it.code, it.name, it.qtyTaken, it.qtyUsed ?? it.qtyTaken, it.unitPriceIncl, c.invoiceNumber || "", c.notes, c.workOrder || "", c.labourHours || "", c.crewCount || "", c.vehicleReg || "", c.numberTyped ? "Y" : ""]);
        return downloadFile(`midnight-spares-job-cards-${toDateInput()}.csv`, toCSV(rows), "text/csv");
      }
      case "export-catalog": {
        const rows = [["Product code", "Product description", "Sub 2 department description", "Selling price inclusive", "Stock on hand", "Quick", "Active"]];
        for (const p of state.catalog) rows.push([p.code, p.name, p.category, p.priceIncl, p.stock, p.quick ? "Y" : "", p.active === false ? "N" : "Y"]);
        return downloadFile(`midnight-spares-products-${toDateInput()}.csv`, toCSV(rows), "text/csv");
      }
      case "add-category": {
        const name = await promptBox("New category", "Category name", "", { placeholder: "e.g. Clamps" });
        if (name && !state.categories.includes(name)) {
          state.categories.push(name);
          await save("categories");
          state.meta.categoriesDirty = true;
          await save("meta");
          toast("Category added ✓");
          renderSettings(el);
        }
        return;
      }
      case "add-product":
        return addProduct(el);
      case "publish": {
        if (!state.settings.publishKey) return toast("Type the publish key first (Settings → Cloud & sharing)", "err", 5000);
        t.disabled = true;
        t.textContent = "Publishing…";
        try {
          const r = await publishCatalog();
          toast(`Published ✓ ${r.products} parts – other phones get it within a minute`, "ok", 5000);
        } catch (err) {
          toast(err.message, "err", 6000);
        }
        return renderSettings(el);
      }
      case "check-catalog": {
        const r = await checkForCatalogUpdate();
        toast(!r.ok ? (r.reason === "offline" ? "No signal" : "Could not reach the shared parts list") : r.updated ? "Parts list updated ✓" : "Already up to date ✓", r.ok ? "ok" : "err");
        return renderSettings(el);
      }
    }
  };
}

function catalogRows() {
  const q = catSearch.trim().toLowerCase();
  const vat = state.settings.vatRate;
  const list = state.catalog.filter((p) => !q || `${p.name} ${p.code} ${p.category}`.toLowerCase().includes(q));
  if (!list.length && q) return `<div class="empty">No products found.</div>`;
  const byCat = {};
  if (!q) for (const c of state.categories) byCat[c] = [];
  for (const p of list) (byCat[p.category] ||= []).push(p);
  return Object.keys(byCat)
    .sort()
    .map((cat) => `
      <div class="ce-cat"><span>${CATEGORY_ICONS[cat] || "▫️"} ${esc(cat)} <small>(${byCat[cat].length})</small></span><button type="button" class="ce-add" data-add-in="${esc(cat)}">＋ Add part here</button></div>
      ${byCat[cat].map((p) => `
        <div class="ce-row ${p.active === false ? "off" : ""}" data-pcode="${esc(p.code)}">
          <div class="ce-name">${p.localOnly ? '<span class="tag">new</span> ' : p.dirty ? '<span class="tag">changed</span> ' : ""}${esc(p.name)}<small>${esc(p.code)} · stock ${p.stock ?? "-"}${p.addedBy ? ` · added by ${esc(p.addedBy)}` : ""}</small></div>
          <label class="ce-price"><span class="sr">Price incl. VAT</span>R <input class="input num" type="number" inputmode="decimal" step="0.01" min="0" data-pf="priceIncl" value="${p.priceIncl}" /><small class="excl">excl. ${money(exclFromIncl(p.priceIncl, vat))}</small></label>
          <label class="ce-tog" title="Quick Spares"><input type="checkbox" data-pf="quick" ${p.quick ? "checked" : ""}/> ⭐</label>
          <label class="ce-tog" title="Show to crew"><input type="checkbox" data-pf="active" ${p.active === false ? "" : "checked"}/> On</label>
        </div>`).join("")}`)
    .join("");
}

function listEditor(list, rows) {
  return `<div class="list-ed">${rows.map((r) => `
    <div class="le-row"><span>${esc(r.label)}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-list="${list}" data-le-edit="${esc(r.id)}">Rename</button>
      <button type="button" class="icon-btn" data-list="${list}" data-le-del="${esc(r.id)}" aria-label="Delete">🗑</button>
    </div>`).join("")}</div>`;
}

async function addListItem(list, el) {
  if (list === "workers") {
    const name = await promptBox("Add person", "Name and surname");
    if (!name) return;
    state.workers.push({ id: uuid(), name });
  } else {
    const name = await promptBox("Add department", "Department name", "", { placeholder: "e.g. Sewer Repairs" });
    if (!name) return;
    const icon = (await promptBox("Icon (optional)", "One emoji for the big button", "📁")) || "📁";
    state.departments.push({ id: uuid(), name, icon });
  }
  await save(list);
  toast("Added ✓");
  renderSettings(el);
}

async function editListItem(list, id, el) {
  const item = state[list].find((x) => x.id === id);
  if (!item) return;
  const name = await promptBox("Rename", "New name", item.name);
  if (!name) return;
  item.name = name;
  if (list === "departments") {
    const icon = await promptBox("Icon", "One emoji for the big button", item.icon || "📁");
    if (icon) item.icon = icon;
  }
  await save(list);
  toast("Saved ✓");
  renderSettings(el);
}

async function deleteListItem(list, id, el) {
  const item = state[list].find((x) => x.id === id);
  if (!item || !(await confirmBox("Delete?", `Remove “${item.name}” from the list? Old job cards keep the name.`, "Delete", "Keep", true))) return;
  state[list] = state[list].filter((x) => x.id !== id);
  await save(list);
  renderSettings(el);
}

async function editClient(id, el) {
  const isNew = id === "new";
  const c = isNew ? { id: uuid(), name: "", email: "", phone: "", vatNo: "", address: "", sites: [] } : state.clients.find((x) => x.id === id);
  if (!c) return;
  const res = await modal({
    title: isNew ? "Add client" : "Edit client",
    html: `
      <label class="field"><span>Client name</span><input class="input" id="c-name" value="${esc(c.name)}" /></label>
      <label class="field"><span>Sites (one per line)</span><textarea class="input" id="c-sites" rows="4">${esc(c.sites.join("\n"))}</textarea></label>
      <label class="field"><span>Email (for invoices)</span><input class="input" id="c-email" type="email" value="${esc(c.email)}" /></label>
      <label class="field"><span>WhatsApp / phone</span><input class="input" id="c-phone" type="tel" value="${esc(c.phone)}" /></label>
      <label class="field"><span>Client VAT number</span><input class="input" id="c-vat" value="${esc(c.vatNo)}" /></label>
      <label class="field"><span>Billing address</span><textarea class="input" id="c-addr" rows="3">${esc(c.address)}</textarea></label>`,
    buttons: [
      ...(isNew ? [] : [{ label: "Delete", value: "delete", cls: "btn-danger" }]),
      { label: "Cancel", value: null },
      {
        label: "Save",
        cls: "btn-primary",
        value: (w) => {
          const name = w.querySelector("#c-name").value.trim();
          if (!name) { toast("Client name is needed", "err"); return undefined; }
          const email = w.querySelector("#c-email").value.trim();
          if (email && !isValidEmail(email)) { toast("Email address looks wrong", "err"); return undefined; }
          return {
            name, email,
            phone: w.querySelector("#c-phone").value.trim(),
            vatNo: w.querySelector("#c-vat").value.trim(),
            address: w.querySelector("#c-addr").value.trim(),
            sites: [...new Set(w.querySelector("#c-sites").value.split("\n").map((s) => s.trim()).filter(Boolean))],
          };
        },
      },
    ],
  });
  if (!res) return;
  if (res === "delete") {
    if (!(await confirmBox("Delete client?", `Remove ${c.name}? Old job cards and invoices are kept.`, "Delete", "Keep", true))) return;
    state.clients = state.clients.filter((x) => x.id !== c.id);
  } else {
    const oldName = c.name;
    Object.assign(c, res);
    if (isNew) state.clients.push(c);
    // Rename on open (un-invoiced) cards too, so the invoice builder finds them
    if (!isNew && oldName !== c.name) {
      for (const card of state.jobCards.filter((j) => j.clientName === oldName && !j.invoiceId)) {
        card.clientName = c.name;
        await upsertCard(card);
      }
    }
  }
  await save("clients");
  toast("Saved ✓");
  renderSettings(el);
}

async function addProduct(el, presetCat = "") {
  const res = await modal({
    title: "Add product",
    html: `
      <label class="field"><span>Description</span><input class="input" id="p-name" placeholder="e.g. 110mm HDPE Elbow 90°" /></label>
      <label class="field"><span>Code</span><input class="input" id="p-code" placeholder="e.g. HDE110" /></label>
      <label class="field"><span>Category</span><select class="input" id="p-cat">${state.categories.map((c) => `<option ${c === presetCat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>Selling price incl. VAT (R)</span><input class="input" id="p-price" type="number" inputmode="decimal" step="0.01" /></label>
      <label class="check"><input type="checkbox" id="p-quick" /> ⭐ Put on Quick Spares</label>`,
    buttons: [
      { label: "Cancel", value: null },
      {
        label: "Add",
        cls: "btn-primary",
        value: (w) => {
          const name = w.querySelector("#p-name").value.trim();
          let code = w.querySelector("#p-code").value.trim().toUpperCase();
          if (!name) { toast("Description is needed", "err"); return undefined; }
          if (!code) code = "NEW-" + Date.now().toString(36).toUpperCase();
          if (state.catalog.some((p) => p.code === code)) { toast("That code already exists", "err"); return undefined; }
          return { code, name, category: w.querySelector("#p-cat").value, priceIncl: round2(Number(w.querySelector("#p-price").value) || 0), costExcl: 0, stock: 0, barcode: "", quick: w.querySelector("#p-quick").checked, active: true, localOnly: true, addedBy: "Office", addedAt: new Date().toISOString() };
        },
      },
    ],
  });
  if (!res) return;
  state.catalog.push(res);
  await save("catalog");
  toast("Part added ✓ – tap Publish to send it to all phones", "ok", 4000);
  renderSettings(el);
}

async function importCatalogCSV(file, el) {
  if (!file) return;
  const rows = parseCSV(await file.text());
  if (rows.length < 2) return toast("That file looks empty", "err");
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iCode = col("product code", "code");
  const iName = col("product description", "description", "name");
  const iPrice = col("selling price inclusive", "price incl", "selling price", "price");
  const iStock = col("stock on hand", "stock");
  const iCat = col("sub 2 department description", "category");
  if (iCode < 0 || iName < 0) return toast("Could not find 'Product code' and 'Product description' columns", "err", 5000);
  let added = 0, updated = 0;
  for (const r of rows.slice(1)) {
    const code = (r[iCode] || "").trim();
    if (!code) continue;
    const price = iPrice >= 0 ? round2(Number(String(r[iPrice]).replace(/[^\d.]/g, "")) || 0) : undefined;
    const cat = iCat >= 0 ? (r[iCat] || "").trim() : "";
    if (cat && !state.categories.includes(cat)) state.categories.push(cat);
    const p = state.catalog.find((x) => x.code === code);
    if (p) {
      p.name = (r[iName] || p.name).trim();
      if (price !== undefined) p.priceIncl = price;
      if (iStock >= 0) p.stock = toInt(r[iStock], p.stock);
      if (cat) p.category = cat;
      if (!p.localOnly) p.dirty = true;
      updated++;
    } else {
      state.catalog.push({ code, name: (r[iName] || code).trim(), category: cat || "Other", priceIncl: price || 0, costExcl: 0, stock: iStock >= 0 ? toInt(r[iStock], 0) : 0, barcode: "", quick: false, active: true, localOnly: true, addedBy: "CSV import" });
      if (!cat && !state.categories.includes("Other")) state.categories.push("Other");
      added++;
    }
  }
  await save("catalog");
  await save("categories");
  toast(`Import done: ${added} added, ${updated} updated ✓`, "ok", 5000);
  renderSettings(el);
}

function refreshPublishBar(el) {
  const bar = el.querySelector(".publish-bar");
  if (!bar) return;
  const n = unpublishedCount();
  bar.classList.toggle("pending", !!n);
  bar.querySelector("strong").textContent = n ? `${n} change(s) only on this phone` : "Parts list is up to date ✓";
  bar.querySelector('[data-act="publish"]').disabled = !n;
}
