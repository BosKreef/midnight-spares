// One place for "send this job card" buttons, used by the confirmation screen and the Job Cards list.
import { state } from "./store.js";
import { esc, copyText, isValidEmail } from "./util.js";
import { toast, modal } from "./ui.js";
import {
  jobCardWhatsAppText, jobCardEmailText, jobCardEmailSubject,
  openWhatsApp, openEmail, canNativeShare, nativeShare,
} from "./share.js";
import { findClient } from "./store.js";

export function shareButtonsHTML(cardId, { big = true } = {}) {
  const cls = big ? "btn btn-xl" : "btn";
  return `
    <div class="share-grid" data-card="${esc(cardId)}">
      <button type="button" class="${cls} btn-wa" data-share="wa"><span aria-hidden="true">💬</span> Send via WhatsApp</button>
      <button type="button" class="${cls} btn-mail" data-share="email"><span aria-hidden="true">✉️</span> Send via Email</button>
      ${canNativeShare() ? `<button type="button" class="${cls} btn-ghost" data-share="native"><span aria-hidden="true">📤</span> Share another way</button>` : ""}
      <div class="share-copy">
        <button type="button" class="btn btn-ghost" data-share="copy-wa">📋 Copy WhatsApp message</button>
        <button type="button" class="btn btn-ghost" data-share="copy-email">📋 Copy email summary</button>
      </div>
    </div>`;
}

const opts = () => ({ prices: !!state.settings.showPricesToCrew });

export function wireShareButtons(root, getCard) {
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-share]");
    if (!b) return;
    const card = getCard(b.closest("[data-card]").dataset.card);
    if (!card) return;
    const kind = b.dataset.share;

    if (kind === "wa") {
      const phone = await pickWhatsAppNumber(card);
      if (phone === null) return;
      openWhatsApp(jobCardWhatsAppText(card, opts()), phone);
    } else if (kind === "email") {
      const to = await pickEmail(card);
      if (to === null) return;
      const body = jobCardEmailText(card, opts());
      const cut = openEmail({ to, subject: jobCardEmailSubject(card), body });
      if (cut) {
        await copyText(body);
        toast("Long job card – full text copied. Paste it into the email.", "info", 5000);
      }
    } else if (kind === "native") {
      await nativeShare({ title: `Job Card ${card.number}`, text: jobCardWhatsAppText(card, opts()) });
    } else if (kind === "copy-wa") {
      (await copyText(jobCardWhatsAppText(card, opts()))) ? toast("WhatsApp message copied ✓") : toast("Could not copy", "err");
    } else if (kind === "copy-email") {
      (await copyText(`${jobCardEmailSubject(card)}\n\n${jobCardEmailText(card, opts())}`)) ? toast("Email summary copied ✓") : toast("Could not copy", "err");
    }
  });
}

/** Ask who to send to – office number, the client's number, or let WhatsApp pick a contact. */
async function pickWhatsAppNumber(card) {
  const office = state.settings.officeWhatsApp;
  const client = findClient(card.clientName)?.phone;
  const choices = [];
  if (office) choices.push({ label: `🏢 Office (${office})`, value: office });
  if (client) choices.push({ label: `👤 ${card.clientName} (${client})`, value: client });
  if (!choices.length) return ""; // WhatsApp will ask for a contact
  choices.push({ label: "📱 Choose contact in WhatsApp", value: "" });
  return modal({
    title: "Send to who?",
    html: `<p class="muted">Pick who gets this job card on WhatsApp.</p>`,
    buttons: [...choices.map((c) => ({ ...c, cls: "btn-xl btn-wa" })), { label: "Cancel", value: null, cls: "btn-ghost" }],
    stacked: true,
  });
}

async function pickEmail(card) {
  const list = [state.settings.officeEmail, findClient(card.clientName)?.email].filter(isValidEmail);
  return list.join(",");
}
