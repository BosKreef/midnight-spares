// The whole app: one slip screen → PDF → WhatsApp / Save.  Plus "Recent" and "Settings".
import { state, save, peekSlipNumber, takeSlipNumber, numberInUse, usageCounts } from "./store.js";
import { esc, uuid, debounce, toInt, sizeOf, fmtDay, fmtTime, fmtDateTime, waNumber, downloadFile } from "./util.js";
import { toast, modal, confirmBox, promptBox } from "./ui.js";
import { CATEGORY_ICONS } from "./seed.js";
import { buildSlipPDF, slipFileName } from "./pdf.js";
import { renderSettings } from "./settings.js";

const MAX_QTY = 999;
let root;
let view = "slip"; // slip | done | recent | settings
let doneId = null;

const persist = debounce(() => save("draft"), 250);

function newDraft() {
  return { id: uuid(), takenBy: "", storeman: state.meta.lastStoreman || "", jobRef: "", note: "", items: {}, tab: state.categories.includes("Couplings") ? "Couplings" : state.categories[0], search: "", manualNumber: "" };
}
const d = () => state.draft;

export function show(v, id = null) {
  view = v;
  doneId = id;
  render();
  window.scrollTo({ top: 0 });
}

export function render() {
  root = document.getElementById("app");
  root.dataset.view = view;
  document.querySelectorAll("[data-nav]").forEach((b) => b.classList.toggle("active", b.dataset.nav === view || (view === "done" && b.dataset.nav === "slip")));
  if (!state.draft) state.draft = newDraft();
  if (view === "done") return renderDone();
  if (view === "recent") return renderRecent();
  if (view === "settings") return renderSettings(root);
  renderSlip();
}

// ======================================================================= SLIP
function picked() {
  return Object.entries(d().items).filter(([, q]) => q > 0);
}
const has = (v) => !!(v || "").trim();
const canMake = () => has(d().takenBy) && has(d().storeman) && picked().length > 0;
function hintText() {
  const dr = d();
  if (!has(dr.takenBy)) return "Type the name of the person taking the fittings.";
  if (!has(dr.storeman)) return "Type the storeman's name.";
  return "Add at least one fitting.";
}
// names used before on this phone, newest first (for the suggestion list)
function pastNames(field) {
  const seen = new Set();
  const out = [];
  for (const sl of state.slips) {
    const n = (sl[field] || "").trim();
    if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); }
    if (out.length >= 30) break;
  }
  return out;
}

function renderSlip() {
  const dr = d();
  root.innerHTML = `
    <section class="slip">
      <div class="slip-no">
        <div><small>Slip no.</small><strong>${esc(dr.manualNumber || peekSlipNumber())}</strong>${dr.manualNumber ? ' <span class="tag">typed</span>' : ""}</div>
        <div class="row wrap">
          <button type="button" class="btn btn-ghost btn-sm" data-act="type-number">✎ ${dr.manualNumber ? "Change" : "Type own number"}</button>
          ${dr.manualNumber ? `<button type="button" class="btn btn-ghost btn-sm" data-act="auto-number">Automatic</button>` : ""}
        </div>
      </div>

      <h2 class="q"><span class="num">1</span> Who is taking the fittings?</h2>
      <input class="input" id="taken-by" list="dl-taken" maxlength="80" value="${esc(dr.takenBy)}" placeholder="Name and surname" autocomplete="off" autocapitalize="words" />
      <datalist id="dl-taken">${pastNames("takenBy").map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>

      <h2 class="q"><span class="num">2</span> Storeman booking out</h2>
      <input class="input" id="storeman" list="dl-store" maxlength="80" value="${esc(dr.storeman || "")}" placeholder="Storeman's name and surname" autocomplete="off" autocapitalize="words" />
      <datalist id="dl-store">${pastNames("storeman").map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>

      <h2 class="q"><span class="num">3</span> For which job or site? <small>(optional)</small></h2>
      <input class="input" id="job-ref" maxlength="120" value="${esc(dr.jobRef)}" placeholder="e.g. Burst at Riverside Estate, gate 2" autocomplete="off" />

      <h2 class="q"><span class="num">4</span> Pick the fittings</h2>
      <div id="picker">${pickerHTML()}</div>

      <details class="note-box" ${dr.note ? "open" : ""}>
        <summary>📝 Add a note <small>(optional)</small></summary>
        <textarea class="input" id="note" rows="2" maxlength="500" placeholder="e.g. 2 couplings to come back if not used">${esc(dr.note)}</textarea>
      </details>
    </section>
    <div class="action-bar">
      ${summaryHTML()}
      <div class="action-btns">
        <button type="button" class="btn btn-ghost btn-lg" data-act="clear">Clear</button>
        <button type="button" class="btn btn-save btn-lg grow" data-act="make" ${canMake() ? "" : "disabled"}>📄 Make PDF</button>
      </div>
      ${canMake() ? "" : `<div class="bar-hint">👉 ${hintText()}</div>`}
    </div>`;
  wireSlip();
}

function pickerHTML() {
  const dr = d();
  const quick = state.catalog.filter((p) => p.quick && p.active !== false);
  const n = picked().length;
  const hasUsage = state.slips.length > 0;
  const tabs = [
    ...(n ? [{ id: "__picked", label: `✔ Picked (${n})` }] : []),
    ...(hasUsage ? [{ id: "__used", label: "🕘 Most used" }] : []),
    ...state.categories.map((c) => ({ id: c, label: `${CATEGORY_ICONS[c] || "▫️"} ${c}` })),
  ];
  return `
    ${quick.length ? `
      <div class="quick-head">⭐ Quick fittings <small>tap to add 1</small></div>
      <div class="quick-strip">
        ${quick.map((p) => `<button type="button" class="quick-btn ${dr.items[p.code] ? "has" : ""}" data-quick="${esc(p.code)}">
          <span class="quick-name">${esc(p.name)}</span><span class="quick-qty">${dr.items[p.code] ? "× " + dr.items[p.code] : "+ Add"}</span></button>`).join("")}
      </div>` : ""}
    <input class="input search" type="search" id="search" value="${esc(dr.search)}" placeholder="🔍 Search size or name, e.g. 110 coupling" autocomplete="off" />
    <div class="cat-tabs ${dr.search ? "dim" : ""}" role="tablist">
      ${tabs.map((t) => `<button type="button" role="tab" class="cat-tab ${!dr.search && dr.tab === t.id ? "sel" : ""}" data-tab="${esc(t.id)}">${esc(t.label)}</button>`).join("")}
    </div>
    <div class="items" id="items">${itemsHTML()}</div>
    <button type="button" class="btn btn-ghost btn-lg add-part" data-act="add-part">＋ Fitting not on the list? Add it</button>`;
}

function listFor() {
  const dr = d();
  const q = dr.search.trim().toLowerCase();
  let list = state.catalog.filter((p) => p.active !== false);
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((p) => words.every((w) => `${p.name} ${p.code} ${p.category}`.toLowerCase().includes(w)));
  } else if (dr.tab === "__picked") list = list.filter((p) => dr.items[p.code] > 0);
  else if (dr.tab === "__used") {
    const c = usageCounts();
    return list.filter((p) => c[p.code]).sort((a, b) => c[b.code] - c[a.code]).slice(0, 30);
  } else list = list.filter((p) => p.category === dr.tab);
  return list.sort((a, b) => sizeOf(a.name) - sizeOf(b.name) || a.name.localeCompare(b.name));
}

function itemRow(p) {
  const qty = d().items[p.code] || 0;
  return `
    <div class="item ${qty ? "has" : ""}" data-code="${esc(p.code)}">
      <div class="item-info">
        <div class="item-name">${esc(p.name)}</div>
        <div class="item-meta">${p.localOnly ? '<span class="tag">new</span> ' : ""}${esc(p.category)} · ${esc(p.code)}</div>
      </div>
      <div class="stepper">
        <button type="button" class="step-btn" data-dec aria-label="One less" ${qty ? "" : "disabled"}>−</button>
        <input class="qty" type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="${MAX_QTY}" value="${qty || ""}" placeholder="0" aria-label="How many ${esc(p.name)}" />
        <button type="button" class="step-btn plus" data-inc aria-label="One more">+</button>
      </div>
    </div>`;
}

function itemsHTML() {
  const list = listFor();
  if (!list.length)
    return `<div class="empty">Nothing found.<br/><button type="button" class="btn btn-primary" data-act="add-part">＋ Add “${esc(d().search || "new fitting")}”</button></div>`;
  return list.map(itemRow).join("");
}

function summaryHTML() {
  const it = picked();
  const pcs = it.reduce((s, [, q]) => s + q, 0);
  return `<button type="button" class="summary-bar" data-act="list" ${it.length ? "" : "disabled"}>
    <span>🧾 <strong>${it.length}</strong> fitting${it.length === 1 ? "" : "s"} · <strong>${pcs}</strong> pcs</span>
    <span class="summary-link">${it.length ? "See list ▲" : "Nothing picked yet"}</span></button>`;
}

function refreshBar() {
  const bar = root.querySelector(".action-bar");
  if (!bar) return;
  bar.querySelector(".summary-bar").outerHTML = summaryHTML();
  bar.querySelector('[data-act="make"]').disabled = !canMake();
  const hint = bar.querySelector(".bar-hint");
  if (canMake()) hint?.remove();
  else if (!hint) bar.insertAdjacentHTML("beforeend", `<div class="bar-hint"></div>`);
  const h = bar.querySelector(".bar-hint");
  if (h) h.textContent = `👉 ${hintText()}`;
  root.querySelectorAll("[data-quick]").forEach((b) => {
    const q = d().items[b.dataset.quick] || 0;
    b.classList.toggle("has", q > 0);
    b.querySelector(".quick-qty").textContent = q ? `× ${q}` : "+ Add";
  });
}

function setQty(code, qty, redraw = true) {
  qty = Math.max(0, Math.min(MAX_QTY, toInt(qty, 0)));
  if (qty) d().items[code] = qty;
  else delete d().items[code];
  persist();
  const row = root.querySelector(`.item[data-code="${CSS.escape(code)}"]`);
  if (row) {
    if (redraw) {
      const p = state.catalog.find((x) => x.code === code);
      if (p) row.outerHTML = itemRow(p);
    } else {
      row.classList.toggle("has", qty > 0);
      row.querySelector("[data-dec]").disabled = !qty;
    }
  }
  refreshBar();
}

function redrawPicker() {
  root.querySelector("#picker").innerHTML = pickerHTML();
  wirePicker();
  root.querySelector(".cat-tab.sel")?.scrollIntoView({ block: "nearest", inline: "center" });
  refreshBar();
}

async function showList() {
  const html = `<ul class="sum-list">${picked().map(([code, q]) => {
    const p = state.catalog.find((x) => x.code === code);
    return `<li><span class="q-badge">${q}</span> ${esc(p?.name || code)}<button type="button" class="icon-btn" data-remove="${esc(code)}" aria-label="Remove">🗑</button></li>`;
  }).join("")}</ul>`;
  await modal({
    title: "Fittings picked",
    html,
    buttons: [{ label: "Done", value: true, cls: "btn-primary" }],
    onOpen: (w) =>
      w.addEventListener("click", (e) => {
        const r = e.target.closest("[data-remove]");
        if (!r) return;
        delete d().items[r.dataset.remove];
        persist();
        r.closest("li").remove();
      }),
  });
  renderSlip();
}

async function addPart() {
  const dr = d();
  const cats = state.categories;
  const startCat = cats.includes(dr.tab) ? dr.tab : cats[0];
  const res = await modal({
    title: "Add a fitting",
    html: `
      <p class="muted small">It goes on this slip now. The office can share it with all phones later.</p>
      <label class="field"><span>What is it? (size + name)</span>
        <input class="input" id="np-name" value="${esc(dr.search || "")}" maxlength="120" placeholder="e.g. 110mm HDPE Elbow 90°" autocomplete="off" /></label>
      <label class="field"><span>Type of fitting</span>
        <select class="input" id="np-cat">${cats.map((c) => `<option ${c === startCat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>How many?</span>
        <input class="input" id="np-qty" type="number" inputmode="numeric" min="1" max="${MAX_QTY}" value="1" /></label>`,
    buttons: [
      { label: "Cancel", value: null },
      {
        label: "Add",
        cls: "btn-primary",
        value: (w) => {
          const name = w.querySelector("#np-name").value.trim();
          if (name.length < 3) { toast("Type the size and name", "err"); return undefined; }
          return { name, category: w.querySelector("#np-cat").value, qty: Math.max(1, Math.min(MAX_QTY, toInt(w.querySelector("#np-qty").value, 1))) };
        },
      },
    ],
  });
  if (!res) return;
  let p = state.catalog.find((x) => x.name.toLowerCase() === res.name.toLowerCase());
  if (!p) {
    p = { code: `NEW-${Date.now().toString(36).toUpperCase()}`, name: res.name, category: res.category, barcode: "", costExcl: 0, priceIncl: 0, stock: 0, quick: false, active: true, localOnly: true, addedBy: dr.takenBy || "", addedAt: new Date().toISOString() };
    state.catalog.push(p);
    await save("catalog");
  }
  dr.items[p.code] = (dr.items[p.code] || 0) + res.qty;
  dr.tab = p.category;
  dr.search = "";
  persist();
  toast("Added ✓");
  redrawPicker();
}

async function makePDF() {
  const dr = d();
  if (!canMake()) return;
  let number = dr.manualNumber;
  if (number && numberInUse(number)) return toast(`${number} is already used – change the slip number.`, "err", 5000);
  if (!number) number = await takeSlipNumber();
  const slip = {
    id: dr.id,
    number,
    numberTyped: !!dr.manualNumber,
    date: new Date().toISOString(),
    takenBy: dr.takenBy.trim(),
    storeman: (dr.storeman || "").trim(),
    jobRef: dr.jobRef.trim(),
    note: dr.note.trim(),
    showPrices: !!state.settings.showPrices,
    vatRate: Number(state.settings.vatRate) || 15,
    items: picked().map(([code, qty]) => {
      const p = state.catalog.find((x) => x.code === code) || { name: code, category: "", priceIncl: 0 };
      return { code, name: p.name, category: p.category, qty, priceIncl: p.priceIncl || 0 };
    }),
  };
  state.slips.unshift(slip);
  await save("slips");
  state.meta.lastStoreman = slip.storeman;
  await save("meta");
  state.draft = newDraft();
  await save("draft");
  navigator.vibrate?.(60);
  show("done", slip.id);
}

function wirePicker() {
  const s = root.querySelector("#search");
  s?.addEventListener(
    "input",
    debounce(() => {
      d().search = s.value;
      persist();
      root.querySelector("#items").innerHTML = itemsHTML();
      root.querySelector(".cat-tabs").classList.toggle("dim", !!d().search);
      root.querySelectorAll(".cat-tab").forEach((b) => b.classList.toggle("sel", !d().search && b.dataset.tab === d().tab));
    }, 150)
  );
  const items = root.querySelector("#items");
  items.addEventListener("input", (e) => e.target.classList.contains("qty") && setQty(e.target.closest(".item").dataset.code, e.target.value, false));
  items.addEventListener("change", (e) => e.target.classList.contains("qty") && setQty(e.target.closest(".item").dataset.code, e.target.value));
  items.addEventListener("focusin", (e) => e.target.classList.contains("qty") && e.target.select());
}

function wireSlip() {
  const dr = d();
  root.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const ds = t.dataset;
    if (ds.tab) {
      dr.tab = ds.tab;
      dr.search = "";
      persist();
      return redrawPicker();
    }
    if (ds.quick) {
      setQty(ds.quick, (dr.items[ds.quick] || 0) + 1);
      t.classList.add("pulse");
      return setTimeout(() => t.classList.remove("pulse"), 300);
    }
    if (ds.inc !== undefined || ds.dec !== undefined) {
      const code = t.closest(".item").dataset.code;
      return setQty(code, (dr.items[code] || 0) + (ds.inc !== undefined ? 1 : -1));
    }
    switch (ds.act) {
      case "make": return makePDF();
      case "list": return showList();
      case "add-part": return addPart();
      case "type-number": {
        const v = await promptBox("Slip number", "Type the number you want on this slip", dr.manualNumber, { placeholder: "e.g. 004512" });
        if (!v) return;
        const num = (v || "").trim().toUpperCase();
        if (num && !/^[A-Z0-9][A-Z0-9 \-\/.#]{0,29}$/.test(num)) return toast("Use letters, numbers and - / . # only (max 30).", "err", 5000);
        const clash = num && numberInUse(num);
        if (clash) return toast(`${num} is already used (${clash.takenBy}, ${fmtDateTime(clash.date)}).`, "err", 5000);
        dr.manualNumber = num;
        persist();
        return renderSlip();
      }
      case "auto-number":
        dr.manualNumber = "";
        persist();
        return renderSlip();
      case "clear":
        if (await confirmBox("Start again?", "This clears the fittings picked on this slip.", "Yes, clear", "No", true)) {
          state.draft = newDraft();
          save("draft");
          renderSlip();
        }
        return;
    }
  };
  root.querySelector("#taken-by").addEventListener("input", (e) => { dr.takenBy = e.target.value; persist(); refreshBar(); });
  root.querySelector("#storeman").addEventListener("input", (e) => { dr.storeman = e.target.value; persist(); refreshBar(); });
  root.querySelector("#job-ref").addEventListener("input", (e) => { dr.jobRef = e.target.value; persist(); });
  root.querySelector("#note").addEventListener("input", (e) => { dr.note = e.target.value; persist(); });
  wirePicker();
  root.querySelector(".cat-tab.sel")?.scrollIntoView({ block: "nearest", inline: "center" });
}

// ======================================================================= DONE (PDF ready)
let pdfCache = { id: null, file: null };

async function getPDF(slip) {
  if (pdfCache.id === slip.id && pdfCache.file) return pdfCache.file;
  const { file } = await buildSlipPDF(slip);
  pdfCache = { id: slip.id, file };
  return file;
}

function shareText(slip) {
  const pcs = slip.items.reduce((a, it) => a + it.qty, 0);
  return `HSSE Fittings – fittings taken\n${slip.number} · ${fmtDay(slip.date)} ${fmtTime(slip.date)}\nTaken by: ${slip.takenBy}${slip.storeman ? `\nBooked out by: ${slip.storeman}` : ""}${slip.jobRef ? `\nFor: ${slip.jobRef}` : ""}\n${slip.items.length} fittings, ${pcs} pcs`;
}

function renderDone() {
  const slip = state.slips.find((x) => x.id === doneId);
  if (!slip) return show("slip");
  const pcs = slip.items.reduce((a, it) => a + it.qty, 0);
  root.onclick = null;
  root.innerHTML = `
    <section class="done">
      <div class="done-tick" aria-hidden="true">✓</div>
      <h1>PDF ready</h1>
      <div class="done-number">${esc(slip.number)}</div>
      <p class="muted">Taken by ${esc(slip.takenBy)}${slip.storeman ? `<br/>Booked out by ${esc(slip.storeman)}` : ""}<br/>${slip.items.length} fittings · ${pcs} pcs<br/>${esc(fmtDateTime(slip.date))}${slip.jobRef ? `<br/>${esc(slip.jobRef)}` : ""}</p>
      <button type="button" class="btn btn-xl btn-wa" data-act="wa" disabled>💬 Send PDF on WhatsApp</button>
      <button type="button" class="btn btn-xl btn-mail" data-act="save" disabled>⬇ Save PDF</button>
      <button type="button" class="btn btn-ghost btn-lg" data-act="open" disabled>👁 Look at the PDF</button>
      <p class="muted small" id="pdf-status">Making the PDF…</p>
      <button type="button" class="btn btn-primary btn-xl" data-act="new">➕ New slip</button>
      <ul class="sum-list done-list">${slip.items.map((it) => `<li><span class="q-badge">${it.qty}</span> ${esc(it.name)}</li>`).join("")}</ul>
    </section>`;

  const status = root.querySelector("#pdf-status");
  // Make the PDF straight away, so tapping "Send" can open the share screen instantly
  getPDF(slip)
    .then(() => {
      root.querySelectorAll("[data-act='wa'],[data-act='save'],[data-act='open']").forEach((b) => (b.disabled = false));
      status.textContent = "";
    })
    .catch((e) => (status.textContent = `Could not make the PDF: ${e.message}`));

  root.onclick = async (e) => {
    const t = e.target.closest("[data-act]");
    if (!t || t.disabled) return;
    const file = pdfCache.id === slip.id ? pdfCache.file : null;
    switch (t.dataset.act) {
      case "new":
        return show("slip");
      case "save":
        downloadFile(file.name, file);
        return toast("PDF saved to your Downloads ✓");
      case "open": {
        const url = URL.createObjectURL(file);
        if (!window.open(url, "_blank")) location.href = url;
        return setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      case "wa": {
        // Phones: share the real PDF file – pick WhatsApp in the list
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: file.name, text: shareText(slip) });
          } catch (err) {
            if (err.name !== "AbortError") toast("Sharing did not work – use Save PDF and attach it in WhatsApp.", "err", 5000);
          }
          return;
        }
        // Computers / old phones: save the PDF, then open WhatsApp to attach it
        downloadFile(file.name, file);
        const go = await confirmBox("PDF saved", "This device can't attach files to WhatsApp by itself. The PDF is in your Downloads – WhatsApp will open now: tap 📎 and choose the PDF.", "Open WhatsApp", "Cancel");
        if (go) window.open(`https://wa.me/${waNumber(state.settings.officeWhatsApp)}?text=${encodeURIComponent(shareText(slip) + "\n(PDF attached)")}`, "_blank");
        return;
      }
    }
  };
}

// ======================================================================= RECENT
function renderRecent() {
  root.onclick = null;
  const list = state.slips;
  let lastDay = "";
  root.innerHTML = `
    <section class="page">
      <h1 class="page-title">🕘 Recent slips</h1>
      ${list.length ? `<input class="input search" type="search" id="r-search" placeholder="🔍 Search number, name, job, fitting…" autocomplete="off" />` : ""}
      <div class="jc-list" id="r-list"></div>
    </section>`;
  const draw = (q = "") => {
    q = q.trim().toLowerCase();
    const rows = list.filter((s) => !q || [s.number, s.takenBy, s.storeman, s.jobRef, s.note, ...s.items.map((i) => i.name)].join(" ").toLowerCase().includes(q));
    lastDay = "";
    root.querySelector("#r-list").innerHTML = !list.length
      ? `<div class="empty big">No slips yet.<br/><button type="button" class="btn btn-primary btn-lg" data-go="slip">📄 Make the first one</button></div>`
      : !rows.length
      ? `<div class="empty">Nothing found.</div>`
      : rows.map((s) => {
          const day = fmtDay(s.date);
          const head = day !== lastDay ? `<div class="day-head">${esc(day)}</div>` : "";
          lastDay = day;
          const pcs = s.items.reduce((a, it) => a + it.qty, 0);
          return `${head}<div class="jc">
            <button type="button" class="jc-open" data-open="${esc(s.id)}">
              <div class="jc-top"><span class="jc-num">${esc(s.number)}</span><span class="muted small">${esc(fmtTime(s.date))}</span></div>
              <div class="jc-client">${esc(s.takenBy)}${s.jobRef ? ` – ${esc(s.jobRef)}` : ""}</div>
              <div class="jc-meta">${s.items.length} fittings · ${pcs} pcs</div>
            </button>
            <button type="button" class="icon-btn" data-del="${esc(s.id)}" aria-label="Delete slip">🗑</button>
          </div>`;
        }).join("");
  };
  draw();
  root.querySelector("#r-search")?.addEventListener("input", debounce((e) => draw(e.target.value), 150));
  root.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.open) return show("done", t.dataset.open);
    if (t.dataset.go) return show(t.dataset.go);
    if (t.dataset.del) {
      const s = state.slips.find((x) => x.id === t.dataset.del);
      if (s && (await confirmBox("Delete slip?", `${s.number} will be removed from this phone.`, "Delete", "Keep", true))) {
        state.slips = state.slips.filter((x) => x.id !== s.id);
        await save("slips");
        renderRecent();
      }
    }
  };
}

