// Office PIN gate for Weekly Invoice / Settings.
//
// Fixes vs. the original helper:
//  • The PIN is stored as a SHA-256 hash in settings (changeable in Office → Settings),
//    not only as a hard-coded constant.
//  • The unlock expires after N idle minutes, so a phone left on the counter re-locks.
//  • Falls back gracefully where sessionStorage / crypto.subtle are unavailable.
//
// NOTE: this is a "stop accidental edits" guard for a shared phone, not real security –
// anything in a browser can be inspected. Protect money-related data server-side
// (Supabase RLS / Netlify Function auth) if the app goes multi-user.

import { state, save } from "./store.js";

export const DEFAULT_OFFICE_PIN = "2580";
const SESSION_UNLOCK_KEY = "midnight_spares_office_unlocked_until";
let memoryUnlock = 0; // fallback when sessionStorage is blocked

async function hashPin(pin) {
  const clean = String(pin ?? "").trim();
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("midnight-spares:" + clean));
    return "sha256:" + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "plain:" + clean; // non-HTTPS dev fallback
  }
}

function lockMs() {
  return Math.max(1, Number(state.settings?.autoLockMinutes) || 30) * 60 * 1000;
}

function readUntil() {
  try {
    return Number(sessionStorage.getItem(SESSION_UNLOCK_KEY)) || 0;
  } catch {
    return memoryUnlock;
  }
}
function writeUntil(ts) {
  memoryUnlock = ts;
  try {
    if (ts) sessionStorage.setItem(SESSION_UNLOCK_KEY, String(ts));
    else sessionStorage.removeItem(SESSION_UNLOCK_KEY);
  } catch {}
}

export function isOfficeUnlocked() {
  return readUntil() > Date.now();
}

/** Call on activity inside the office area to push the auto-lock back. */
export function touchOffice() {
  if (isOfficeUnlocked()) writeUntil(Date.now() + lockMs());
}

export function usingDefaultPin() {
  return !state.settings?.pinHash;
}

export async function verifyOfficePin(enteredPin) {
  const clean = String(enteredPin ?? "").trim();
  if (!/^\d{4,8}$/.test(clean)) return false;
  const stored = state.settings?.pinHash;
  const ok = stored ? (await hashPin(clean)) === stored : clean === DEFAULT_OFFICE_PIN;
  if (ok) writeUntil(Date.now() + lockMs());
  return ok;
}

export async function changeOfficePin(newPin) {
  const clean = String(newPin ?? "").trim();
  if (!/^\d{4,8}$/.test(clean)) throw new Error("PIN must be 4 to 8 numbers.");
  state.settings.pinHash = await hashPin(clean);
  await save("settings");
}

export function lockOffice() {
  writeUntil(0);
}
