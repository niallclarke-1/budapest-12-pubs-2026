(function () {
  "use strict";

  const REFRESH_MS = 20000;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ordinal = (n) => n + (["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let lastOk = 0;

  function renderMine() {
    const s = Pub.load();
    $("#player-name").textContent = s.name || "";
    $("#score").textContent = PubScoring.totals(s).total.toLocaleString();
  }

  function whereAt(p) {
    if (p.pints === 0) return "Not started";
    if (p.pints >= PubScoring.PUB_COUNT) return "Finished";
    return `${esc(PubScoring.PUB_NAMES[p.pints - 1])} &middot; ${fmtTime(p.lastPint)}`;
  }

  function render(players) {
    const body = $("#board-body");
    body.innerHTML = "";
    let myRank = 0;
    let rank = 0, prevKey = null;
    const lowest = players.length ? players[players.length - 1].total : 0;

    players.forEach((p, i) => {
      // shared rank on a dead heat
      const key = p.total + "/" + p.pints;
      if (key !== prevKey) rank = i + 1;
      prevKey = key;
      if (p.me) myRank = rank;

      const tags = [];
      if (p.me) tags.push('<span class="tag tag-you">You</span>');
      if (p.pints >= PubScoring.PUB_COUNT) tags.push('<span class="tag tag-done">Finished</span>');
      if (players.length > 2 && p.total === lowest && lowest < players[0].total) tags.push('<span class="tag tag-spoon">Wooden spoon</span>');

      const tr = document.createElement("tr");
      tr.className = (p.me ? "is-me " : "") + (rank <= 3 ? "podium-" + rank : "");
      tr.innerHTML = `
        <td class="rank-col"><span class="rank">${rank}</span></td>
        <td><span class="board-name">${esc(p.name)}</span> ${tags.join(" ")}<span class="board-sub">${whereAt(p)}</span></td>
        <td><span class="pint-count">${p.pints}</span><span class="of">/${PubScoring.PUB_COUNT}</span>
          <span class="pint-bar" aria-hidden="true"><span style="width:${(p.pints / PubScoring.PUB_COUNT) * 100}%"></span></span></td>
        <td class="num hide-sm">${p.route.toLocaleString()}</td>
        <td class="num hide-sm">${p.bonus.toLocaleString()}</td>
        <td class="num total-col">${p.total.toLocaleString()}</td>`;
      body.appendChild(tr);
    });

    $("#board-table").hidden = players.length === 0;
    $("#my-rank").textContent = myRank ? `${ordinal(myRank)} of ${players.length}` : "unranked";
  }

  function setStatus(text) { $("#board-status").textContent = text; }

  async function refresh() {
    renderMine();
    try {
      const me = encodeURIComponent(Pub.load().id || "");
      const res = await fetch(`/api/leaderboard?me=${me}`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      render(data.players || []);
      lastOk = Date.now();
      setStatus(data.players.length ? `${data.players.length} on the board · updated ${fmtTime(lastOk)}` : "Nobody on the board yet. Tick a pub to get on it.");
    } catch (e) {
      setStatus(lastOk ? `Can't reach the leaderboard. Showing ${fmtTime(lastOk)}.` : "Can't reach the leaderboard right now. Check your signal.");
    }
  }

  refresh();
  setTimeout(refresh, 1500); // after this page's own sync has landed
  setInterval(() => { if (document.visibilityState === "visible") refresh(); }, REFRESH_MS);
  Pub.onReturn(refresh);
})();
