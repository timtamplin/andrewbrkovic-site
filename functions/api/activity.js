// Cloudflare Pages Function — GET /api/activity
// Aggregates recent commits across Andrew's repos (public and private).
// GITHUB_TOKEN lives in an encrypted env var; the browser only sees daily
// counts and one-line commit subjects.

const EXCLUDE = new Set(["timtamplin", "andrewbrkovic-site", "hello-world"]);
const WEEKS = 12;
const MAX_PAGES = 3;
const SENSITIVE = /(secret|token|password|credential|api[_-]?key)/i;

function cleanSubject(msg) {
  const line = (msg || "").split("\n")[0].trim();
  if (!line) return "";
  if (SENSITIVE.test(line)) return "…";
  return line.length > 78 ? line.slice(0, 75).trimEnd() + "…" : line;
}

export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "public, max-age=300, s-maxage=300",
  };
  const off = () => new Response(JSON.stringify({ available: false }), { headers });

  if (!env.GITHUB_TOKEN) return off();

  try {
    const user = env.GITHUB_USER || "timtamplin";
    const gh = (path) =>
      fetch("https://api.github.com" + path, {
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "andrewbrkovic.com",
        },
      });

    const reposRes = await gh("/user/repos?per_page=100&affiliation=owner");
    if (!reposRes.ok) return off();
    const repos = (await reposRes.json()).filter(
      (r) => !r.fork && !EXCLUDE.has(r.name)
    );

    const DAY = 86400000;
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const start = new Date(today.getTime() - (WEEKS * 7 - 1) * DAY);
    start.setUTCDate(start.getUTCDate() - start.getUTCDay()); // walk back to Sunday
    const since = start.toISOString();

    const counts = new Map();
    const latest = [];
    let total = 0;

    for (const r of repos) {
      const commits = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await gh(
          `/repos/${r.full_name}/commits?author=${encodeURIComponent(user)}&since=${since}&per_page=100&page=${page}`
        );
        if (!res.ok) break;
        const batch = await res.json();
        if (!Array.isArray(batch) || !batch.length) break;
        commits.push(...batch);
        if (batch.length < 100) break;
      }
      if (!commits.length) continue;

      for (const c of commits) {
        const day = (c.commit?.author?.date || "").slice(0, 10);
        if (!day) continue;
        counts.set(day, (counts.get(day) || 0) + 1);
        total++;
      }

      const top = commits[0];
      latest.push({
        name: r.name.replace(/^./, (ch) => ch.toUpperCase()),
        subject: cleanSubject(top.commit?.message),
        date: (top.commit?.author?.date || "").slice(0, 10),
      });
    }

    latest.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    const cols = Math.ceil((today - start) / (7 * DAY)) + 1;
    const weeks = [];
    for (let w = 0; w < cols; w++) {
      const week = [];
      for (let d = 0; d < 7; d++) {
        const day = new Date(start.getTime() + (w * 7 + d) * DAY).toISOString().slice(0, 10);
        week.push(counts.get(day) || 0);
      }
      weeks.push(week);
    }

    return new Response(
      JSON.stringify({
        available: true,
        weeks,
        total,
        projects: latest.length,
        latest: latest.slice(0, 4),
      }),
      { headers }
    );
  } catch {
    return off();
  }
}
