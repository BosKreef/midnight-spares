// Toasts and simple modal dialogs (big buttons, plain words).
import { $, esc } from "./util.js";

let toastTimer;
export function toast(msg, kind = "ok", ms = 2600) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ""), ms);
}

/**
 * Open a modal. `html` is the body; buttons: [{label, value, cls}].
 * Resolves with the clicked value (or null on close). `onOpen(root)` can wire up extra inputs.
 */
export function modal({ title = "", html = "", buttons = [{ label: "OK", value: true, cls: "btn-primary" }], onOpen, wide = false, stacked = false }) {
  return new Promise((resolve) => {
    const root = $("#modal-root");
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.innerHTML = `
      <div class="modal ${wide ? "modal-wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head">
          <h2>${esc(title)}</h2>
          <button class="icon-btn" data-close aria-label="Close" type="button">✕</button>
        </div>
        <div class="modal-body">${html}</div>
        <div class="modal-actions ${stacked ? "stacked" : ""}">
          ${buttons.map((b, i) => `<button type="button" class="btn ${b.cls || "btn-ghost"}" data-i="${i}">${esc(b.label)}</button>`).join("")}
        </div>
      </div>`;
    const close = (v) => {
      wrap.remove();
      document.removeEventListener("keydown", onKey);
      resolve(v);
    };
    const onKey = (e) => e.key === "Escape" && close(null);
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap || e.target.closest("[data-close]")) return close(null);
      const b = e.target.closest("[data-i]");
      if (b) {
        const btn = buttons[+b.dataset.i];
        const v = typeof btn.value === "function" ? btn.value(wrap) : btn.value;
        if (v === undefined) return; // validator said "stay open"
        close(v);
      }
    });
    document.addEventListener("keydown", onKey);
    root.appendChild(wrap);
    onOpen?.(wrap);
    const first = wrap.querySelector("input, select, textarea") || wrap.querySelector(".modal-actions .btn-primary");
    setTimeout(() => first?.focus(), 50);
  });
}

export function confirmBox(title, message, yes = "Yes", no = "No", danger = false) {
  return modal({
    title,
    html: `<p class="big-text">${esc(message)}</p>`,
    buttons: [
      { label: no, value: false, cls: "btn-ghost" },
      { label: yes, value: true, cls: danger ? "btn-danger" : "btn-primary" },
    ],
  });
}

export function promptBox(title, label, value = "", { type = "text", placeholder = "", inputmode = "" } = {}) {
  return modal({
    title,
    html: `<label class="field"><span>${esc(label)}</span>
      <input class="input" id="prompt-input" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${inputmode ? `inputmode="${inputmode}"` : ""} autocomplete="off" /></label>`,
    buttons: [
      { label: "Cancel", value: null, cls: "btn-ghost" },
      { label: "OK", value: (w) => w.querySelector("#prompt-input").value.trim() || undefined, cls: "btn-primary" },
    ],
    onOpen: (w) => {
      const inp = w.querySelector("#prompt-input");
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && inp.value.trim()) w.querySelector(".modal-actions .btn-primary").click();
      });
    },
  });
}
