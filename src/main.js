import "./styles.css";
import { initStore, subscribe } from "./store.js";
import { $, $$ } from "./util.js";
import { toast } from "./ui.js";
import { render, show } from "./app.js";
import { startCatalogLoop, onCatalogChange } from "./catalogSync.js";

function updateNetChip() {
  const chip = $("#net-chip");
  chip.textContent = navigator.onLine ? "Online" : "Offline – still works";
  chip.className = `net-chip ${navigator.onLine ? "on" : "off"}`;
}

async function boot() {
  try {
    await initStore();
  } catch (e) {
    $("#app").innerHTML = `<div class="panel"><h2>Could not open storage</h2><p>${e.message}</p><p>Try closing private/incognito mode.</p></div>`;
    return;
  }
  const setHeaderH = () => document.documentElement.style.setProperty("--hh", $(".app-header").offsetHeight + "px");
  setHeaderH();
  window.addEventListener("resize", setHeaderH);

  $$("[data-nav]").forEach((b) => b.addEventListener("click", () => show(b.dataset.nav)));
  $("#net-chip").addEventListener("click", () => toast("Everything is saved on this phone. It works without signal.", "info", 4000));
  window.addEventListener("online", updateNetChip);
  window.addEventListener("offline", updateNetChip);

  subscribe((key) => {
    if (key === "all") render();
    if (key === "storage-error") toast("Phone storage is full! Download a backup in Settings and delete old slips.", "err", 6000);
  });
  onCatalogChange((info) => {
    if (info.updated && !info.firstLoad) toast("Fittings list updated from the office ✓", "info");
  });

  updateNetChip();
  render();
  startCatalogLoop();
  registerSW();
}

function registerSW() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker
    .register("/sw.js")
    .then(async (reg) => {
      await navigator.serviceWorker.ready;
      const urls = [location.origin + "/", ...performance.getEntriesByType("resource").map((e) => e.name)].filter(
        (u) => u.startsWith(location.origin) || u.includes("fonts.g")
      );
      (reg.active || navigator.serviceWorker.controller)?.postMessage({ type: "CACHE_URLS", urls });
    })
    .catch((e) => console.warn("SW registration failed", e));
}

boot();
