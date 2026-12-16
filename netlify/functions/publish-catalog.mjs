// POST /.netlify/functions/publish-catalog
// Office "Publish to all phones": commits the parts list to public/catalog.json on GitHub.
// Phones pick it up within seconds through /.netlify/functions/catalog, and Netlify also
// rebuilds the site so the static /catalog.json is updated for offline phones.
//
// Environment variables (Netlify → Site configuration → Environment variables):
//   GITHUB_TOKEN          fine-grained token: this repo only, "Contents: Read and write"
//   GITHUB_REPO           e.g. "BosKreef/midnight-spares"
//   GITHUB_BRANCH         optional, default "main"
//   CATALOG_PUBLISH_KEY   a long random phrase; the office types it in Settings → Cloud & sharing

const PATH = "public/catalog.json";
const MAX_PRODUCTS = 5000;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function safeEqual(a, b) {
  a = String(a || "");
  b = String(b || "");
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

const str = (v, max) => String(v ?? "").trim().slice(0, max);
const money = (v) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);

export default async (request) => {
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });
  const env = (k) => globalThis.Netlify?.env?.get?.(k) ?? process.env[k];
  const token = env("GITHUB_TOKEN");
  const repo = env("GITHUB_REPO");
  const branch = env("GITHUB_BRANCH") || "main";
  const adminKey = env("CATALOG_PUBLISH_KEY");

  if (!token || !repo || !adminKey) {
    return json(503, { error: "Publishing is not set up yet (GITHUB_TOKEN, GITHUB_REPO and CATALOG_PUBLISH_KEY are needed on Netlify)" });
  }
  if (!safeEqual(request.headers.get("x-admin-key"), adminKey)) {
    return json(401, { error: "Wrong publish key – check Office → Settings → Cloud & sharing" });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Invalid JSON payload" });
  }
  if (body?.app !== "midnight-spares" || !Array.isArray(body.products)) return json(400, { error: "Not a Midnight Spares parts list" });
  if (body.products.length > MAX_PRODUCTS) return json(400, { error: `Too many products (max ${MAX_PRODUCTS})` });

  const seen = new Set();
  const products = [];
  for (const p of body.products) {
    const code = str(p?.code, 40);
    const name = str(p?.name, 160);
    if (!code || !name || seen.has(code)) continue;
    seen.add(code);
    products.push({
      code,
      name,
      category: str(p.category, 60) || "Other",
      priceIncl: money(p.priceIncl),
      costExcl: money(p.costExcl),
      stock: Math.round(Number(p.stock) || 0),
      barcode: str(p.barcode, 40),
      quick: !!p.quick,
      active: p.active !== false,
    });
  }
  if (!products.length) return json(400, { error: "The parts list is empty – refusing to publish" });

  const categories = [...new Set([...(Array.isArray(body.categories) ? body.categories : []).map((c) => str(c, 60)).filter(Boolean), ...products.map((p) => p.category)])];
  const version = new Date(body.version).getTime() ? new Date(body.version).toISOString() : new Date().toISOString();
  const file = {
    app: "midnight-spares",
    version,
    note: str(body.note, 300),
    categories,
    products,
  };

  const api = `https://api.github.com/repos/${repo}/contents/${PATH}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "midnight-spares",
  };

  try {
    // Current file SHA is required to update it
    const cur = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, { headers });
    let sha;
    if (cur.ok) sha = (await cur.json()).sha;
    else if (cur.status !== 404) return json(502, { error: `GitHub answered ${cur.status} reading the catalogue` });

    const put = await fetch(api, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Parts list update from the app (${products.length} parts)`,
        content: Buffer.from(JSON.stringify(file, null, 1) + "\n", "utf8").toString("base64"),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
    if (!put.ok) {
      const details = (await put.text()).slice(0, 300);
      return json(put.status === 409 ? 409 : 502, { error: put.status === 409 ? "Someone else published at the same moment – try again" : "GitHub refused the update", details });
    }
    const out = await put.json();
    return json(200, { ok: true, version, products: products.length, commit: out?.commit?.html_url || "" });
  } catch (e) {
    return json(502, { error: "Could not reach GitHub", details: String(e?.message || e) });
  }
};
