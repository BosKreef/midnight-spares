// Offline storage: everything is kept on the phone (IndexedDB, falls back to localStorage).
import { seedCatalog, seedCategories, seedSettings, seedWorkers } from "./seed.js";
import { uuid } from "./util.js";

const DB_NAME = "midnight-spares-slips"; // new name: the old job-card data is not carried over
const STORE = "kv";
const LS_PREFIX = "midnight_spares_slips:";
const KEYS = ["settings", "catalog", "categories", "workers", "slips", "counters", "draft", "meta"];

let db = null;
const listeners = new Set();

export const state = {
  settings: null,
  catalog: [],
  categories: [],
  workers: [],
  slips: [], // saved slips, newest first
  counters: {},
  draft: null, // the slip being filled in – survives refresh
  meta: {},
};

function openDB() {
  return new Promise((resolve) => {
    if (!("indexedDB" in window)) return resolve(null);
    let req;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

const idbGet = (key) =>
  new Promise((resolve) => {
    const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(undefined);
  });

const idbSet = (key, value) =>
  new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

async function readKey(key) {
  if (db) {
    const v = await idbGet(key);
    if (v !== undefined) return v;
  }
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

async function writeKey(key, value) {
  const plain = value == null ? value : JSON.parse(JSON.stringify(value));
  if (db) {
    try {
      return await idbSet(key, plain);
    } catch (e) {
      console.warn("IndexedDB write failed, using localStorage", e);
    }
  }
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(plain));
  } catch (e) {
    console.error("Storage full or blocked", e);
    emit("storage-error");
  }
}

export async function initStore() {
  db = await openDB();
  for (const key of KEYS) {
    const v = await readKey(key);
    if (v !== undefined) state[key] = v;
  }
  if (!state.settings) {
    state.settings = seedSettings();
    state.catalog = seedCatalog();
    state.categories = seedCategories();
    state.workers = seedWorkers();
    state.meta = { createdAt: new Date().toISOString() };
    await Promise.all(["settings", "catalog", "categories", "workers", "meta"].map((k) => writeKey(k, state[k])));
  }
  state.settings = { ...seedSettings(), ...state.settings };
  // One-time: phones set up with the old placeholder company get the HSSE details
  if (state.settings.companyName === "Ruvan Construction") {
    const d = seedSettings();
    state.settings.companyName = d.companyName;
    if (!state.settings.companyAddress) state.settings.companyAddress = d.companyAddress;
    if (!state.settings.companyVatNo) state.settings.companyVatNo = d.companyVatNo;
    await writeKey("settings", state.settings);
  }
  // One-time: phones set up before prices became the default get prices switched on
  if (!state.meta.pricesDefaultOn) {
    state.settings.showPrices = true;
    state.meta.pricesDefaultOn = true;
    await writeKey("settings", state.settings);
    await writeKey("meta", state.meta);
  }
  navigator.storage?.persist?.().catch(() => {});
}

export async function save(key) {
  await writeKey(key, state[key]);
  emit(key);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(key) {
  listeners.forEach((fn) => fn(key));
}

// ---------- slip numbers: MS-2026-001 (or MS-2026-B001 on a phone with letter B) ----------
function numberParts(date) {
  const s = state.settings;
  const year = new Date(date).getFullYear();
  const dev = (s.deviceCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const prefix = (s.slipPrefix || "MS").toUpperCase();
  return { key: `${prefix}-${year}-${dev}`, make: (i) => `${prefix}-${year}-${dev}${String(i).padStart(3, "0")}` };
}

export function peekSlipNumber(date = new Date()) {
  const { key, make } = numberParts(date);
  const used = new Set(state.slips.map((x) => x.number));
  let n = (state.counters[key] || 0) + 1;
  while (used.has(make(n))) n++;
  return make(n);
}

export async function takeSlipNumber(date = new Date()) {
  const { key, make } = numberParts(date);
  const used = new Set(state.slips.map((x) => x.number));
  let n = (state.counters[key] || 0) + 1;
  while (used.has(make(n))) n++;
  state.counters[key] = n;
  await save("counters");
  return make(n);
}

export function numberInUse(num, ignoreId = "") {
  return state.slips.find((x) => x.number.toUpperCase() === String(num).toUpperCase() && x.id !== ignoreId);
}

export async function addWorker(name) {
  name = String(name || "").trim();
  if (!name) return null;
  const found = state.workers.find((w) => w.name.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const w = { id: uuid(), name };
  state.workers.push(w);
  await save("workers");
  return w;
}

/** How often each part has been taken – used for "Most used". */
export function usageCounts() {
  const counts = {};
  for (const s of state.slips) for (const it of s.items || []) counts[it.code] = (counts[it.code] || 0) + (it.qty || 0);
  return counts;
}

export function exportBackup() {
  const out = { app: "midnight-spares-slips", exportedAt: new Date().toISOString() };
  for (const k of KEYS) if (k !== "draft") out[k] = state[k];
  return out;
}

export async function importBackup(data) {
  if (!data || data.app !== "midnight-spares-slips") throw new Error("This is not a Midnight Spares backup file.");
  for (const k of KEYS) {
    if (k === "draft" || data[k] === undefined) continue;
    state[k] = data[k];
    await writeKey(k, state[k]);
  }
  state.settings = { ...seedSettings(), ...state.settings };
  emit("all");
}
