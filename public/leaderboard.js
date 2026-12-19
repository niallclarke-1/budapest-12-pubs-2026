(function () {
  "use strict";

  const REFRESH_MS = 20000;
  const VIEW_KEY = "budapest-2026-board-view";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ordinal = (n) => n + (["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString();

  let lastOk = 0;
  let players = [];
  let view = localStorage.getItem(VIEW_KEY) === "pints" ? "pints" : "points";

  const NOTES = {
    points: "Total = crawl points (pubs + bonus) + trading profit, with shares valued at today's market price. Updates every 20 seconds.",
    pints: "Pubs visited, worked out on the server from ticks. Level on pubs? Whoever got there first ranks higher.",
  };

  function whereAt(p) {
    if (p.pints === 0) return "Not started";
    if (p.pints >= PubScoring.PUB_COUNT) return "Finished";
    return `${esc(PubScoring.PUB_NAMES[p.pints - 1])} &middot; ${fmtTime(p.lastPint)}`;
  }

  // Rank with shared places on a dead heat. key(p) decides what counts as level.
  function ranked(list, key) {
    let rank = 0, prev = null;
    return list.map((p, i) => {
      const k = key(p);
      if (k !== prev) rank = i + 1;
      prev = k;
      return { p, rank };
    });
  }

  function row(p, rank, cells, tags) {
    const tr = document.createElement("tr");
    tr.className = (p.me ? "is-me " : "") + (rank <= 3 ? "podium-" + rank : "");
    const t = [];
    if (p.me) t.push('<span class="tag tag-you">You</span>');
    t.push(...tags);
    tr.innerHTML = `
      <td class="rank-col"><span class="rank">${rank}</span></td>
      <td><span class="board-name">${esc(p.name)}</span> ${t.join(" ")}<span class="board-sub">${whereAt(p)}</span></td>
      ${cells}`;
    return tr;
  }

  function renderPoints() {
    const list = players.slice().sort((a, b) => b.total - a.total || b.pints - a.pints);
    const body = $("#board-points tbody");
    body.innerHTML = "";
    const lowest = list.length ? list[list.length - 1].total : 0;
    let myRank = 0;
    for (const { p, rank } of ranked(list, (p) => p.total)) {
      if (p.me) myRank = rank;
      const tags = [];
      if (list.length > 2 && p.total === lowest && lowest < list[0].total) tags.push('<span class="tag tag-spoon">Wooden spoon</span>');
      const tcls = p.trading > 0 ? "up" : p.trading < 0 ? "down" : "";
      body.appendChild(row(p, rank, `
        <td class="num hide-sm">${p.crawl.toLocaleString()}</td>
        <td class="num trade-col ${tcls}">${signed(p.trading)}</td>
        <td class="num total-col">${p.total.toLocaleString()}</td>`, tags));
    }
    return myRank;
  }

  function renderPints() {
    const list = players.slice().sort((a, b) => b.pints - a.pints || (a.lastPint ?? 9e15) - (b.lastPint ?? 9e15));
    const body = $("#board-pints tbody");
    body.innerHTML = "";
    for (const { p, rank } of ranked(list, (p) => p.pints + "/" + p.lastPint)) {
      const tags = p.pints >= PubScoring.PUB_COUNT ? ['<span class="tag tag-done">Finished</span>'] : [];
      body.appendChild(row(p, rank, `
        <td><span class="pint-count">${p.pints}</span><span class="of">/${PubScoring.PUB_COUNT}</span>
          <span class="pint-bar" aria-hidden="true"><span style="width:${(p.pints / PubScoring.PUB_COUNT) * 100}%"></span></span></td>`, tags));
    }
  }

  function render() {
    const s = Pub.load();
    $("#player-name").textContent = s.name || "";
    const mine = players.find((p) => p.me);
    $("#score").textContent = (mine ? mine.total : PubScoring.totals(s).total).toLocaleString();

    const myRank = renderPoints();
    renderPints();
    $("#my-rank").textContent = myRank ? `${ordinal(myRank)} of ${players.length}` : "unranked";

    const has = players.length > 0;
    $("#board-points").hidden = !has || view !== "points";
    $("#board-pints").hidden = !has || view !== "pints";
    $("#tab-points").setAttribute("aria-selected", view === "points");
    $("#tab-pints").setAttribute("aria-selected", view === "pints");
    $("#board-note").textContent = NOTES[view];
  }

  function show(v) {
    view = v;
    localStorage.setItem(VIEW_KEY, v);
    render();
  }
  $("#tab-points").addEventListener("click", () => show("points"));
  $("#tab-pints").addEventListener("click", () => show("pints"));

  function setStatus(text) { $("#board-status").textContent = text; }

  async function refresh() {
    try {
      const me = encodeURIComponent(Pub.load().id || "");
      const res = await fetch(`/api/leaderboard?me=${me}`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      players = data.players || [];
      lastOk = Date.now();
      setStatus(players.length ? `${players.length} on the board · updated ${fmtTime(lastOk)}` : "Nobody on the board yet. Tick a pub to get on it.");
    } catch (e) {
      setStatus(lastOk ? `Can't reach the leaderboard. Showing ${fmtTime(lastOk)}.` : "Can't reach the leaderboard right now. Check your signal.");
    }
    render();
  }

  render();
  refresh();
  setTimeout(refresh, 1500); // after this page's own sync has landed
  setInterval(() => { if (document.visibilityState === "visible") refresh(); }, REFRESH_MS);
  Pub.onReturn(refresh);
})();
