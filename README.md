# Midnight Spares – Parts & Call-Outs

A mobile-first web app for crews to book spares out on **Job Cards**, send them by **WhatsApp** or **Email**, and for the office to turn a week of job cards into one **client invoice**.

It works offline: data is saved on the phone first, and it can be installed on the home screen ("Add to Home screen").

## Deploy to Netlify (about 5 minutes)

**Option A – drag & drop (no Git)**
1. On a computer with Node 20+: `npm install` then `npm run build`.
2. Go to app.netlify.com → **Add new site → Deploy manually** and drag the `dist` folder in.
   (Drag & drop does not include the cloud sync function. Use Option B if you want sync.)

**Option B – from GitHub (recommended)**
1. Push this folder to a GitHub repository.
2. Netlify → **Add new site → Import an existing project** and pick the repo.
   Build settings come from `netlify.toml` (`npm run build`, publish `dist`, functions in `netlify/functions`).
3. Deploy. Open the site on each phone and choose **Add to Home screen**.

## First-time setup (Office)
Open **Office** and enter the PIN **2580**. Then go to **Settings** and:
1. **Security** – change the PIN.
2. **Company & invoice details** – address, VAT number, banking details.
3. **Sending** – the office email and WhatsApp number that job cards go to.
4. **Crew / Clients / Departments** – replace the example names.
5. On a second or third phone, set **This phone's letter** (B, C…) so numbers never clash (`MS-2026-B001`).

## How it's used
| Who | Where | What |
|---|---|---|
| Foreman / crew | **New Job Card** | 5 steps: name & job type → department → client & site → spares (Quick Spares, categories, search, − / + buttons) → check & save. Then send by WhatsApp or Email. |
| Foreman / crew | **Job Cards** | Find cards, set how many were really **used** (the rest go back to the office), mark **job done**, send again. |
| Office | **Office → Invoice** | Pick client and week, tick job cards, add call-out fees or labour, check prices, **Create Invoice**, then Print / Save as PDF, email, WhatsApp or CSV. |

Invoices bill the quantity **used**, not taken. Invoiced job cards are locked so they can't be billed twice. Voiding an invoice unlocks them.

## Catalogue
The real **106 products / 14 categories** from the Odyssey exports are built in (`src/data/*.json`).
Prices are the Odyssey **selling price incl. VAT**. Invoices show them excl. VAT plus 15% VAT.
To update prices later, save the Odyssey product list as CSV and use **Settings → Spares & prices → Import products CSV**.
One item (`MSRF080050C`, 80x50 reducer) has a R 0.00 price in Odyssey. The invoice builder warns you about it.

## Typing a job card number by hand
On Step 1 tap **✎ Type number from paper card** to use the number from a paper job card book (e.g. `004512`).
The app refuses numbers already used. The office can also correct a number later (Job Cards → open card → **Change number**, office unlocked).

## Adding new parts (shared with every phone)
- **Crew, on Step 4:** search for the part. If it isn't there, tap **＋ Add it**, type size + name, pick the category, and enter how many. It goes on the job card straight away, and on the WhatsApp/email message it is marked 🆕 NEW PART.
- **Office:** in **Settings → Spares & prices**, every category has **＋ Add part here**. Set the price, and the ⭐ Quick and On/Off switches.
- Changes stay on that phone (marked `new` / `changed`) until the office taps **📤 Publish to all phones**. That saves the list to `public/catalog.json` in GitHub. Every phone checks for a new list when opened, when signal returns, and every 5 minutes, so it shows up within a minute.
- You can also edit `public/catalog.json` directly on github.com. Change the `"version"` date to a newer one so phones pick it up.
- A new part a crew member added without a price shows as R 0.00 on the invoice. Tap its price there and it is saved to the parts list too.

### One-time setup for publishing (Netlify → Site configuration → Environment variables)
| Variable | Value |
|---|---|
| `GITHUB_TOKEN` | A GitHub *fine-grained* token: github.com → Settings → Developer settings → Fine-grained tokens. Repository access: only `midnight-spares`. Permission: **Contents: Read and write**. |
| `GITHUB_REPO` | `BosKreef/midnight-spares` |
| `GITHUB_BRANCH` | `main` (optional) |
| `CATALOG_PUBLISH_KEY` | A long random phrase. Type the same phrase on the office phone in **Settings → Cloud & sharing → Publish key**. |

Redeploy once after adding them. Without them, the app still works and phones use the list that was deployed.

## Extra job details
Step 5 has optional **client work order no.**, **hours on site**, **crew on site** and **vehicle reg**.
- Work orders are printed on the invoice.
- Hours × crew can be added in one tap: **＋ Labour from job cards**, at the **labour rate** set in Settings.
- All of them appear in shares, the CSV export and the database.

## Backups (important without cloud sync)
Data lives on each phone. Use **Settings → Backup → Download full backup** every week and keep the file safe.

## Optional cloud sync (Supabase)
1. Create a Supabase project and run `supabase/schema.sql` in the SQL Editor.
2. In Netlify → Site configuration → Environment variables, add:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only, never in the app)
   - `SYNC_SHARED_KEY` (a long random phrase)
3. Redeploy. On each phone: **Office → Settings → Cloud sync**, switch it on, type the same sync key, and tap **Test connection**.

Job cards wait in a queue when there's no signal and send automatically when signal comes back. The header chip shows the status.

## Logo
Replace `public/logo-mark.png` (header, square) and `public/logo.jpg` (invoice). App icons are in `public/icons/`.

## What was fixed from the original brief
- **PIN helper:** the PIN is now changeable and stored hashed, the office auto-locks after 30 idle minutes, and there's a warning while the default PIN is in use. It still only stops accidental edits on a shared phone. It is not real security.
- **Sync function:** it was open to anyone on the internet. It now needs `SYNC_SHARED_KEY`. It also checks UUIDs, whitelists status and job type, cleans the items, adds `job_date` / `notes` / `device_code`, answers 503 when not set up, and has a GET health check.
- **SQL:** added `job_date` (back-dated jobs), `notes` and `device_code`, CHECK constraints, an `updated_at` trigger, and Row Level Security turned on. There is no unique number index, because that could block offline cards from ever syncing.
- **Upload helper:** now has a 15-second timeout for weak signal, sends the sync key, and runs a retry queue.
- **netlify.toml:** added the Node version, SPA redirect, and cache headers so app updates reach phones.
- **Categories:** the brief's example tabs (PVC / HDPE / Vic…) are replaced by your real Odyssey categories. "VJ Ranger" couplings and flange adaptors are your Vic-type fittings.

## Develop
`npm install`, `npm run dev`. To test the function locally, use `npx netlify dev`.
