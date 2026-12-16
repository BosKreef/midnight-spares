// Settings (behind the office PIN): company details, names, fittings & prices, sharing the list, backup.
import { state, save, exportBackup, importBackup } from "./store.js";
import { esc, uuid, round2, toDateInput, fmtDate, downloadFile, toCSV, parseCSV, toInt } from "./util.js";
import { toast, modal, confirmBox, promptBox } from "./ui.js";
import { isOfficeUnlocked, verifyOfficePin, lockOffice, touchOffice, usingDefaultPin, changeOfficePin } from "./pin.js";
import { publishCatalog, checkForCatalogUpdate, unpublishedCount } from "./catalogSync.js";
import { CATEGORY_ICONS } from "./seed.js";

let catSearch = "";

export function renderSettings(root) {
  if (!isOfficeUnlocked()) return renderPin(root);
  touchOffice();
  const s = state.settings;
  const wasOpen = [...root.querySelectorAll("details.panel")].map((d) => d.open);
  const f = (key, label, o = {}) =>
    `<label class="field"><span>${label}</span><input class="input" data-set="${key}" type="${o.type || "text"}" ${o.im ? `inputmode="${o.im}"` : ""} value="${esc(s[key] ?? "")}" placeholder="${esc(o.ph || "")}" ${o.max ? `maxlength="${o.max}"` : ""}/></label>`;
  const tog = (key, label) => `<label class="check"><input type="checkbox" data-set="${key}" ${s[key] ? "checked" : ""}/> <span>${label}</span></label>`;
  const n = unpublishedCount();

  root.innerHTML = `
  <section class="page settings">
    <div class="office-top"><h1 class="page-title">⚙️ Settings</h1><button type="button" class="btn btn-ghost btn-sm" data-act="lock">🔒 Lock</button></div>
    ${usingDefaultPin() ? `<div class="alert">⚠️ The PIN is still 2580. Change it below under Security.</div>` : ""}

    <details class="panel" open>
      <summary>🏢 Details on the PDF</summary>
      ${f("companyName", "Company name")}
      <label class="field"><span>Address</span><textarea class="input" data-set="companyAddress" rows="2">${esc(s.companyAddress || "")}</textarea></label>
      <div class="row">${f("companyVatNo", "VAT number")}${f("companyPhone", "Phone number", { type: "tel" })}</div>
      ${tog("showPrices", "Show prices on the PDF")}
      ${f("vatRate", "VAT %", { type: "number", im: "decimal" })}
      ${f("officeWhatsApp", "Office WhatsApp number (for computers without sharing)", { type: "tel", ph: "082 123 4567" })}
      <div class="row">${f("slipPrefix", "Slip number start", { max: 6 })}${f("deviceCode", "This phone's letter (optional)", { max: 2, ph: "e.g. B" })}</div>
      <p class="muted small">More than one phone? Give each its own letter so numbers never clash: MS-2026-B001.</p>
    </details>

    <details class="panel">
      <summary>👷 Names (${state.workers.length})</summary>
      <div class="list-ed">${state.workers.map((w) => `
        <div class="le-row"><span>${esc(w.name)}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-rename="${esc(w.id)}">Rename</button>
          <button type="button" class="icon-btn" data-delname="${esc(w.id)}" aria-label="Delete">🗑</button></div>`).join("")}</div>
      <button type="button" class="btn btn-ghost" data-act="add-name">＋ Add name</button>
    </details>

    <details class="panel" id="catalog-panel">
      <summary>🔧 Fittings & prices (${state.catalog.length})</summary>
      <div class="publish-bar ${n ? "pending" : ""}">
        <div><strong>${n ? `${n} change(s) only on this phone` : "Fittings list is up to date ✓"}</strong>
          <small>Shared list from ${state.meta.catalogVersion ? esc(fmtDate(state.meta.catalogVersion)) : "–"}</small></div>
        <div class="row wrap">
          <button type="button" class="btn btn-save" data-act="publish" ${n ? "" : "disabled"}>📤 Publish to all phones</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="check">🔄 Check for updates</button>
        </div>
      </div>
      <p class="muted small">Prices include VAT. ⭐ = on the Quick strip. <span class="tag">new</span>/<span class="tag">changed</span> = not shared yet.</p>
      <input class="input search" type="search" id="cat-search" value="${esc(catSearch)}" placeholder="🔍 Find a fitting" />
      <div class="cat-ed" id="cat-ed">${catalogRows()}</div>
      <div class="row wrap">
        <button type="button" class="btn btn-ghost" data-act="add-category">＋ Add type of fitting</button>
        <label class="btn btn-ghost">⬆ Import CSV<input type="file" accept=".csv,text/csv" id="import-csv" hidden /></label>
        <button type="button" class="btn btn-ghost" data-act="export-catalog">⬇ Export CSV</button>
      </div>
      <p class="muted small">Import: save the Odyssey product list as CSV (Product code, Product description, Selling price inclusive, Stock on hand, Sub 2 department description).</p>
      ${f("publishKey", "Publish key (same as CATALOG_PUBLISH_KEY on Netlify)", { type: "password" })}
    </details>

    <details class="panel">
      <summary>🔒 Security</summary>
      <button type="button" class="btn btn-primary" data-act="change-pin">Change PIN</button>
    </details>

    <details class="panel">
      <summary>💾 Backup</summary>
      <p class="muted small">Slips are kept on this phone. Download a backup now and then.</p>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-act="backup">⬇ Download backup</button>
        <label class="btn btn-ghost">⬆ Restore backup<input type="file" accept=".json,application/json" id="restore" hidden /></label>
        <button type="button" class="btn btn-ghost" data-act="export-slips">⬇ All slips as CSV</button>
      </div>
    </details>
  </section>`;

  if (wasOpen.length) root.querySelectorAll("details.panel").forEach((d, i) => (d.open = !!wasOpen[i]));
  root.addEventListener("click", touchOffice, { once: true });

  root.querySelectorAll("[data-set]").forEach((inp) =>
    inp.addEventListener("change", async () => {
      const k = inp.dataset.set;
      let v = inp.type === "checkbox" ? inp.checked : inp.value.trim();
      if (k === "deviceCode" || k === "slipPrefix") v = String(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (k === "slipPrefix" && !v) v = "MS";
      if (k === "vatRate") {
        v = Number(v);
        if (!(v >= 0 && v <= 50)) return toast("VAT % looks wrong", "err");
      }
      s[k] = v;
      await save("settings");
      toast("Saved ✓");
    })
  );

  const catEd = root.querySelector("#cat-ed");
  root.querySelector("#cat-search").addEventListener("input", (e) => {
    catSearch = e.target.value;
    catEd.innerHTML = catalogRows();
  });
  catEd.addEventListener("change", async (e) => {
    const row = e.target.closest("[data-pcode]");
    if (!row) return;
    const p = state.catalog.find((x) => x.code === row.dataset.pcode);
    const pf = e.target.dataset.pf;
    if (pf === "priceIncl") p.priceIncl = round2(Number(e.target.value) || 0);
    if (pf === "quick") p.quick = e.target.checked;
    if (pf === "active") p.active = e.target.checked;
    if (!p.localOnly) p.dirty = true;
    await save("catalog");
    toast("Saved ✓ – Publish to share it");
  });
  root.querySelector("#import-csv").addEventListener("change", (e) => importCSV(e.target.files[0], root));
  root.querySelector("#restore").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!(await confirmBox("Restore backup?", "This replaces what is on this phone with the backup.", "Restore", "Cancel", true))) return;
      await importBackup(data);
      toast("Backup restored ✓");
    } catch (err) {
      toast(err.message || "Could not read that file", "err", 5000);
    }
  });

  root.onclick = async (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const ds = t.dataset;
    if (ds.addIn) return addFitting(root, ds.addIn);
    if (ds.rename) {
      const w = state.workers.find((x) => x.id === ds.rename);
      const name = await promptBox("Rename", "New name", w.name);
      if (name) { w.name = name; await save("workers"); renderSettings(root); }
      return;
    }
    if (ds.delname) {
      const w = state.workers.find((x) => x.id === ds.delname);
      if (await confirmBox("Remove name?", `Remove ${w.name} from the list?`, "Remove", "Keep", true)) {
        state.workers = state.workers.filter((x) => x.id !== w.id);
        await save("workers");
        renderSettings(root);
      }
      return;
    }
    switch (ds.act) {
      case "lock":
        lockOffice();
        toast("Locked 🔒");
        return renderPin(root);
      case "add-name": {
        const name = await promptBox("Add name", "Name and surname");
        if (name) { state.workers.push({ id: uuid(), name }); await save("workers"); renderSettings(root); }
        return;
      }
      case "publish": {
        if (!s.publishKey) return toast("Type the publish key first (bottom of this section)", "err", 5000);
        t.disabled = true;
        t.textContent = "Publishing…";
        try {
          const r = await publishCatalog();
          toast(`Published ✓ ${r.products} fittings – other phones get it within a minute`, "ok", 5000);
        } catch (err) {
          toast(err.message, "err", 6000);
        }
        return renderSettings(root);
      }
      case "check": {
        const r = await checkForCatalogUpdate();
        toast(!r.ok ? "Could not reach the shared list" : r.updated ? "Fittings list updated ✓" : "Already up to date ✓", r.ok ? "ok" : "err");
        return renderSettings(root);
      }
      case "add-category": {
        const name = await promptBox("New type of fitting", "Name", "", { placeholder: "e.g. Clamps" });
        if (name && !state.categories.includes(name)) {
          state.categories.push(name);
          state.meta.categoriesDirty = true;
          await save("categories");
          await save("meta");
          renderSettings(root);
        }
        return;
      }
      case "export-catalog": {
        const rows = [["Product code", "Product description", "Sub 2 department description", "Selling price inclusive", "Stock on hand", "Quick", "Active"]];
        for (const p of state.catalog) rows.push([p.code, p.name, p.category, p.priceIncl, p.stock, p.quick ? "Y" : "", p.active === false ? "N" : "Y"]);
        return downloadFile(`midnight-spares-fittings-${toDateInput()}.csv`, toCSV(rows), "text/csv");
      }
      case "export-slips": {
        const rows = [["Slip", "Date", "Time", "Taken by", "Job / site", "Code", "Fitting", "Qty", "Price incl", "Note"]];
        for (const sl of state.slips)
          for (const it of sl.items) rows.push([sl.number, fmtDate(sl.date), new Date(sl.date).toTimeString().slice(0, 5), sl.takenBy, sl.jobRef, it.code, it.name, it.qty, it.priceIncl, sl.note]);
        return downloadFile(`midnight-spares-slips-${toDateInput()}.csv`, toCSV(rows), "text/csv");
      }
      case "backup":
        downloadFile(`midnight-spares-backup-${toDateInput()}.json`, JSON.stringify(exportBackup(), null, 1), "application/json");
        return toast("Backup downloaded ✓");
      case "change-pin": {
        const p1 = await promptBox("New PIN", "4 to 8 numbers", "", { type: "password", inputmode: "numeric" });
        if (!p1) return;
        const p2 = await promptBox("Type it again", "Confirm new PIN", "", { type: "password", inputmode: "numeric" });
        if (p1 !== p2) return toast("PINs did not match", "err");
        try {
          await changeOfficePin(p1);
          toast("PIN changed ✓");
          renderSettings(root);
        } catch (err) {
          toast(err.message, "err");
        }
      }
    }
  };
}

function catalogRows() {
  const q = catSearch.trim().toLowerCase();
  const list = state.catalog.filter((p) => !q || `${p.name} ${p.code} ${p.category}`.toLowerCase().includes(q));
  if (!list.length && q) return `<div class="empty">No fittings found.</div>`;
  const byCat = {};
  if (!q) for (const c of state.categories) byCat[c] = [];
  for (const p of list) (byCat[p.category] ||= []).push(p);
  return Object.keys(byCat).sort().map((cat) => `
    <div class="ce-cat"><span>${CATEGORY_ICONS[cat] || "▫️"} ${esc(cat)} <small>(${byCat[cat].length})</small></span>
      <button type="button" class="ce-add" data-add-in="${esc(cat)}">＋ Add here</button></div>
    ${byCat[cat].map((p) => `
      <div class="ce-row ${p.active === false ? "off" : ""}" data-pcode="${esc(p.code)}">
        <div class="ce-name">${p.localOnly ? '<span class="tag">new</span> ' : p.dirty ? '<span class="tag">changed</span> ' : ""}${esc(p.name)}<small>${esc(p.code)}${p.addedBy ? ` · added by ${esc(p.addedBy)}` : ""}</small></div>
        <label class="ce-price"><span class="sr">Price incl. VAT</span>R <input class="input num" type="number" inputmode="decimal" step="0.01" min="0" data-pf="priceIncl" value="${p.priceIncl}" /></label>
        <label class="ce-tog" title="Quick strip"><input type="checkbox" data-pf="quick" ${p.quick ? "checked" : ""}/> ⭐</label>
        <label class="ce-tog" title="Show on the slip screen"><input type="checkbox" data-pf="active" ${p.active === false ? "" : "checked"}/> On</label>
      </div>`).join("")}`).join("");
}

async function addFitting(root, cat) {
  const res = await modal({
    title: "Add a fitting",
    html: `
      <label class="field"><span>Description (size + name)</span><input class="input" id="p-name" placeholder="e.g. 110mm HDPE Elbow 90°" /></label>
      <label class="field"><span>Code <small>(optional)</small></span><input class="input" id="p-code" placeholder="e.g. HDE110" /></label>
      <label class="field"><span>Type of fitting</span><select class="input" id="p-cat">${state.categories.map((c) => `<option ${c === cat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>Price incl. VAT (R)</span><input class="input" id="p-price" type="number" inputmode="decimal" step="0.01" /></label>
      <label class="check"><input type="checkbox" id="p-quick" /> <span>⭐ Put on the Quick strip</span></label>`,
    buttons: [
      { label: "Cancel", value: null },
      {
        label: "Add",
        cls: "btn-primary",
        value: (w) => {
          const name = w.querySelector("#p-name").value.trim();
          const code = w.querySelector("#p-code").value.trim().toUpperCase() || `NEW-${Date.now().toString(36).toUpperCase()}`;
          if (!name) { toast("Description is needed", "err"); return undefined; }
          if (state.catalog.some((p) => p.code === code)) { toast("That code already exists", "err"); return undefined; }
          return { code, name, category: w.querySelector("#p-cat").value, priceIncl: round2(Number(w.querySelector("#p-price").value) || 0), costExcl: 0, stock: 0, barcode: "", quick: w.querySelector("#p-quick").checked, active: true, localOnly: true, addedBy: "Office", addedAt: new Date().toISOString() };
        },
      },
    ],
  });
  if (!res) return;
  state.catalog.push(res);
  await save("catalog");
  toast("Fitting added ✓ – Publish to send it to all phones", "ok", 4000);
  renderSettings(root);
}

async function importCSV(file, root) {
  if (!file) return;
  const rows = parseCSV(await file.text());
  if (rows.length < 2) return toast("That file looks empty", "err");
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iCode = col("product code", "code"), iName = col("product description", "description", "name");
  const iPrice = col("selling price inclusive", "price incl", "selling price", "price"), iStock = col("stock on hand", "stock");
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
      if (!cat && !state.categories.includes("Other")) state.categories.push("Other");
      state.catalog.push({ code, name: (r[iName] || code).trim(), category: cat || "Other", priceIncl: price || 0, costExcl: 0, stock: iStock >= 0 ? toInt(r[iStock], 0) : 0, barcode: "", quick: false, active: true, localOnly: true, addedBy: "CSV import" });
      added++;
    }
  }
  await save("catalog");
  await save("categories");
  toast(`Import done: ${added} added, ${updated} updated ✓`, "ok", 5000);
  renderSettings(root);
}

// ---------------------------------------------------------------- PIN keypad
function renderPin(root) {
  let entered = "";
  root.onclick = null;
  root.innerHTML = `
    <section class="page pin-page">
      <div class="pin-lock" aria-hidden="true">🔒</div>
      <h1>Settings</h1>
      <p class="muted">Enter the office PIN to change names, fittings and prices.</p>
      <div class="pin-dots" aria-live="polite"></div>
      <div class="pin-pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="pin-key" data-k="${n}">${n}</button>`).join("")}
        <button type="button" class="pin-key ghost" data-k="clear" aria-label="Clear">C</button>
        <button type="button" class="pin-key" data-k="0">0</button>
        <button type="button" class="pin-key ghost" data-k="ok">OK</button>
      </div>
    </section>`;
  const dots = root.querySelector(".pin-dots");
  const draw = (err = false) => {
    dots.innerHTML = entered ? [...entered].map(() => "<span>●</span>").join("") : "<span class='muted'>– – – –</span>";
    dots.classList.toggle("shake", err);
  };
  const tryPin = async () => {
    if (await verifyOfficePin(entered)) return renderSettings(root);
    entered = "";
    draw(true);
    toast("Wrong PIN", "err");
  };
  root.querySelector(".pin-pad").addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (!k) return;
    if (k === "clear") entered = "";
    else if (k === "ok") return tryPin();
    else if (entered.length < 8) entered += k;
    draw();
    if (entered.length === 4 && usingDefaultPin()) tryPin();
  });
  draw();
}

