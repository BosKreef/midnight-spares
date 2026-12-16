// Netlify Function (v2): upsert one job card into Supabase.
// URL: /.netlify/functions/sync-job-card
//
// Environment variables (Netlify → Site configuration → Environment variables):
//   SUPABASE_URL               https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  service_role key (server-side only – never put it in the app)
//   SYNC_SHARED_KEY            optional but recommended: a long random phrase. The office
//                              types the same phrase into Office → Settings → Cloud Sync.
//
// Fixes vs. the original draft:
//  • Anyone on the internet could write to the database – now guarded by SYNC_SHARED_KEY.
//  • `id` / `invoice_id` are validated as UUIDs (the columns are uuid – bad values gave 502s).
//  • job_type / status are whitelisted; items are cleaned and capped.
//  • Adds job_date, notes and device_code which the app records.
//  • GET returns a health check so Settings can show "Cloud sync is set up".
//  • Missing env vars answer 503 (not configured) instead of a generic 500.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = new Set(["open", "completed", "invoiced", "cancelled"]);

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const str = (v, max = 500) => (v == null ? "" : String(v).slice(0, max));
const isoOr = (v, fallback) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
};
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function safeEqual(a, b) {
  a = String(a || "");
  b = String(b || "");
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export default async (request) => {
  const env = (k) => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k]);
  const supabaseUrl = env("SUPABASE_URL");
  const supabaseServiceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const sharedKey = env("SYNC_SHARED_KEY");
  const configured = Boolean(supabaseUrl && supabaseServiceKey);

  if (request.method === "GET") {
    return json(200, { ok: true, configured, keyRequired: Boolean(sharedKey) });
  }
  if (request.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }
  if (!configured) {
    return json(503, { error: "Cloud sync is not set up on the server yet (database environment variables missing)" });
  }
  if (sharedKey && !safeEqual(request.headers.get("x-sync-key"), sharedKey)) {
    return json(401, { error: "Wrong sync key – check Office → Settings → Cloud Sync" });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Invalid JSON payload" });
  }

  // Accept either a job card object or { jobCard: {...} }
  const card = body?.jobCard && typeof body.jobCard === "object" ? body.jobCard : body;

  if (!card?.id || !card?.job_card_number || !card?.department) {
    return json(400, { error: "Missing required job card fields: id, job_card_number, department" });
  }
  if (!UUID_RE.test(String(card.id))) {
    return json(400, { error: "id must be a UUID" });
  }

  const now = new Date().toISOString();
  const items = (Array.isArray(card.items) ? card.items : []).slice(0, 500).map((it) => ({
    code: str(it?.code, 60),
    name: str(it?.name, 200),
    category: str(it?.category, 80),
    qty_taken: Math.max(0, Math.round(num(it?.qty_taken))),
    qty_used: Math.max(0, Math.round(num(it?.qty_used ?? it?.qty_taken))),
    unit_price_incl: Math.max(0, num(it?.unit_price_incl)),
    new_part: !!it?.new_part,
  }));

  // Normalised record – retries/edits upsert on `id`, so no duplicates
  const record = {
    id: String(card.id),
    job_card_number: str(card.job_card_number, 40),
    created_at: isoOr(card.created_at, now),
    updated_at: now,
    job_date: isoOr(card.job_date || card.created_at, now),
    job_type: card.job_type === "routine" ? "routine" : "callout",
    status: STATUSES.has(card.status) ? card.status : "open",
    department: str(card.department, 120),
    foreman_name: str(card.foreman_name, 120),
    client_name: str(card.client_name, 200),
    site_name: str(card.site_name, 200),
    location_note: str(card.location_note, 500),
    notes: str(card.notes, 2000),
    work_order: str(card.work_order, 40),
    labour_hours: Math.min(1000, Math.max(0, num(card.labour_hours))),
    crew_count: Math.min(100, Math.max(0, Math.round(num(card.crew_count)))),
    vehicle_reg: str(card.vehicle_reg, 20),
    number_typed: !!card.number_typed,
    items,
    invoice_id: card.invoice_id && UUID_RE.test(String(card.invoice_id)) ? String(card.invoice_id) : null,
    device_code: str(card.device_code, 10),
  };

  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/job_cards?on_conflict=id`;

  let dbResponse;
  try {
    dbResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify(record),
    });
  } catch (e) {
    return json(502, { error: "Could not reach the database", details: String(e?.message || e) });
  }

  if (!dbResponse.ok) {
    const details = await dbResponse.text();
    return json(502, { error: "Database upsert failed", details: details.slice(0, 500) });
  }

  const savedRows = await dbResponse.json().catch(() => null);
  const saved = Array.isArray(savedRows) && savedRows[0] ? savedRows[0] : record;

  return json(200, {
    ok: true,
    id: saved.id,
    job_card_number: saved.job_card_number,
    synced_at: now,
  });
};
