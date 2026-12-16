// FIELD VIEW – New Job Card in 5 quick steps.
import { state, save, peekJobNumber, nextJobNumber, upsertCard, addWorker, addClient, getCard, usageCounts } from "../store.js";
import { esc, uuid, toLocalInput, fmtDateTime, money, toInt, sizeOf, debounce } from "../util.js";
import { toast, modal, promptBox, confirmBox } from "../ui.js";
import { CATEGORY_ICONS } from "../seed.js";
import { JOB_TYPES } from "../share.js";
import { shareButtonsHTML, wireShareButtons } from "../cardShare.js";
import { flushQueue } from "../sync.js";
import { go } from "../main.js";
import { isOfficeUnlocked } from "../pin.js";

const STEPS = ["Who & When", "Department", "Client & Site", "Spares", "Check & Save"];
const MAX_QTY = 999;
const LOCATION_HINTS = ["Main line burst", "Service connection leak", "Valve replacement", "Hydrant repair", "Meter connection", "Near gate", "Road crossing"];

let root;

function newDraft() {
  return {
    id: uuid(),
    step: 1,
    jobDate: toLocalInput(new Date()),
    dateEdited: false,
    jobType: "",
    foremanName: state.meta.lastForeman || "",
    department: "",
    clientName: "",
    siteName: "",
    locationNote: "",
    notes: "",
    items: {}, // code → qty
    tab: "Couplings",
    search: "",
    manualNumber: "", // typed from a paper job card book – blank = automatic
    workOrder: "",
    labourHours: "",
    vehicleReg: "",
    crewCount: "",
  };
}

const draft = () => state.draft;
const persist = debounce(() => save("draft"), 250);

function ensureDraft() {
  if (!state.draft || state.draft.done) return;
  // Keep the time "now" for a fresh card that hasn't been back-dated
  if (!state.draft.dateEdited && state.draft.step === 1) state.draft.jobDate = toLocalInput(new Date());
}

export function renderNewCard(el) {
  root = el;
  if (!state.draft) {
    state.draft = newDraft();
    save("draft");
  }
  ensureDraft();
  if (state.draft.done) return renderDone();
  renderStep();
}

// ---------------------------------------------------------------- layout
function renderStep() {
  const d = draft();
  const body = [step1, step2, step3, step4, step5][d.step - 1]();
  const canNext = validStep(d.step);
  root.innerHTML = `
    <section class="wizard">
      <div class="progress" aria-label="Step ${d.step} of 5">
        ${STEPS.map((s, i) => `<button type="button" class="dot ${i + 1 === d.step ? "on" : ""} ${i + 1 < d.step ? "done" : ""}" data-goto="${i + 1}" ${i + 1 > maxReachable() ? "disabled" : ""} aria-label="Step ${i + 1}: ${s}"><span>${i + 1 < d.step ? "✓" : i + 1}</span></button>`).join('<span class="dot-line"></span>')}
      </div>
      <h1 class="step-title"><small>Step ${d.step} of 5</small>${STEPS[d.step - 1]}</h1>
      <div class="step-body">${body}</div>
    </section>
    <div class="wizard-bar ${d.step === 4 ? "with-summary" : ""}">
      ${d.step === 4 ? summaryBar() : ""}
      ${!canNext && d.step < 5 ? `<div class="bar-hint">👉 ${hintFor(d.step)}</div>` : ""}
      <div class="wizard-btns">
        ${d.step > 1 ? `<button type="button" class="btn btn-ghost btn-lg" data-act="back">← Back</button>` : `<button type="button" class="btn btn-ghost btn-lg" data-act="reset">Clear</button>`}
        ${d.step < 5
          ? `<button type="button" class="btn btn-primary btn-lg grow" data-act="next" ${canNext ? "" : "disabled"}>${nextLabel(d.step)} →</button>`
          : `<button type="button" class="btn btn-save btn-lg grow" data-act="save" ${canNext ? "" : "disabled"}>💾 Save Job Card</button>`}
      </div>
    </div>`;
  wire();
}

function nextLabel(step) {
  if (step === 4) {
    const n = Object.keys(draft().items).length;
    return n ? "Check" : "Next";
  }
  return "Next";
}

/** The number this card will get: the typed one, or the next automatic one. */
function cardNo(d) {
  return d.manualNumber || peekJobNumber(d.jobDate);
}

/** Clean + check a hand-typed job card number. Returns an error message or "". */
export function checkManualNumber(num, ignoreId = "") {
  if (!num) return "Type a number.";
  if (num.length > 30) return "That number is too long (max 30).";
  if (!/^[A-Z0-9][A-Z0-9 \-\/.#]*$/i.test(num)) return "Use letters, numbers and - / . # only.";
  const clash = state.jobCards.find((c) => c.number.toUpperCase() === num.toUpperCase() && c.id !== ignoreId);
  return clash ? `${num} is already used (${clash.clientName}, ${fmtDateTime(clash.jobDate)}).` : "";
}

function maxReachable() {
  for (let s = 1; s <= 4; s++) if (!validStep(s)) return s;
  return 5;
}

function validStep(step) {
  const d = draft();
  if (step === 1) return !!(d.foremanName && d.jobType && d.jobDate);
  if (step === 2) return !!d.department;
  if (step === 3) return !!d.clientName;
  if (step === 4) return Object.values(d.items).some((q) => q > 0);
  if (step === 5) return [1, 2, 3, 4].every(validStep);
  return true;
}

function hintFor(step) {
  return ["Pick your name and the job type.", "Tap a department.", "Pick the client.", "Add at least one spare.", ""][step - 1];
}

// ---------------------------------------------------------------- step 1
function step1() {
  const d = draft();
  const workers = [...state.workers].sort((a, b) => (a.name === state.meta.lastForeman ? -1 : b.name === state.meta.lastForeman ? 1 : 0));
  return `
    <div class="card-number">Job Card No. <strong>${esc(cardNo(d))}</strong>
      ${d.manualNumber ? '<span class="tag">typed by hand</span>' : ""}
      <small>${d.manualNumber ? "Number from your paper job card" : "Automatic number – locked in when you save"}</small>
      <div class="row wrap">
        <button type="button" class="btn btn-ghost btn-sm" data-act="type-number">✎ ${d.manualNumber ? "Change number" : "Type number from paper card"}</button>
        ${d.manualNumber ? `<button type="button" class="btn btn-ghost btn-sm" data-act="auto-number">Use automatic number</button>` : ""}
      </div>
    </div>

    <h2 class="q">👷 Who is taking the spares?</h2>
    <div class="tile-grid names">
      ${workers.map((w) => `<button type="button" class="tile ${d.foremanName === w.name ? "sel" : ""}" data-foreman="${esc(w.name)}">${esc(w.name)}</button>`).join("")}
      <button type="button" class="tile tile-add" data-act="add-worker">＋ Add my name</button>
    </div>

    <h2 class="q">🕘 When?</h2>
    <div class="when">
      <div class="when-show">${esc(fmtDateTime(d.jobDate))}${d.dateEdited ? ' <span class="tag">changed</span>' : ' <span class="tag tag-ok">now</span>'}</div>
      <details ${d.dateEdited ? "open" : ""}>
        <summary class="btn btn-ghost">Change date / time</summary>
        <div class="row">
          <input class="input" type="datetime-local" id="job-date" value="${esc(d.jobDate)}" max="${toLocalInput(new Date(Date.now() + 864e5))}" />
          <button type="button" class="btn btn-ghost" data-act="date-now">Use now</button>
        </div>
      </details>
    </div>

    <h2 class="q">🚨 What kind of job?</h2>
    <div class="type-grid">
      ${Object.entries(JOB_TYPES).map(([k, t]) => `
        <button type="button" class="type-btn type-${k} ${d.jobType === k ? "sel" : ""}" data-jobtype="${k}">
          <span class="type-ico" aria-hidden="true">${t.icon}</span><span>${t.label}</span>
        </button>`).join("")}
    </div>`;
}

// ---------------------------------------------------------------- step 2
function step2() {
  const d = draft();
  return `
    <div class="tile-grid big">
      ${state.departments.map((dep) => `
        <button type="button" class="tile tile-big ${d.department === dep.name ? "sel" : ""}" data-dept="${esc(dep.name)}">
          <span class="tile-ico" aria-hidden="true">${esc(dep.icon || "📁")}</span><span>${esc(dep.name)}</span>
        </button>`).join("")}
    </div>
    <p class="muted center">Office can add or change departments in Office → Settings.</p>`;
}

// ---------------------------------------------------------------- step 3
function step3() {
  const d = draft();
  // Clients used most recently first
  const recent = [];
  for (const c of state.jobCards) if (!recent.includes(c.clientName)) recent.push(c.clientName);
  const clients = [...state.clients].sort((a, b) => {
    const ia = recent.indexOf(a.name), ib = recent.indexOf(b.name);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.name.localeCompare(b.name);
  });
  const client = state.clients.find((c) => c.name === d.clientName);
  const sites = client?.sites || [];
  return `
    <h2 class="q">🏢 Which client?</h2>
    ${clients.length > 6 ? `<input class="input search" type="search" id="client-filter" placeholder="🔍 Type to find a client" autocomplete="off" />` : ""}
    <div class="tile-grid names" id="client-list">
      ${clients.map((c) => `<button type="button" class="tile ${d.clientName === c.name ? "sel" : ""}" data-client="${esc(c.name)}">${esc(c.name)}</button>`).join("")}
      ${d.clientName && !client ? `<button type="button" class="tile sel" data-client="${esc(d.clientName)}">${esc(d.clientName)}</button>` : ""}
      <button type="button" class="tile tile-add" data-act="add-client">＋ New client</button>
    </div>

    ${d.clientName ? `
      <h2 class="q">📍 Which site? <small>(optional)</small></h2>
      <div class="chip-row wrap">
        ${sites.map((s) => `<button type="button" class="chip ${d.siteName === s ? "sel" : ""}" data-site="${esc(s)}">${esc(s)}</button>`).join("")}
        ${d.siteName && !sites.includes(d.siteName) ? `<button type="button" class="chip sel" data-site="${esc(d.siteName)}">${esc(d.siteName)}</button>` : ""}
        <button type="button" class="chip chip-add" data-act="add-site">＋ New site</button>
      </div>

      <h2 class="q">📝 Where exactly? <small>(optional)</small></h2>
      <textarea class="input" id="loc-note" rows="2" maxlength="300" placeholder="e.g. Main line burst near gate 2, 110mm">${esc(d.locationNote)}</textarea>
      <div class="chip-row wrap small">
        ${LOCATION_HINTS.map((h) => `<button type="button" class="chip" data-hint="${esc(h)}">+ ${esc(h)}</button>`).join("")}
      </div>` : ""}`;
}

// ---------------------------------------------------------------- step 4
function productList() {
  const d = draft();
  const q = d.search.trim().toLowerCase();
  let list = state.catalog.filter((p) => p.active !== false);
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((p) => words.every((w) => `${p.name} ${p.code} ${p.category}`.toLowerCase().includes(w)));
  } else if (d.tab === "__selected") {
    list = list.filter((p) => d.items[p.code] > 0);
  } else if (d.tab === "__used") {
    const counts = usageCounts();
    list = list.filter((p) => counts[p.code]).sort((a, b) => counts[b.code] - counts[a.code]).slice(0, 30);
    return list;
  } else {
    list = list.filter((p) => p.category === d.tab);
  }
  return list.sort((a, b) => sizeOf(a.name) - sizeOf(b.name) || a.name.localeCompare(b.name));
}

function itemRow(p) {
  const qty = draft().items[p.code] || 0;
  const showPrice = state.settings.showPricesToCrew;
  return `
    <div class="item ${qty ? "has" : ""}" data-code="${esc(p.code)}">
      <div class="item-info">
        <div class="item-name">${esc(p.name)}</div>
        <div class="item-meta">${p.localOnly ? '<span class="tag">new</span> ' : ""}${esc(p.category)} · ${esc(p.code)}${showPrice ? ` · ${p.priceIncl ? money(p.priceIncl) : "price on request"}` : ""}</div>
      </div>
      <div class="stepper">
        <button type="button" class="step-btn" data-dec aria-label="One less ${esc(p.name)}" ${qty ? "" : "disabled"}>−</button>
        <input class="qty" type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="${MAX_QTY}" value="${qty || ""}" placeholder="0" aria-label="Quantity ${esc(p.name)}" />
        <button type="button" class="step-btn plus" data-inc aria-label="One more ${esc(p.name)}">+</button>
      </div>
    </div>`;
}

function step4() {
  const d = draft();
  const quick = state.catalog.filter((p) => p.quick && p.active !== false);
  const selectedCount = Object.values(d.items).filter((q) => q > 0).length;
  const hasUsage = Object.keys(usageCounts()).length > 0;
  const tabs = [
    ...(selectedCount ? [{ id: "__selected", label: `✔ Picked (${selectedCount})` }] : []),
    ...(hasUsage ? [{ id: "__used", label: "🕘 Most used" }] : []),
    ...state.categories.map((c) => ({ id: c, label: `${CATEGORY_ICONS[c] || "▫️"} ${c}` })),
  ];
  return `
    ${quick.length ? `
    <div class="quick">
      <div class="quick-head">⭐ Quick Spares <small>tap to add 1</small></div>
      <div class="quick-strip">
        ${quick.map((p) => `<button type="button" class="quick-btn ${d.items[p.code] ? "has" : ""}" data-quick="${esc(p.code)}">
            <span class="quick-name">${esc(p.name)}</span>
            <span class="quick-qty">${d.items[p.code] ? "× " + d.items[p.code] : "+ Add"}</span>
          </button>`).join("")}
      </div>
    </div>` : ""}

    <input class="input search" type="search" id="item-search" value="${esc(d.search)}" placeholder="🔍 Search size or name, e.g. 110 coupling" autocomplete="off" />
    <div class="cat-tabs ${d.search ? "dim" : ""}" role="tablist">
      ${tabs.map((t) => `<button type="button" role="tab" class="cat-tab ${!d.search && d.tab === t.id ? "sel" : ""}" data-tab="${esc(t.id)}">${esc(t.label)}</button>`).join("")}
    </div>
    <div class="items" id="items">${renderItems()}</div>
    <button type="button" class="btn btn-ghost btn-lg add-part" data-act="add-part">＋ Part not on the list? Add it</button>`;
}

function renderItems() {
  const list = productList();
  if (!list.length) {
    return `<div class="empty">Nothing found.${draft().search ? ` <button type="button" class="btn btn-ghost" data-act="clear-search">Clear search</button>` : ""}
      <br/><button type="button" class="btn btn-primary" data-act="add-part">＋ Add “${esc(draft().search || "new part")}” as a new part</button></div>`;
  }
  return list.map(itemRow).join("");
}

function summaryBar() {
  const items = Object.entries(draft().items).filter(([, q]) => q > 0);
  const pcs = items.reduce((s, [, q]) => s + q, 0);
  return `<button type="button" class="summary-bar" data-act="show-summary" ${items.length ? "" : "disabled"}>
    <span>🧾 <strong>${items.length}</strong> item${items.length === 1 ? "" : "s"} · <strong>${pcs}</strong> pcs</span>
    <span class="summary-link">${items.length ? "See list ▲" : "Nothing picked yet"}</span>
  </button>`;
}

function refreshStep4Bits() {
  const bar = root.querySelector(".summary-bar");
  if (bar) bar.outerHTML = summaryBar();
  const next = root.querySelector('[data-act="next"]');
  if (next) {
    next.disabled = !validStep(4);
    next.textContent = `${nextLabel(4)} →`;
  }
  root.querySelectorAll("[data-quick]").forEach((b) => {
    const q = draft().items[b.dataset.quick] || 0;
    b.classList.toggle("has", q > 0);
    b.querySelector(".quick-qty").textContent = q ? `× ${q}` : "+ Add";
  });
  const sel = root.querySelector('[data-tab="__selected"]');
  const n = Object.values(draft().items).filter((q) => q > 0).length;
  if (sel) sel.textContent = `✔ Picked (${n})`;
  else if (n === 1) {
    // first item → show the "Picked" tab
    const tabs = root.querySelector(".cat-tabs");
    tabs?.insertAdjacentHTML("afterbegin", `<button type="button" role="tab" class="cat-tab" data-tab="__selected">✔ Picked (1)</button>`);
  }
}

function setQty(code, qty, { rerenderRow = true } = {}) {
  qty = Math.max(0, Math.min(MAX_QTY, toInt(qty, 0)));
  if (qty) draft().items[code] = qty;
  else delete draft().items[code];
  persist();
  if (rerenderRow) {
    const row = root.querySelector(`.item[data-code="${CSS.escape(code)}"]`);
    const p = state.catalog.find((x) => x.code === code);
    if (row && p) row.outerHTML = itemRow(p);
  } else {
    const row = root.querySelector(`.item[data-code="${CSS.escape(code)}"]`);
    if (row) {
      row.classList.toggle("has", qty > 0);
      row.querySelector("[data-dec]").disabled = !qty;
    }
  }
  refreshStep4Bits();
}

async function showSummary() {
  const items = Object.entries(draft().items).filter(([, q]) => q > 0);
  const html = `<ul class="sum-list">${items.map(([code, q]) => {
    const p = state.catalog.find((x) => x.code === code);
    return `<li><strong>${q} ×</strong> ${esc(p?.name || code)}<button type="button" class="icon-btn" data-remove="${esc(code)}" aria-label="Remove">🗑</button></li>`;
  }).join("")}</ul>`;
  await modal({
    title: "Spares picked",
    html,
    buttons: [{ label: "Done", value: true, cls: "btn-primary" }],
    onOpen: (w) =>
      w.addEventListener("click", (e) => {
        const r = e.target.closest("[data-remove]");
        if (!r) return;
        delete draft().items[r.dataset.remove];
        persist();
        r.closest("li").remove();
      }),
  });
  renderStep();
}

/** Crew or office adds a part that isn't in the catalogue yet. */
async function addNewPart() {
  const d = draft();
  const office = isOfficeUnlocked();
  const cats = state.categories;
  const startCat = cats.includes(d.tab) ? d.tab : cats[0];
  const res = await modal({
    title: "Add a new part",
    html: `
      <p class="muted small">It is added to this job card now. The office checks it and shares it with all phones.</p>
      <label class="field"><span>What is it? (size + name)</span>
        <input class="input" id="np-name" value="${esc(d.search || "")}" maxlength="120" placeholder="e.g. 110mm HDPE Elbow 90°" autocomplete="off" /></label>
      <label class="field"><span>Category / department</span>
        <select class="input" id="np-cat">${cats.map((c) => `<option ${c === startCat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>How many taken?</span>
        <input class="input" id="np-qty" type="number" inputmode="numeric" min="1" max="${MAX_QTY}" value="1" /></label>
      ${office ? `<label class="field"><span>Selling price incl. VAT (R) <small>(office)</small></span>
        <input class="input" id="np-price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" /></label>
      <label class="field"><span>Product code <small>(optional)</small></span><input class="input" id="np-code" maxlength="30" autocomplete="off" /></label>` : ""}`,
    buttons: [
      { label: "Cancel", value: null },
      {
        label: "Add part",
        cls: "btn-primary",
        value: (w) => {
          const name = w.querySelector("#np-name").value.trim();
          if (name.length < 3) { toast("Type the part name and size", "err"); return undefined; }
          const dupe = state.catalog.find((p) => p.name.toLowerCase() === name.toLowerCase());
          let code = (w.querySelector("#np-code")?.value || "").trim().toUpperCase();
          if (code && state.catalog.some((p) => p.code === code)) { toast("That code already exists", "err"); return undefined; }
          return {
            dupe,
            name,
            code,
            category: w.querySelector("#np-cat").value,
            qty: Math.max(1, Math.min(MAX_QTY, toInt(w.querySelector("#np-qty").value, 1))),
            price: Number(w.querySelector("#np-price")?.value) || 0,
          };
        },
      },
    ],
  });
  if (!res) return;
  let code;
  if (res.dupe) {
    code = res.dupe.code; // already exists – just use it
    toast("That part is already on the list – added it ✓");
  } else {
    code = res.code || `NEW-${Date.now().toString(36).toUpperCase()}`;
    state.catalog.push({
      code, name: res.name, category: res.category, barcode: "", costExcl: 0,
      priceIncl: Math.round(res.price * 100) / 100, stock: 0, quick: false, active: true,
      localOnly: true, // not yet shared with other phones
      addedBy: d.foremanName || "Office", addedAt: new Date().toISOString(),
    });
    await save("catalog");
    toast("New part added ✓");
  }
  d.items[code] = (d.items[code] || 0) + res.qty;
  d.tab = res.dupe ? res.dupe.category : res.category;
  d.search = "";
  persist();
  renderStep();
}

// ---------------------------------------------------------------- step 5
function step5() {
  const d = draft();
  const items = Object.entries(d.items).filter(([, q]) => q > 0);
  const pcs = items.reduce((s, [, q]) => s + q, 0);
  const showPrice = state.settings.showPricesToCrew;
  let value = 0;
  const rows = items.map(([code, q]) => {
    const p = state.catalog.find((x) => x.code === code) || { name: code, priceIncl: 0 };
    value += q * (p.priceIncl || 0);
    return `<li><span class="q-badge">${q}</span> ${esc(p.name)}${showPrice ? `<span class="muted"> ${money(q * p.priceIncl)}</span>` : ""}</li>`;
  });
  const missing = [1, 2, 3, 4].filter((s) => !validStep(s));
  return `
    ${missing.length ? `<div class="alert">Please finish step ${missing.join(", ")} first.</div>` : ""}
    <div class="review">
      <div class="rv"><span>Job Card</span><strong>${esc(cardNo(d))}</strong><button type="button" class="link" data-goto="1">Change</button></div>
      <div class="rv"><span>Foreman</span><strong>${esc(d.foremanName)}</strong><button type="button" class="link" data-goto="1">Change</button></div>
      <div class="rv"><span>When</span><strong>${esc(fmtDateTime(d.jobDate))}</strong><button type="button" class="link" data-goto="1">Change</button></div>
      <div class="rv"><span>Job type</span><strong>${esc(JOB_TYPES[d.jobType]?.icon || "")} ${esc(JOB_TYPES[d.jobType]?.label || "")}</strong><button type="button" class="link" data-goto="1">Change</button></div>
      <div class="rv"><span>Department</span><strong>${esc(d.department)}</strong><button type="button" class="link" data-goto="2">Change</button></div>
      <div class="rv"><span>Client</span><strong>${esc(d.clientName)}${d.siteName ? ` – ${esc(d.siteName)}` : ""}</strong><button type="button" class="link" data-goto="3">Change</button></div>
      ${d.locationNote ? `<div class="rv"><span>Location</span><strong>${esc(d.locationNote)}</strong></div>` : ""}
      <div class="rv col"><span>Spares (${items.length} items · ${pcs} pcs)</span>
        <ul class="sum-list">${rows.join("")}</ul>
        ${showPrice ? `<div class="right"><strong>Value incl. VAT: ${money(value)}</strong></div>` : ""}
        <button type="button" class="link" data-goto="4">Change spares</button>
      </div>
    </div>
    <details class="panel extra-details" ${d.workOrder || d.labourHours || d.vehicleReg || d.crewCount ? "open" : ""}>
      <summary>➕ Extra details <small>(optional – helps the office invoice)</small></summary>
      <label class="field"><span>Client work order / reference no.</span>
        <input class="input" data-extra="workOrder" value="${esc(d.workOrder || "")}" maxlength="40" placeholder="e.g. WO-55123" autocomplete="off" /></label>
      <div class="row">
        <label class="field"><span>Hours on site</span>
          <input class="input" data-extra="labourHours" type="number" inputmode="decimal" step="0.5" min="0" max="48" value="${esc(d.labourHours || "")}" placeholder="e.g. 3.5" /></label>
        <label class="field"><span>Crew on site</span>
          <input class="input" data-extra="crewCount" type="number" inputmode="numeric" min="1" max="50" value="${esc(d.crewCount || "")}" placeholder="people" /></label>
      </div>
      <label class="field"><span>Vehicle / bakkie reg.</span>
        <input class="input" data-extra="vehicleReg" value="${esc(d.vehicleReg || "")}" maxlength="20" placeholder="e.g. CA 123-456" autocomplete="off" /></label>
    </details>
    <label class="field"><span>Notes <small>(optional – anything the office should know)</small></span>
      <textarea class="input" id="notes" rows="3" maxlength="1000" placeholder="e.g. Need 2 more couplings tomorrow. Road closed.">${esc(d.notes)}</textarea>
    </label>`;
}

async function saveCard() {
  const d = draft();
  if (!validStep(5)) return toast(hintFor(maxReachable()), "err");
  const btn = root.querySelector('[data-act="save"]');
  if (btn) btn.disabled = true;

  const jobDate = new Date(d.jobDate);
  const items = Object.entries(d.items)
    .filter(([, q]) => q > 0)
    .map(([code, q]) => {
      const p = state.catalog.find((x) => x.code === code) || { code, name: code, category: "", priceIncl: 0 };
      return { code, name: p.name, category: p.category, qtyTaken: q, qtyUsed: q, unitPriceIncl: p.priceIncl || 0, ...(p.localOnly ? { newPart: true } : {}) };
    });
  let number;
  if (d.manualNumber) {
    const err = checkManualNumber(d.manualNumber);
    if (err) {
      if (btn) btn.disabled = false;
      toast(err, "err", 5000);
      return goStep(1);
    }
    number = d.manualNumber;
  } else number = await nextJobNumber(jobDate);
  const card = {
    id: d.id,
    number,
    numberTyped: !!d.manualNumber,
    createdAt: new Date().toISOString(),
    jobDate: jobDate.toISOString(),
    jobType: d.jobType,
    status: "open",
    department: d.department,
    foremanName: d.foremanName,
    clientName: d.clientName,
    siteName: d.siteName,
    locationNote: d.locationNote.trim(),
    notes: d.notes.trim(),
    workOrder: (d.workOrder || "").trim(),
    labourHours: Number(d.labourHours) || 0,
    crewCount: Number(d.crewCount) || 0,
    vehicleReg: (d.vehicleReg || "").trim().toUpperCase(),
    items,
    invoiceId: null,
    history: [{ at: new Date().toISOString(), what: "Created" }],
  };
  await upsertCard(card);
  await addClient(card.clientName, card.siteName);
  state.meta.lastForeman = card.foremanName;
  await save("meta");
  state.draft = { done: card.id };
  await save("draft");
  if (navigator.vibrate) navigator.vibrate(60);
  flushQueue();
  renderDone();
}

// ---------------------------------------------------------------- done screen
function renderDone() {
  const card = getCard(state.draft.done);
  if (!card) {
    state.draft = newDraft();
    return renderStep();
  }
  root.innerHTML = `
    <section class="done">
      <div class="done-tick" aria-hidden="true">✓</div>
      <h1>Job Card Saved</h1>
      <div class="done-number">${esc(card.number)}</div>
      <p class="muted">${esc(card.clientName)}${card.siteName ? ` – ${esc(card.siteName)}` : ""} · ${card.items.length} items · ${navigator.onLine ? "saved" : "saved on this phone (no signal)"}</p>
      ${shareButtonsHTML(card.id)}
      <button type="button" class="btn btn-primary btn-xl" data-act="another">➕ Start Another Job Card</button>
      <button type="button" class="btn btn-ghost" data-act="view">View this job card</button>
    </section>`;
  window.scrollTo({ top: 0 });
  wireShareButtons(root.querySelector(".done"), getCard);
  root.querySelector('[data-act="another"]').onclick = () => {
    state.draft = newDraft();
    save("draft");
    renderStep();
    window.scrollTo(0, 0);
  };
  root.querySelector('[data-act="view"]').onclick = () => {
    state.draft = newDraft();
    save("draft");
    go("cards", card.id);
  };
}

// ---------------------------------------------------------------- events
function goStep(n) {
  draft().step = n;
  persist();
  renderStep();
  window.scrollTo({ top: 0 });
}

function wire() {
  const d = draft();
  root.onclick = async (e) => {
    const t = e.target.closest("button, [data-goto]");
    if (!t) return;
    const ds = t.dataset;

    if (ds.goto) return goStep(+ds.goto);
    if (ds.foreman) {
      d.foremanName = ds.foreman;
      persist();
      return renderStep();
    }
    if (ds.jobtype) {
      d.jobType = ds.jobtype;
      // Helpful default: a burst usually belongs to Emergency Call-Outs
      if (!d.department) {
        const want = ds.jobtype === "callout" ? /emergency|call/i : /routine/i;
        d.department = state.departments.find((x) => want.test(x.name))?.name || "";
      }
      persist();
      // auto-advance when everything on step 1 is done
      return validStep(1) ? goStep(2) : renderStep();
    }
    if (ds.dept) {
      d.department = ds.dept;
      persist();
      return goStep(3);
    }
    if (ds.client) {
      if (d.clientName !== ds.client) d.siteName = "";
      d.clientName = ds.client;
      persist();
      return renderStep();
    }
    if (ds.site) {
      d.siteName = d.siteName === ds.site ? "" : ds.site;
      persist();
      return renderStep();
    }
    if (ds.hint) {
      const ta = root.querySelector("#loc-note");
      d.locationNote = (d.locationNote ? d.locationNote.replace(/[,\s]*$/, "") + ", " : "") + ds.hint;
      ta.value = d.locationNote;
      ta.focus();
      persist();
      return;
    }
    if (ds.tab) {
      d.tab = ds.tab;
      d.search = "";
      persist();
      return renderStep();
    }
    if (ds.quick) {
      const code = ds.quick;
      setQty(code, (d.items[code] || 0) + 1);
      t.classList.add("pulse");
      setTimeout(() => t.classList.remove("pulse"), 300);
      return;
    }
    if (ds.inc !== undefined || ds.dec !== undefined) {
      const code = t.closest(".item").dataset.code;
      setQty(code, (d.items[code] || 0) + (ds.inc !== undefined ? 1 : -1));
      return;
    }

    switch (ds.act) {
      case "next":
        if (!validStep(d.step)) return toast(hintFor(d.step), "err");
        return goStep(d.step + 1);
      case "back":
        return goStep(d.step - 1);
      case "save":
        return saveCard();
      case "reset":
        if (await confirmBox("Clear this job card?", "Everything you picked on this card will be cleared.", "Yes, clear", "No", true)) {
          state.draft = newDraft();
          save("draft");
          renderStep();
        }
        return;
      case "add-worker": {
        const name = await promptBox("Add your name", "Name and surname", "", { placeholder: "e.g. Sipho Dlamini" });
        if (name) {
          const w = await addWorker(name);
          d.foremanName = w.name;
          persist();
          renderStep();
        }
        return;
      }
      case "add-client": {
        const name = await promptBox("New client", "Client name", "", { placeholder: "e.g. Westside Estate" });
        if (name) {
          await addClient(name);
          d.clientName = name.trim();
          d.siteName = "";
          persist();
          renderStep();
        }
        return;
      }
      case "add-site": {
        const site = await promptBox("New site", `Site for ${d.clientName}`, "", { placeholder: "e.g. Gate 2 / Block C" });
        if (site) {
          await addClient(d.clientName, site);
          d.siteName = site.trim();
          persist();
          renderStep();
        }
        return;
      }
      case "type-number": {
        const v = await promptBox("Job card number", "Type the number from the paper job card", d.manualNumber || "", { placeholder: "e.g. 004512 or MS-2026-150" });
        if (!v) return;
        const num = v.trim().toUpperCase();
        const err = checkManualNumber(num);
        if (err) return toast(err, "err", 5000);
        d.manualNumber = num;
        persist();
        return renderStep();
      }
      case "auto-number":
        d.manualNumber = "";
        persist();
        return renderStep();
      case "add-part":
        return addNewPart();
      case "date-now":
        d.jobDate = toLocalInput(new Date());
        d.dateEdited = false;
        persist();
        return renderStep();
      case "show-summary":
        return showSummary();
      case "clear-search":
        d.search = "";
        persist();
        return renderStep();
    }
  };

  // inputs
  root.querySelector("#job-date")?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    d.jobDate = e.target.value;
    d.dateEdited = true;
    persist();
    renderStep();
  });
  root.querySelector("#loc-note")?.addEventListener("input", (e) => {
    d.locationNote = e.target.value;
    persist();
  });
  root.querySelectorAll("[data-extra]").forEach((inp) =>
    inp.addEventListener("input", () => {
      d[inp.dataset.extra] = inp.value;
      persist();
    })
  );
  root.querySelector("#notes")?.addEventListener("input", (e) => {
    d.notes = e.target.value;
    persist();
  });
  root.querySelector("#client-filter")?.addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    root.querySelectorAll("#client-list [data-client]").forEach((b) => (b.hidden = !b.dataset.client.toLowerCase().includes(q)));
  });
  const search = root.querySelector("#item-search");
  if (search) {
    search.addEventListener(
      "input",
      debounce(() => {
        d.search = search.value;
        persist();
        root.querySelector("#items").innerHTML = renderItems();
        root.querySelector(".cat-tabs").classList.toggle("dim", !!d.search);
        root.querySelectorAll(".cat-tab").forEach((b) => b.classList.toggle("sel", !d.search && b.dataset.tab === d.tab));
      }, 150)
    );
  }
  const items = root.querySelector("#items");
  if (items) {
    items.addEventListener("input", (e) => {
      if (!e.target.classList.contains("qty")) return;
      const code = e.target.closest(".item").dataset.code;
      setQty(code, e.target.value, { rerenderRow: false });
    });
    items.addEventListener("focusin", (e) => e.target.classList.contains("qty") && e.target.select());
    items.addEventListener("change", (e) => {
      if (!e.target.classList.contains("qty")) return;
      const code = e.target.closest(".item").dataset.code;
      setQty(code, e.target.value); // tidy the display (e.g. "007" → 7)
    });
  }
  // Make sure the selected category tab is visible
  root.querySelector(".cat-tab.sel")?.scrollIntoView({ block: "nearest", inline: "center" });
}
