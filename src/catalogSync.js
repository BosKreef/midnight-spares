// Shared parts list ("catalogue") for every phone.
//
// The live list is public/catalog.json in the GitHub repo.
//  • Phones READ it from /.netlify/functions/catalog (straight from GitHub, so changes show
//    within seconds) or, if that isn't set up, from the deployed /catalog.json (after Netlify rebuilds).
//  • The office PUBLISHES changes with /.netlify/functions/publish-catalog, which commits
//    catalog.json to GitHub. Netlify then rebuilds automatically too.
//
// Local changes not yet published are flagged on the product:
//   localOnly: true  → new part, only on this phone so far
//   dirty: true      → existing part edited on this phone (price, ⭐, on/off)
// Those are never overwritten by an incoming list; everything else follows the newest list.

import { state, save } from "./store.js";

const READ_URLS = ["/.netlify/functions/catalog", "/catalog.json"];
const listeners = new Set();
let checking = false;

export const onCatalogChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const notify = (info) => listeners.forEach((fn) => fn(info));

export function unpublishedCount() {
  return state.catalog.filter((p) => p.localOnly || p.dirty).length + (state.meta.categoriesDirty ? 1 : 0);
}

async function getJSON(url, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(`${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store", signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

function validList(data) {
  return data && data.app === "midnight-spares" && Array.isArray(data.products) && typeof data.version === "string";
}

export async function fetchRemoteCatalog() {
  for (const url of READ_URLS) {
    try {
      const data = await getJSON(url);
      if (validList(data)) return data;
    } catch {
      /* try the next source */
    }
  }
  return null;
}

const clean = (p) => ({
  code: String(p.code || "").trim(),
  name: String(p.name || "").trim(),
  category: String(p.category || "Other").trim(),
  priceIncl: Math.max(0, Number(p.priceIncl) || 0),
  costExcl: Math.max(0, Number(p.costExcl) || 0),
  stock: Number.isFinite(Number(p.stock)) ? Number(p.stock) : 0,
  barcode: String(p.barcode || ""),
  quick: !!p.quick,
  active: p.active !== false,
});

/** Merge a newer shared list into this phone. Returns true if anything changed. */
export async function applyRemoteCatalog(remote, { force = false } = {}) {
  if (!validList(remote)) return false;
  if (!force && state.meta.catalogVersion && remote.version <= state.meta.catalogVersion) return false;

  const firstLoad = !state.meta.catalogVersion;
  const localByCode = new Map(state.catalog.map((p) => [p.code, p]));
  const next = [];
  const seen = new Set();
  for (const raw of remote.products) {
    const p = clean(raw);
    if (!p.code || !p.name || seen.has(p.code)) continue;
    seen.add(p.code);
    const local = localByCode.get(p.code);
    next.push(local && (local.dirty || local.localOnly) ? { ...local, localOnly: false } : p);
  }
  // keep this phone's unpublished new parts
  for (const p of state.catalog) if (!seen.has(p.code) && p.localOnly) next.push(p);

  const cats = [...new Set([...(remote.categories || []), ...next.map((p) => p.category), ...(state.meta.categoriesDirty ? state.categories : [])])];
  state.catalog = next;
  state.categories = cats;
  state.meta.catalogVersion = remote.version;
  state.meta.catalogCheckedAt = new Date().toISOString();
  await save("catalog");
  await save("categories");
  await save("meta");
  notify({ updated: true, firstLoad, version: remote.version });
  return true;
}

export async function checkForCatalogUpdate({ force = false } = {}) {
  if (checking || !navigator.onLine) return { ok: false, reason: "offline" };
  checking = true;
  try {
    const remote = await fetchRemoteCatalog();
    if (!remote) return { ok: false, reason: "unreachable" };
    const updated = await applyRemoteCatalog(remote, { force });
    state.meta.catalogCheckedAt = new Date().toISOString();
    await save("meta");
    return { ok: true, updated, version: remote.version };
  } finally {
    checking = false;
  }
}

/** Office: send this phone's parts list to GitHub so every phone gets it. */
export async function publishCatalog() {
  // Pull in anything another phone published first, so nobody's new parts get wiped out
  const remote = await fetchRemoteCatalog();
  if (remote) await applyRemoteCatalog(remote);
  const version = new Date().toISOString();
  const payload = {
    app: "midnight-spares",
    version,
    note: "Live parts list. Edit in the app (Office > Settings > Spares > Publish) or directly here on GitHub; bump 'version' when editing by hand.",
    categories: state.categories,
    products: state.catalog.map(clean).filter((p) => p.code && p.name),
  };
  const r = await fetch("/.netlify/functions/publish-catalog", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-key": state.settings.publishKey || "" },
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 404) throw new Error("Publishing only works on the Netlify site deployed from GitHub (with the publish settings filled in).");
  if (!r.ok || !data.ok) throw new Error(data.error || `Publish failed (${r.status})`);
  for (const p of state.catalog) {
    delete p.localOnly;
    delete p.dirty;
  }
  state.meta.catalogVersion = version;
  state.meta.categoriesDirty = false;
  state.meta.lastPublished = version;
  await save("catalog");
  await save("meta");
  notify({ published: true, version });
  return data;
}

export function startCatalogLoop() {
  const run = () => checkForCatalogUpdate().catch(() => {});
  run();
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && run());
  setInterval(run, 5 * 60 * 1000);
}
