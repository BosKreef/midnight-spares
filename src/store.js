// Offline-first storage layer.
//
// Everything lives in IndexedDB (falls back to localStorage) and is held in memory
// while the app runs. All reads/writes go through this file, so swapping to
// Supabase / Firebase / Netlify Functions later only touches this module and sync.js.

import { seedCatalog, seedCategories, seedClients, seedDepartments, seedSettings, seedWorkers } from "./seed.js";
import { uuid } from "./util.js";

const DB_NAME = "midnight-spares";
const DB_VERSION = 1;
const STORE = "kv";
const LS_PREFIX = "midnight_spares:";
const KEYS = ["settings", "catalog", "categories", "departments", "workers", "clients", "jobCards", "invoices", "counters", "draft", "meta"];

let db = null;
const listeners = new Set();

export const state = {
  settings: null,
  catalog: [],
  categories: [],
  departments: [],
  workers: [],
  clients: [],
  jobCards: [],
  invoices: [],
  counters: {}, // { "MS-2026": 12, "INV-2026": 3 }
  draft: null, // unfinished job card – survives refresh
  meta: {},
};

// ---------- low level ----------
function openDB() {
  return new Promise((resolve) => {
    if (!("indexedDB" in window)) return resolve(null);
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

function idbGet(key) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, "readonly");
    const r = tx.objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(undefined);
  });
}

function idbSet(key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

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
      await idbSet(key, plain);
      return;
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

// ---------- public API ----------
export async function initStore() {
  db = await openDB();
  for (const key of KEYS) {
    const v = await readKey(key);
    if (v !== undefined) state[key] = v;
  }
  // First run → seed
  if (!state.settings) {
    state.settings = seedSettings();
    state.catalog = seedCatalog();
    state.categories = seedCategories();
    state.departments = seedDepartments();
    state.workers = seedWorkers();
    state.clients = seedClients();
    state.meta = { createdAt: new Date().toISOString(), schema: 1 };
    await Promise.all(["settings", "catalog", "categories", "departments", "workers", "clients", "meta"].map((k) => writeKey(k, state[k])));
  }
  // Fill any new settings keys added in later versions
  state.settings = { ...seedSettings(), ...state.settings };
  // Ask the browser not to clear our data when space runs low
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

// ---------- numbering ----------
/** Reserve the next number, e.g. MS-2026-001 or MS-2026-B001 when a device code is set. */
export async function nextJobNumber(date = new Date()) {
  const s = state.settings;
  const year = new Date(date).getFullYear();
  const dev = (s.deviceCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const key = `${s.jobPrefix || "MS"}-${year}-${dev}`;
  // Never reuse a number that already exists (e.g. after a restore)
  let n = (state.counters[key] || 0) + 1;
  const existing = new Set(state.jobCards.map((c) => c.number));
  const make = (i) => `${s.jobPrefix || "MS"}-${year}-${dev}${String(i).padStart(3, "0")}`;
  while (existing.has(make(n))) n++;
  state.counters[key] = n;
  await save("counters");
  return make(n);
}

/** Preview the number without reserving it (shown on Step 1). */
export function peekJobNumber(date = new Date()) {
  const s = state.settings;
  const year = new Date(date).getFullYear();
  const dev = (s.deviceCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const key = `${s.jobPrefix || "MS"}-${year}-${dev}`;
  const existing = new Set(state.jobCards.map((c) => c.number));
  let n = (state.counters[key] || 0) + 1;
  const make = (i) => `${s.jobPrefix || "MS"}-${year}-${dev}${String(i).padStart(3, "0")}`;
  while (existing.has(make(n))) n++;
  return make(n);
}

export async function nextInvoiceNumber() {
  const s = state.settings;
  const year = new Date().getFullYear();
  const key = `${s.invoicePrefix || "INV"}-${year}`;
  const existing = new Set(state.invoices.map((i) => i.number));
  let n = (state.counters[key] || 0) + 1;
  const make = (i) => `${key}-${String(i).padStart(3, "0")}`;
  while (existing.has(make(n))) n++;
  state.counters[key] = n;
  await save("counters");
  return make(n);
}

// ---------- job cards ----------
export function getCard(id) {
  return state.jobCards.find((c) => c.id === id);
}

export async function upsertCard(card) {
  card.updatedAt = new Date().toISOString();
  card.syncState = "pending";
  const i = state.jobCards.findIndex((c) => c.id === card.id);
  if (i >= 0) state.jobCards[i] = card;
  else state.jobCards.unshift(card);
  await save("jobCards");
  return card;
}

export async function deleteCard(id) {
  state.jobCards = state.jobCards.filter((c) => c.id !== id);
  await save("jobCards");
}

// ---------- lists (workers, clients, departments) ----------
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

export async function addClient(name, site) {
  name = String(name || "").trim();
  if (!name) return null;
  let c = state.clients.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!c) {
    c = { id: uuid(), name, email: "", phone: "", vatNo: "", address: "", sites: [] };
    state.clients.push(c);
  }
  site = String(site || "").trim();
  if (site && !c.sites.some((s) => s.toLowerCase() === site.toLowerCase())) c.sites.push(site);
  await save("clients");
  return c;
}

export function findClient(name) {
  return state.clients.find((c) => c.name.toLowerCase() === String(name || "").toLowerCase());
}

/** How often each product has been booked – used to sort "Most used". */
export function usageCounts() {
  const counts = {};
  for (const c of state.jobCards) for (const it of c.items || []) counts[it.code] = (counts[it.code] || 0) + (it.qtyTaken || 0);
  return counts;
}

// ---------- backup ----------
export function exportBackup() {
  const out = { app: "midnight-spares", exportedAt: new Date().toISOString() };
  for (const k of KEYS) if (k !== "draft") out[k] = state[k];
  return out;
}

export async function importBackup(data) {
  if (!data || data.app !== "midnight-spares") throw new Error("This is not a Midnight Spares backup file.");
  for (const k of KEYS) {
    if (k === "draft" || data[k] === undefined) continue;
    state[k] = data[k];
    await writeKey(k, state[k]);
  }
  state.settings = { ...seedSettings(), ...state.settings };
  emit("all");
}
