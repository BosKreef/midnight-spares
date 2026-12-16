// GET /.netlify/functions/catalog
// Returns the live parts list (public/catalog.json) straight from GitHub, so a change
// committed by the office (or edited on github.com) reaches every phone within seconds –
// no need to wait for Netlify to rebuild.
//
// Needs: GITHUB_TOKEN, GITHUB_REPO ("owner/name"), optional GITHUB_BRANCH (default "main").
// Without them it answers 404 and the app falls back to the deployed /catalog.json.

const PATH = "public/catalog.json";

const json = (status, body) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export default async (request) => {
  if (request.method !== "GET") return json(405, { error: "Method not allowed" });
  const env = (k) => globalThis.Netlify?.env?.get?.(k) ?? process.env[k];
  const token = env("GITHUB_TOKEN");
  const repo = env("GITHUB_REPO");
  const branch = env("GITHUB_BRANCH") || "main";
  if (!token || !repo) return json(404, { error: "Live catalogue not configured" });

  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/${PATH}?ref=${encodeURIComponent(branch)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "midnight-spares",
      },
    });
    if (!r.ok) return json(502, { error: `GitHub answered ${r.status}` });
    const text = await r.text();
    JSON.parse(text); // make sure we only ever hand out valid JSON
    return json(200, text);
  } catch (e) {
    return json(502, { error: "Could not read catalogue from GitHub", details: String(e?.message || e) });
  }
};
