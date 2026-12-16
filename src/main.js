import "./styles.css";
import { initStore, state, subscribe } from "./store.js";
import { $, $$ } from "./util.js";
import { startSyncLoop, onSyncChange, syncStatus, flushQueue } from "./sync.js";
import { toast } from "./ui.js";
import { startCatalogLoop, onCatalogChange } from "./catalogSync.js";
import { renderNewCard } from "./views/newCard.js";
import { renderCards } from "./views/cards.js";
import { renderOffice } from "./views/office.js";

const VIEWS = { new: renderNewCard, cards: renderCards, office: renderOffice };
let current = "new";

function tabFromHash() {
  const t = location.hash.replace(/^#\/?/, "").split("/")[0];
  return VIEWS[t] ? t : "new";
}

export function go(tab, sub = "") {
  const hash = `#${tab}${sub ? "/" + sub : ""}`;
  if (location.hash !== hash) location.hash = hash;
  else render();
}

export function render() {
  current = tabFromHash();
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === current));
  const root = $("#app");
  root.dataset.view = current;
  VIEWS[current](root);
}

function updateBadges() {
  const open = state.jobCards.filter((c) => c.status === "open").length;
  const b = $("#cards-badge");
  b.hidden = !open;
  b.textContent = open > 99 ? "99+" : open;
}

function updateNetChip(s = syncStatus()) {
  const chip = $("#net-chip");
  let text, cls;
  if (!s.online) {
    text = s.pending && s.enabled ? `Offline · ${s.pending} waiting` : "Offline – still saving";
    cls = "off";
  } else if (!s.enabled) {
    text = "Saved on phone";
    cls = "local";
  } else if (s.running) {
    text = "Syncing…";
    cls = "busy";
  } else if (s.lastError) {
    text = `${s.pending} not sent – tap`;
    cls = "warn";
  } else if (s.pending) {
    text = `${s.pending} to send`;
    cls = "busy";
  } else {
    text = "All synced ✓";
    cls = "on";
  }
  chip.textContent = text;
  chip.className = `net-chip ${cls}`;
  chip.title = s.lastError || "";
}

async function boot() {
  try {
    await initStore();
  } catch (e) {
    $("#app").innerHTML = `<div class="panel"><h2>Could not open storage</h2><p>${e.message}</p><p>Try closing private/incognito mode.</p></div>`;
    return;
  }

  $$(".tab").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab)));
  window.addEventListener("hashchange", render);
  $("#net-chip").addEventListener("click", () => {
    const s = syncStatus();
    if (!s.enabled) return toast("Job cards are saved on this phone. Cloud sync can be switched on in Office → Settings.", "info", 4000);
    if (!s.online) return toast("No signal. Your job cards are safe and will send when signal is back.", "info", 4000);
    flushQueue();
    toast(s.lastError ? `Retrying… (${s.lastError})` : "Checking for unsent job cards…", "info");
  });

  subscribe((key) => {
    if (key === "jobCards" || key === "all") {
      updateBadges();
      updateNetChip();
    }
    if (key === "all") render();
    if (key === "storage-error") toast("Phone storage is full! Export a backup in Office → Settings.", "err", 6000);
  });
  onSyncChange(updateNetChip);

  const setHeaderH = () => document.documentElement.style.setProperty("--hh", $(".app-header").offsetHeight + "px");
  setHeaderH();
  window.addEventListener("resize", setHeaderH);

  updateBadges();
  updateNetChip();
  render();
  startSyncLoop();
  startCatalogLoop();
  onCatalogChange((info) => {
    if (info.updated && !info.firstLoad) toast("Parts list updated from the office ✓", "info");
    if (current === "office") render();
  });
  registerSW();
}

function registerSW() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker
    .register("/sw.js")
    .then(async (reg) => {
      await navigator.serviceWorker.ready;
      // Hand the files this page already loaded to the service worker so the app opens offline next time.
      const urls = [location.origin + "/", ...performance.getEntriesByType("resource").map((e) => e.name)].filter(
        (u) => u.startsWith(location.origin) || u.includes("fonts.g")
      );
      (reg.active || navigator.serviceWorker.controller)?.postMessage({ type: "CACHE_URLS", urls });
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            toast("App updated – it will use the new version next time you open it.", "info", 5000);
          }
        });
      });
    })
    .catch((e) => console.warn("SW registration failed", e));
}

boot();
