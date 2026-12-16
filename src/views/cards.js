// JOB CARDS & SHARE – find saved cards, update used quantities / status, send them.
import { state, save, getCard, upsertCard, deleteCard } from "../store.js";
import { esc, fmtDate, fmtDateTime, fmtTime, money, toInt, weekRange, debounce, uuid, toLocalInput } from "../util.js";
import { toast, confirmBox } from "../ui.js";
import { JOB_TYPES, STATUSES, cardTotals } from "../share.js";
import { shareButtonsHTML, wireShareButtons } from "../cardShare.js";
import { isOfficeUnlocked } from "../pin.js";
import { flushQueue } from "../sync.js";
import { go } from "../main.js";
import { checkManualNumber } from "./newCard.js";
import { promptBox } from "../ui.js";

const filters = { q: "", status: "active", when: "all", client: "" };
let root;

export function renderCards(el) {
  root = el;
  const id = location.hash.split("/")[1];
  if (id && getCard(decodeURIComponent(id))) {
    renderDetail(getCard(decodeURIComponent(id)));
    return window.scrollTo({ top: 0 });
  }
  renderList();
}

// ---------------------------------------------------------------- list
function filtered() {
  const q = filters.q.trim().toLowerCase();
  let list = state.jobCards;
  if (filters.status === "active") list = list.filter((c) => c.status === "open" || c.status === "completed");
  else if (filters.status !== "all") list = list.filter((c) => c.status === filters.status);
  if (filters.client) list = list.filter((c) => c.clientName === filters.client);
  if (filters.when !== "all") {
    const { start, end } = weekRange(new Date(), filters.when === "last" ? -1 : 0);
    list = list.filter((c) => {
      const d = new Date(c.jobDate);
      return d >= start && d <= end;
    });
  }
  if (q) {
    list = list.filter((c) =>
      [c.number, c.clientName, c.siteName, c.foremanName, c.department, c.locationNote, c.notes, c.workOrder, c.vehicleReg, ...c.items.map((i) => i.name)]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }
  return [...list].sort((a, b) => new Date(b.jobDate) - new Date(a.jobDate));
}

function listHTML() {
  const list = filtered();
  if (!state.jobCards.length) {
    return `<div class="empty big">No job cards yet.<br/><button type="button" class="btn btn-primary btn-lg" data-act="new">➕ Make the first one</button></div>`;
  }
  if (!list.length) return `<div class="empty">No job cards match. <button type="button" class="btn btn-ghost" data-act="clear">Show all</button></div>`;

  let lastDay = "";
  return list
    .map((c) => {
      const t = cardTotals(c);
      const day = fmtDate(c.jobDate);
      const head = day !== lastDay ? `<div class="day-head">${esc(day)}</div>` : "";
      lastDay = day;
      return `${head}
      <button type="button" class="jc" data-open="${esc(c.id)}">
        <div class="jc-top">
          <span class="jc-num">${esc(c.number)}</span>
          <span class="pill st-${c.status}">${esc(STATUSES[c.status]?.short || c.status)}</span>
        </div>
        <div class="jc-client">${esc(JOB_TYPES[c.jobType]?.icon || "")} ${esc(c.clientName)}${c.siteName ? ` – ${esc(c.siteName)}` : ""}</div>
        <div class="jc-meta">${esc(fmtTime(c.jobDate))} · ${esc(c.foremanName)} · ${t.lines} items / ${t.pieces} pcs
          ${state.settings.syncEnabled ? `<span class="sync-dot ${c.syncState === "synced" ? "ok" : ""}" title="${c.syncState === "synced" ? "Sent to office database" : "Waiting to send"}"></span>` : ""}</div>
      </button>`;
    })
    .join("");
}

function renderList() {
  const clients = [...new Set(state.jobCards.map((c) => c.clientName))].sort();
  const chip = (key, val, label) => `<button type="button" class="chip ${filters[key] === val ? "sel" : ""}" data-f="${key}" data-v="${val}">${label}</button>`;
  root.innerHTML = `
    <section class="page">
      <h1 class="page-title">📋 Job Cards</h1>
      <input class="input search" type="search" id="jc-search" value="${esc(filters.q)}" placeholder="🔍 Search number, client, site, name, part…" autocomplete="off" />
      <div class="chip-row">
        ${chip("status", "active", "Open & Done")}${chip("status", "open", "Open")}${chip("status", "completed", "Done")}${chip("status", "invoiced", "Invoiced")}${chip("status", "all", "All")}
      </div>
      <div class="chip-row">
        ${chip("when", "all", "Any date")}${chip("when", "this", "This week")}${chip("when", "last", "Last week")}
        <select class="input select-sm" id="jc-client" aria-label="Filter by client">
          <option value="">All clients</option>
          ${clients.map((c) => `<option ${filters.client === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
        </select>
      </div>
      <div class="jc-list" id="jc-list">${listHTML()}</div>
    </section>`;

  root.onclick = (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.open) return go("cards", t.dataset.open);
    if (t.dataset.f) {
      filters[t.dataset.f] = t.dataset.v;
      return renderList();
    }
    if (t.dataset.act === "new") return go("new");
    if (t.dataset.act === "clear") {
      Object.assign(filters, { q: "", status: "all", when: "all", client: "" });
      return renderList();
    }
  };
  root.querySelector("#jc-search").addEventListener(
    "input",
    debounce((e) => {
      filters.q = e.target.value;
      root.querySelector("#jc-list").innerHTML = listHTML();
    }, 150)
  );
  root.querySelector("#jc-client").addEventListener("change", (e) => {
    filters.client = e.target.value;
    renderList();
  });
}

// ---------------------------------------------------------------- detail
function renderDetail(card) {
  const locked = card.status === "invoiced";
  const t = cardTotals(card);
  const showPrice = state.settings.showPricesToCrew || isOfficeUnlocked();
  root.innerHTML = `
    <section class="page detail">
      <button type="button" class="btn btn-ghost back" data-act="back">← All job cards</button>
      <div class="detail-head">
        <h1>${esc(card.number)}${card.numberTyped ? ' <span class="tag">typed</span>' : ""}</h1>
        <span class="pill big st-${card.status}">${esc(STATUSES[card.status]?.label || card.status)}</span>
      </div>

      <div class="review">
        <div class="rv"><span>When</span><strong>${esc(fmtDateTime(card.jobDate))}</strong></div>
        <div class="rv"><span>Job type</span><strong>${esc(JOB_TYPES[card.jobType]?.icon || "")} ${esc(JOB_TYPES[card.jobType]?.label || card.jobType)}</strong></div>
        <div class="rv"><span>Department</span><strong>${esc(card.department)}</strong></div>
        <div class="rv"><span>Client</span><strong>${esc(card.clientName)}${card.siteName ? ` – ${esc(card.siteName)}` : ""}</strong></div>
        <div class="rv"><span>Foreman</span><strong>${esc(card.foremanName)}</strong></div>
        ${card.locationNote ? `<div class="rv"><span>Location</span><strong>${esc(card.locationNote)}</strong></div>` : ""}
        ${card.invoiceNumber ? `<div class="rv"><span>Invoice</span><strong>${esc(card.invoiceNumber)}</strong></div>` : ""}
      </div>

      <h2 class="q">🔧 Spares ${locked ? "" : "<small>– after the job, set how many were really USED. The rest go back to the office.</small>"}</h2>
      <div class="used-table">
        <div class="ut-head"><span>Item</span><span>Taken</span><span>Used</span></div>
        ${card.items.map((it, i) => `
          <div class="ut-row" data-i="${i}">
            <div class="ut-name">${esc(it.name)}<small>${esc(it.code)}${showPrice ? ` · ${money(it.unitPriceIncl)}` : ""}</small></div>
            <div class="ut-taken">${it.qtyTaken}</div>
            <div class="ut-used">
              ${locked ? `<strong>${it.qtyUsed ?? it.qtyTaken}</strong>` : `
              <div class="stepper sm">
                <button type="button" class="step-btn" data-used="-1" aria-label="One less used">−</button>
                <input class="qty" type="number" inputmode="numeric" min="0" max="${it.qtyTaken}" value="${it.qtyUsed ?? it.qtyTaken}" aria-label="Used ${esc(it.name)}" />
                <button type="button" class="step-btn plus" data-used="1" aria-label="One more used">+</button>
              </div>`}
            </div>
          </div>`).join("")}
        <div class="ut-foot">
          <span>Taken ${t.pieces} pcs · Used ${t.used} pcs</span>
          ${t.returned ? `<span class="ret">↩ Bring back ${t.returned} pcs</span>` : ""}
          ${showPrice ? `<span>Value used: <strong>${money(t.valueIncl)}</strong></span>` : ""}
        </div>
      </div>

      <div class="panel extras-edit">
        <h2 class="q">➕ Extra details</h2>
        <div class="row wrap">
          <label class="field"><span>Client work order / ref.</span><input class="input" data-cx="workOrder" maxlength="40" value="${esc(card.workOrder || "")}" ${locked ? "disabled" : ""} /></label>
          <label class="field"><span>Hours on site</span><input class="input" data-cx="labourHours" type="number" inputmode="decimal" step="0.5" min="0" max="48" value="${esc(card.labourHours || "")}" ${locked ? "disabled" : ""} /></label>
          <label class="field"><span>Crew on site</span><input class="input" data-cx="crewCount" type="number" inputmode="numeric" min="0" max="50" value="${esc(card.crewCount || "")}" ${locked ? "disabled" : ""} /></label>
          <label class="field"><span>Vehicle reg.</span><input class="input" data-cx="vehicleReg" maxlength="20" value="${esc(card.vehicleReg || "")}" ${locked ? "disabled" : ""} /></label>
        </div>
      </div>
      <label class="field"><span>Notes</span>
        <textarea class="input" id="card-notes" rows="3" ${locked ? "disabled" : ""}>${esc(card.notes || "")}</textarea>
      </label>

      ${locked ? `<p class="muted">This card is on invoice ${esc(card.invoiceNumber || "")} and can't be changed. The office can void the invoice to unlock it.</p>` : `
      <div class="status-row">
        ${card.status !== "completed" && card.status !== "cancelled" ? `<button type="button" class="btn btn-save btn-lg" data-status="completed">✅ Mark job done</button>` : ""}
        ${card.status === "completed" || card.status === "cancelled" ? `<button type="button" class="btn btn-ghost btn-lg" data-status="open">↺ Re-open</button>` : ""}
        ${card.status !== "cancelled" ? `<button type="button" class="btn btn-ghost" data-status="cancelled">Cancel card</button>` : ""}
      </div>`}

      <h2 class="q">📤 Send this job card</h2>
      ${shareButtonsHTML(card.id)}

      <div class="detail-more">
        <button type="button" class="btn btn-ghost" data-act="copy-new">⧉ Use same spares for a new card</button>
        ${isOfficeUnlocked() && !locked ? `<button type="button" class="btn btn-ghost" data-act="renumber">✎ Change number</button>` : ""}
        ${isOfficeUnlocked() && !locked ? `<button type="button" class="btn btn-danger" data-act="delete">🗑 Delete card</button>` : ""}
      </div>
      ${card.history?.length ? `<details class="history"><summary>History</summary><ul>${card.history.map((h) => `<li>${esc(fmtDateTime(h.at))} – ${esc(h.what)}</li>`).join("")}</ul></details>` : ""}
    </section>`;

  wireShareButtons(root.querySelector(".share-grid").parentElement, getCard);

  const commit = debounce(async (what) => {
    card.history = [...(card.history || []), { at: new Date().toISOString(), what }];
    await upsertCard(card);
    flushQueue();
  }, 600);

  root.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.act === "back") return go("cards");
    if (t.dataset.used) {
      const i = +t.closest(".ut-row").dataset.i;
      const it = card.items[i];
      it.qtyUsed = Math.max(0, Math.min(it.qtyTaken, (it.qtyUsed ?? it.qtyTaken) + +t.dataset.used));
      commit("Used quantities updated");
      return renderDetail(card);
    }
    if (t.dataset.status) {
      const s = t.dataset.status;
      if (s === "cancelled" && !(await confirmBox("Cancel this job card?", "It will not go on any invoice. You can re-open it later.", "Yes, cancel it", "No", true))) return;
      card.status = s;
      card.history = [...(card.history || []), { at: new Date().toISOString(), what: `Status → ${STATUSES[s].label}` }];
      await upsertCard(card);
      flushQueue();
      toast(s === "completed" ? "Marked as done ✓" : `Status: ${STATUSES[s].label}`);
      return renderDetail(card);
    }
    if (t.dataset.act === "copy-new") {
      state.draft = {
        id: uuid(), step: 1, jobDate: toLocalInput(new Date()), dateEdited: false,
        jobType: card.jobType, foremanName: state.meta.lastForeman || card.foremanName, department: card.department,
        clientName: card.clientName, siteName: card.siteName, locationNote: "", notes: "",
        items: Object.fromEntries(card.items.map((it) => [it.code, it.qtyTaken])), tab: "__selected", search: "",
        manualNumber: "", workOrder: "", labourHours: "", vehicleReg: card.vehicleReg || "", crewCount: "",
      };
      await save("draft");
      toast("Copied – check the details and save.");
      return go("new");
    }
    if (t.dataset.act === "renumber") {
      const v = await promptBox("Change job card number", "New number", card.number);
      if (!v) return;
      const num = v.trim().toUpperCase();
      if (num === card.number) return;
      const err = checkManualNumber(num, card.id);
      if (err) return toast(err, "err", 5000);
      card.history = [...(card.history || []), { at: new Date().toISOString(), what: `Number changed from ${card.number} to ${num}` }];
      card.number = num;
      card.numberTyped = true;
      await upsertCard(card);
      flushQueue();
      toast("Number changed ✓");
      return renderDetail(card);
    }
    if (t.dataset.act === "delete") {
      if (await confirmBox("Delete job card?", `${card.number} will be removed from this phone for good.`, "Delete", "Keep", true)) {
        await deleteCard(card.id);
        toast("Deleted");
        go("cards");
      }
    }
  };

  root.querySelectorAll(".ut-row .qty").forEach((inp) =>
    inp.addEventListener("change", () => {
      const it = card.items[+inp.closest(".ut-row").dataset.i];
      it.qtyUsed = Math.max(0, Math.min(it.qtyTaken, toInt(inp.value, it.qtyTaken)));
      commit("Used quantities updated");
      renderDetail(card);
    })
  );
  root.querySelectorAll("[data-cx]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const k = inp.dataset.cx;
      card[k] = k === "labourHours" || k === "crewCount" ? Math.max(0, Number(inp.value) || 0) : inp.value.trim().slice(0, 40);
      if (k === "vehicleReg") card[k] = card[k].toUpperCase();
      commit("Extra details updated");
    })
  );
  root.querySelector("#card-notes")?.addEventListener("input", (e) => {
    card.notes = e.target.value;
    commit("Notes updated");
  });
}
