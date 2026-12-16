// Offline queue → Netlify Function → Supabase.
//
// Every saved/edited job card is marked syncState="pending". When the phone is
// online (and Cloud Sync is switched on in Office → Settings) the queue is pushed
// one card at a time. Failures stay "pending" and retry later – nothing is lost.

import { state, save } from "./store.js";

const ENDPOINT = "/.netlify/functions/sync-job-card";
let running = false;
let lastError = "";
const listeners = new Set();

export const onSyncChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const notify = () => listeners.forEach((fn) => fn(syncStatus()));

export function syncStatus() {
  const pending = state.jobCards.filter((c) => c.syncState !== "synced").length;
  return { enabled: !!state.settings.syncEnabled, online: navigator.onLine, pending, running, lastError };
}

/** Shape used by the database (snake_case – matches supabase/schema.sql). */
export function toRecord(card) {
  return {
    id: card.id,
    job_card_number: card.number,
    created_at: card.createdAt,
    job_date: card.jobDate,
    job_type: card.jobType,
    status: card.status,
    department: card.department,
    foreman_name: card.foremanName,
    client_name: card.clientName,
    site_name: card.siteName || "",
    location_note: card.locationNote || "",
    notes: card.notes || "",
    work_order: card.workOrder || "",
    labour_hours: Number(card.labourHours) || 0,
    crew_count: Number(card.crewCount) || 0,
    vehicle_reg: card.vehicleReg || "",
    number_typed: !!card.numberTyped,
    items: card.items.map((it) => ({
      code: it.code,
      name: it.name,
      category: it.category,
      qty_taken: it.qtyTaken,
      qty_used: it.qtyUsed ?? it.qtyTaken,
      unit_price_incl: it.unitPriceIncl,
      new_part: !!it.newPart,
    })),
    invoice_id: card.invoiceId || null,
    device_code: state.settings.deviceCode || "",
  };
}

export async function uploadJobCardToNetlify(card) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000); // patchy signal: don't hang forever
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-sync-key": state.settings.syncKey || "" },
      body: JSON.stringify({ jobCard: toRecord(card) }),
      signal: ctrl.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || `Sync failed with status ${response.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function flushQueue() {
  if (running || !state.settings.syncEnabled || !navigator.onLine) return notify();
  running = true;
  notify();
  try {
    const queue = state.jobCards.filter((c) => c.syncState !== "synced");
    for (const card of queue) {
      const stamp = card.updatedAt;
      try {
        await uploadJobCardToNetlify(card);
        // Only mark synced if it wasn't edited again while uploading
        if (card.updatedAt === stamp) {
          card.syncState = "synced";
          card.syncedAt = new Date().toISOString();
        }
        lastError = "";
      } catch (e) {
        lastError = e.name === "AbortError" ? "Timed out – weak signal" : e.message;
        break; // stop on first failure, retry later
      }
    }
    await save("jobCards");
  } finally {
    running = false;
    notify();
  }
}

export function startSyncLoop() {
  window.addEventListener("online", () => { notify(); flushQueue(); });
  window.addEventListener("offline", notify);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && flushQueue());
  setInterval(flushQueue, 60_000);
  flushQueue();
}
