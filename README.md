# HSSE Fittings – fittings taken from the store

A simple phone app: pick **who** is taking fittings, tap the **fittings and quantities**, and press **Make PDF**.
The PDF can be **sent on WhatsApp** (the real PDF file is attached) or **saved**.

It works without signal, and everything is kept on the phone. Install it with **Add to Home screen**.

## How to use
1. **New Slip:** type the name of the person taking the fittings and the storeman booking them out (the storeman's name is remembered for the next slip, and names used before are suggested as you type), optionally type the job or site, and pick fittings. You can use ⭐ Quick fittings, the type tabs, or search, then the big − / + buttons.
2. Press **📄 Make PDF**.
3. Press **💬 Send PDF on WhatsApp**. The phone's share screen opens: pick WhatsApp, then the person or group. Or press **⬇ Save PDF**.
4. **Recent:** every slip made on this phone, to send or save again.

Other things you can do:
- **Your own slip number:** tap **✎ Type own number** at the top, e.g. from a paper book. Numbers are never used twice.
- **A fitting that isn't on the list:** search for it, then tap **＋ Add**. It goes on the slip straight away.

## Settings (PIN 2580 – change it!)
- **Details on the PDF:** company name, address, VAT number, phone, VAT %, and prices on the PDF (on by default: unit price excl. and incl. VAT, line totals, then total excl. VAT, VAT and total incl. VAT).
- **Fittings & prices:** the 106 Odyssey products in 14 types.
  - Each type has **＋ Add here**.
  - Set the price, ⭐ (Quick strip) and On/Off for each fitting.
  - Import or export CSV.
- **📤 Publish to all phones:** sends the fittings list to GitHub (`public/catalog.json`). Every phone picks it up within a minute.
- **Backup:** download a backup or restore one, or export all slips as a CSV.

## Deploy on Netlify
Import the GitHub repository in Netlify. The build settings come from `netlify.toml`.

### Optional: publishing the fittings list to all phones
Add these in Netlify → Site configuration → Environment variables, then redeploy:

| Variable | Value |
|---|---|
| `GITHUB_TOKEN` | A GitHub fine-grained token, for this repository only, with **Contents: Read and write** |
| `GITHUB_REPO` | `BosKreef/midnight-spares` |
| `GITHUB_BRANCH` | `main` (optional) |
| `CATALOG_PUBLISH_KEY` | A long secret phrase. Type the same phrase in Settings → Fittings → Publish key. |

You can also edit `public/catalog.json` on github.com. Change `"version"` to a newer date so phones notice.

## WhatsApp and PDFs
- **Android / iPhone:** the PDF is attached directly through the phone's share screen.
- **Computers:** the PDF is saved to Downloads and WhatsApp opens. Tap 📎 and choose the file.

## Company logo & details
The PDF shows `public/company-logo.jpg` top-right. The company name, address, VAT number and phone are edited in **Settings → Details on the PDF**.

## Develop
`npm install`, `npm run dev`.
