// Cloudflare Pages Function — GET /api/now-playing
// Holds the Spotify credentials; the browser never sees them.
//
// When something is playing: returns the live track (playing: true).
// When paused: returns the paused track (playing: false).
// When the player is idle: returns the most recently played track
// (playing: false, progress 0, lastPlayed timestamp) so the pill can stay.

let cachedToken = null;
let cachedExpiry = 0;

async function getAccessToken(env) {
  const now = Date.now();
  if (cachedToken && now < cachedExpiry) return cachedToken;

  const basic = btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`);
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: env.SPOTIFY_REFRESH_TOKEN,
    }),
  });

  if (!res.ok) throw new Error(`token exchange ${res.status}`);

  const data = await res.json();
  cachedToken = data.access_token;
  cachedExpiry = now + Math.max(0, (data.expires_in ?? 3600) - 60) * 1000;
  return cachedToken;
}

function json(body, headers) {
  return new Response(JSON.stringify(body), { headers });
}

// Best-effort memory of the last track the function saw, kept in the
// Cloudflare edge cache so a first-time visitor still sees the last song
// when the player is idle (the browser also remembers its own copy).
const LAST_KEY = "https://andrewbrkovic.com/__np-last";

async function remember(body) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    await caches.default.put(
      LAST_KEY,
      new Response(JSON.stringify({ ...body, seenAt: Date.now() }), {
        headers: { "Content-Type": "application/json", "Cache-Control": "max-age=172800" },
      })
    );
  } catch { /* cache is optional */ }
}

async function recall() {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const r = await caches.default.match(LAST_KEY);
    if (!r) return null;
    return await r.json();
  } catch { return null; }
}

function trackBody(item, { playing, progress, lastPlayed }) {
  const body = {
    playing,
    title: item.name,
    artist: (item.artists || []).map((a) => a.name).join(", "),
    album: item.album?.name ?? "",
    art: item.album?.images?.[1]?.url ?? item.album?.images?.[0]?.url ?? "",
    url: item.external_urls?.spotify ?? "",
    progress: progress ?? 0,
    duration: item.duration_ms ?? 0,
  };
  if (lastPlayed) body.lastPlayed = lastPlayed;
  return body;
}

export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "public, max-age=20, s-maxage=20",
  };

  const none = () => json({ playing: false }, headers);

  try {
    const token = await getAccessToken(env);

    const res = await fetch(
      "https://api.spotify.com/v1/me/player/currently-playing?additional_types=track",
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (res.status === 200) {
      const j = await res.json();
      if (j && j.item) {
        // Playing or paused — both carry the item.
        const body = trackBody(j.item, { playing: !!j.is_playing, progress: j.progress_ms ?? 0 });
        await remember(body);
        return json(body, headers);
      }
    }

    // Nothing on the player — show the last thing that played.
    const recent = await fetch(
      "https://api.spotify.com/v1/me/player/recently-played?limit=1",
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (recent.status === 200) {
      const data = await recent.json();
      const entry = data?.items?.[0];
      if (entry && entry.track) {
        return json(
          trackBody(entry.track, { playing: false, progress: 0, lastPlayed: entry.played_at }),
          headers
        );
      }
    }

    // Last track the function itself saw — works without the recently-played scope.
    const last = await recall();
    if (last && last.title) {
      return json(
        {
          title: last.title, artist: last.artist, album: last.album,
          art: last.art, url: last.url, duration: last.duration || 0,
          playing: false, progress: 0,
          lastPlayed: new Date(last.seenAt || Date.now()).toISOString(),
        },
        headers
      );
    }

    return none();
  } catch {
    return none();
  }
}
