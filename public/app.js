// Site widgets: now-playing pill/popover (homepage + interior pages) and the
// GitHub activity grid on /portfolio/. Progressive: no JS, no pill, no grid.

(function () {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));

  /* ---------- now playing ---------- */

  const pill = document.getElementById("now-playing");
  const pop = document.getElementById("np-pop");

  if (pill && pop) {
    const art = pill.querySelector(".np-art");
    const titleEl = pill.querySelector(".np-title");
    const artistEl = pill.querySelector(".np-artist");

    const STORE = "np-last";

    function loadLast() {
      try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; }
    }

    function saveLast(d) {
      try {
        localStorage.setItem(STORE, JSON.stringify({
          title: d.title, artist: d.artist, album: d.album, art: d.art,
          url: d.url, duration: d.duration || 0, at: Date.now(),
        }));
      } catch { /* storage blocked: fine, in-memory state still works */ }
    }

    let state = null;
    let duration = 0;
    let progress = 0;
    let syncedAt = 0;
    let isOpen = false;

    const mmss = (ms) => {
      const s = Math.max(0, Math.floor(ms / 1000));
      return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    };

    const elapsed = () =>
      state && state.playing
        ? Math.min(duration, progress + (Date.now() - syncedAt))
        : progress;

    const ago = (iso) => {
      const ms = Date.now() - Date.parse(iso);
      if (!isFinite(ms)) return "";
      const mins = Math.round(ms / 60000);
      if (mins < 1) return "just now";
      if (mins < 60) return mins + " min ago";
      const hrs = Math.round(mins / 60);
      if (hrs < 24) return hrs + (hrs === 1 ? " hour ago" : " hours ago");
      const days = Math.round(hrs / 24);
      return days + (days === 1 ? " day ago" : " days ago");
    };

    const stateLabel = () => {
      if (!state) return "";
      if (state.playing) return "";
      if (state.lastPlayed) return "Last played " + ago(state.lastPlayed);
      return "Paused";
    };

    function paintProgress() {
      const fill = pop.querySelector(".np-fill");
      if (!fill) return;
      fill.style.width = (duration ? (elapsed() / duration) * 100 : 0).toFixed(2) + "%";
      const cur = pop.querySelector(".np-cur");
      if (cur) cur.textContent = mmss(elapsed());
    }

    function paintPop() {
      if (!state) return;
      const controls = state.playing
        ? '<div class="np-track"><i class="np-fill"></i></div>' +
          '<div class="np-times"><span class="np-cur">0:00</span><span>' + mmss(duration) + "</span></div>"
        : '<p class="np-state">' + esc(stateLabel()) + "</p>";
      pop.innerHTML =
        '<div class="np-row">' +
          '<img class="np-pop-art" src="' + esc(state.art) + '" alt="">' +
          '<div class="np-meta">' +
            "<b>" + esc(state.title) + "</b>" +
            "<span>" + esc(state.artist) + "</span>" +
            (state.album ? "<span>" + esc(state.album) + "</span>" : "") +
          "</div>" +
        "</div>" +
        controls +
        '<a class="np-link" href="' + esc(state.url || "#") + '" target="_blank" rel="noopener">Open in Spotify ↗</a>';
      paintProgress();
    }

    function placePop() {
      const r = pill.getBoundingClientRect();
      pop.style.top = Math.round(r.bottom + 8) + "px";
      pop.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + "px";
    }

    function openPop() {
      if (!state) return;
      paintPop();
      pop.hidden = false;
      placePop();
      isOpen = true;
      pill.setAttribute("aria-expanded", "true");
    }

    function closePop() {
      if (!isOpen) return;
      pop.hidden = true;
      isOpen = false;
      pill.setAttribute("aria-expanded", "false");
    }

    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isOpen) closePop();
      else openPop();
    });

    document.addEventListener("click", (e) => {
      if (isOpen && !pill.contains(e.target) && !pop.contains(e.target)) closePop();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closePop();
    });

    window.addEventListener("resize", () => { if (isOpen) placePop(); });
    window.addEventListener("scroll", () => { if (isOpen) placePop(); }, { passive: true });

    async function poll() {
      try {
        const res = await fetch("/api/now-playing", { cache: "no-store" });
        const data = await res.json();

        let next = null;
        if (data && data.title) {
          next = data;
          if (data.playing || !data.lastPlayed) saveLast(data);
        } else {
          // Nothing on the player — hang on the last track we saw.
          const last = loadLast();
          if (last && last.title) {
            next = {
              title: last.title, artist: last.artist, album: last.album,
              art: last.art, url: last.url, duration: last.duration || 0,
              playing: false, progress: 0,
              lastPlayed: new Date(last.at || Date.now()).toISOString(),
            };
          }
        }

        if (!next) {
          pill.hidden = true;
          pill.classList.remove("playing");
          state = null;
          closePop();
          return;
        }

        const prev = state;
        const changed =
          !prev ||
          prev.title !== next.title ||
          prev.artist !== next.artist ||
          !!prev.playing !== !!next.playing ||
          prev.lastPlayed !== next.lastPlayed;
        state = next;
        duration = next.duration || 0;
        progress = next.progress || 0;
        syncedAt = Date.now();

        if (changed) {
          titleEl.textContent = next.title;
          artistEl.textContent = next.artist;
          if (next.art && art.getAttribute("src") !== next.art) art.src = next.art;
          if (isOpen) paintPop();
        }

        pill.hidden = false;
        pill.classList.toggle("playing", !!next.playing);
        if (isOpen) paintProgress();
      } catch {
        pill.hidden = true;
        pill.classList.remove("playing");
        state = null;
        closePop();
      }
    }

    setInterval(() => { if (isOpen) paintProgress(); }, 1000);
    poll();
    setInterval(poll, 30000);
  }

  /* ---------- activity ---------- */

  const actSec = document.getElementById("activity");
  if (actSec) {
    const grid = actSec.querySelector(".act-grid");
    const count = actSec.querySelector(".act-count");
    const log = actSec.querySelector(".act-log");

    (async function () {
      try {
        const res = await fetch("/api/activity", { cache: "no-store" });
        const data = await res.json();
        if (!data || !data.available || !Array.isArray(data.weeks)) return;

        const max = Math.max(1, ...data.weeks.flat());

        grid.innerHTML = "";
        for (const week of data.weeks) {
          const col = document.createElement("span");
          col.className = "act-week";
          for (const n of week) {
            const cell = document.createElement("i");
            const lvl = n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999));
            cell.className = "act-cell l" + lvl;
            cell.title = n === 0 ? "no commits" : n + (n === 1 ? " commit" : " commits");
            col.appendChild(cell);
          }
          grid.appendChild(col);
        }
        grid.hidden = false;

        count.textContent =
          data.total + (data.total === 1 ? " commit" : " commits") +
          " across " + data.projects + (data.projects === 1 ? " project" : " projects") +
          " in the last 12 weeks.";
        count.hidden = false;

        log.innerHTML = "";
        for (const r of (data.latest || []).slice(0, 4)) {
          const li = document.createElement("li");
          const repo = document.createElement("span");
          repo.className = "act-repo";
          repo.textContent = r.name;
          const subject = document.createElement("span");
          subject.className = "act-subject";
          subject.textContent = r.subject;
          const date = document.createElement("span");
          date.className = "meta";
          try {
            date.textContent = new Date(r.date + "T00:00:00Z").toLocaleDateString("en-CA", {
              month: "short", day: "numeric", timeZone: "UTC",
            });
          } catch {
            date.textContent = r.date;
          }
          li.append(repo, subject, date);
          log.appendChild(li);
        }
        log.hidden = false;
        actSec.hidden = false;
      } catch {
        /* stay quiet: the section stays hidden */
      }
    })();
  }
})();
