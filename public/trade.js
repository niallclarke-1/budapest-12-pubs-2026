/*
 * Market page. Prices and previews use the same LMSR maths as the server
 * (market.js); the server re-prices every trade and refuses it if the price
 * moved more than 1% against you since the preview.
 */
(function () {
  "use strict";

  const REFRESH_MS = 10000;
  const SLIPPAGE = 0.99;
  const M = PubMarket;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: M.TZ });
  const pct = (p) => (p >= 0.995 ? "99+" : p < 0.01 ? "<1" : Math.round(p * 100)) + "%";
  const odds = (p) => { const x = 1 / p; return (x >= 100 ? Math.round(x) : x.toFixed(x < 10 ? 1 : 0)) + "×"; };
  const pts = (n) => Math.round(n).toLocaleString();
  const sh = (n) => (Math.floor(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const signed = (n) => (Math.round(n) > 0 ? "+" : Math.round(n) < 0 ? "−" : "") + Math.abs(Math.round(n)).toLocaleString();

  let data = null;
  let lastOk = 0;
  let busy = false;

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 4000);
  }

  function clock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }

  // ---------------- Gate ----------------
  function renderGate() {
    if (!data) return;
    const now = Date.now() + (data.skew || 0);
    const g = data.settled ? { open: false, until: null, final: true } : M.gate(now);
    const banner = $("#gate-banner");
    banner.className = "gate-banner " + (g.open ? "is-open" : g.final ? "is-final" : "is-shut");
    if (data.settled) {
      const names = data.outcomes.filter((o) => data.winners.includes(o.oid)).map((o) => o.name);
      $("#gate-state").textContent = "Market settled";
      $("#gate-when").textContent = names.length
        ? `${names.join(" & ")} ${names.length > 1 ? "tied, and their shares paid " + sh(1 / names.length) + " each" : "won. Every share in them paid 1 point"}.`
        : "No winner.";
    } else if (g.final) {
      $("#gate-state").textContent = "Betting over";
      $("#gate-when").textContent = "Paying out now…";
    } else if (g.open) {
      $("#gate-state").textContent = "Betting open";
      $("#gate-when").textContent = `Shuts at ${fmtTime(g.until)} · ${clock(g.until - now)} left`;
    } else {
      $("#gate-state").textContent = "Betting shut";
      $("#gate-when").textContent = g.until === M.finalClose()
        ? `Closed for good. Pays out at midnight · ${clock(g.until - now)}`
        : `Reopens at ${fmtTime(g.until)} · ${clock(g.until - now)}`;
    }
    // the gate just changed under us: fetch fresh state
    if (data.gateOpen !== undefined && data.gateOpen !== g.open) refresh();
    data.gateOpen = g.open;
    document.querySelectorAll(".trade-btn").forEach((b) => { b.disabled = !g.open || busy; });
  }

  // ---------------- Sparklines ----------------
  function spark(oid) {
    const pts = data.history.map((h) => h.prices[oid]).filter((p) => p !== undefined);
    const cur = data.outcomes.find((o) => o.oid === oid).price;
    pts.push(cur);
    if (pts.length < 2) pts.unshift(cur);
    const w = 84, h = 26, max = Math.max(...pts, 0.05), min = Math.min(...pts, 0);
    const span = max - min || 1;
    const xy = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 2 - ((p - min) / span) * (h - 4)).toFixed(1)}`);
    const up = pts[pts.length - 1] >= pts[0];
    return `<svg class="spark ${up ? "up" : "down"}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${xy.join(" ")}"/></svg>`;
  }

  // ---------------- Render ----------------
  function render() {
    const s = Pub.load();
    $("#player-name").textContent = s.name || "";
    if (!data) return;
    const me = data.me;
    $("#score").textContent = me ? pts(Math.max(0, me.spendable)) : "0";
    $("#wallet").hidden = !me;
    $("#not-joined").hidden = !!me;
    if (me) {
      $("#w-spend").textContent = pts(me.spendable);
      $("#w-value").textContent = pts(me.value);
      const pl = me.cash + me.value;
      $("#w-pl").textContent = signed(pl);
      $("#w-pl").className = "wallet-num " + (Math.round(pl) > 0 ? "up" : Math.round(pl) < 0 ? "down" : "");
    }

    const list = $("#outcomes");
    list.innerHTML = "";
    const sorted = data.outcomes.slice().sort((a, b) => b.price - a.price || b.crawl - a.crawl);
    sorted.forEach((o) => {
      const held = me && me.positions[o.oid];
      const won = data.settled && data.winners.includes(o.oid);
      const li = document.createElement("li");
      li.className = "outcome" + (o.me ? " is-me" : "") + (won ? " is-winner" : "");
      li.innerHTML = `
        <div class="o-main">
          <span class="board-name">${esc(o.name)}</span>
          ${o.me ? '<span class="tag tag-you">You</span>' : ""}
          ${won ? '<span class="tag tag-done">Winner</span>' : ""}
          <span class="board-sub">${pts(o.crawl)} crawl pts &middot; ${o.pints}/${PubScoring.PUB_COUNT} pubs</span>
          ${held ? `<span class="o-held">You hold ${sh(held.shares)} shares &middot; paid ${pts(held.cost)} &middot; worth ${pts(held.shares * (data.settled ? 0 : o.price))}</span>` : ""}
        </div>
        <div class="o-price">
          <span class="o-pct">${data.settled ? (won ? "Won" : "—") : pct(o.price)}</span>
          <span class="o-odds">${data.settled ? "" : "pays " + odds(o.price)}</span>
        </div>
        <div class="o-spark">${spark(o.oid)}</div>
        <div class="o-actions">
          <button type="button" class="trade-btn buy">Buy</button>
          ${held ? '<button type="button" class="trade-btn sell">Sell</button>' : ""}
        </div>`;
      li.querySelector(".buy").addEventListener("click", () => buy(o.oid));
      if (held) li.querySelector(".sell").addEventListener("click", () => sell(o.oid));
      if (!me || data.settled) li.querySelectorAll(".trade-btn").forEach((b) => b.remove());
      list.appendChild(li);
    });
    if (!sorted.length) list.innerHTML = '<li class="muted">Nobody in the market yet. Once people put their names in, they show up here.</li>';

    const tr = $("#trades");
    tr.innerHTML = "";
    const names = new Map(data.outcomes.map((o) => [o.oid, o.name]));
    data.trades.forEach((t) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="t-time">${fmtTime(t.ts)}</span> <strong>${esc(t.who)}</strong>
        ${t.side === "buy" ? "bought" : "sold"} ${sh(t.shares)} of <strong>${esc(names.get(t.oid) || "?")}</strong>
        <span class="t-pts">for ${pts(t.points)} pts</span>`;
      tr.appendChild(li);
    });
    if (!data.trades.length) tr.innerHTML = '<li class="muted">No trades yet. Be the first.</li>';

    renderGate();
  }

  // ---------------- Trading ----------------
  const qs = () => data.outcomes.map((o) => o.q);
  const idxOf = (oid) => data.outcomes.findIndex((o) => o.oid === oid);

  function parseNum(v) {
    if (v === null) return null;
    const n = Number(String(v).replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : NaN;
  }

  async function buy(oid) {
    if (busy || !data || !data.me) return;
    busy = true;
    try {
      const o = data.outcomes[idxOf(oid)];
      const have = Math.floor(data.me.spendable);
      if (have < 1) { toast("You've no points to spend. Go and drink a pint."); return; }
      const amount = parseNum(await Pub.ask({
        message: `Back ${o.name}`,
        detail: `How many points? You have ${have.toLocaleString()} to spend.`,
        value: String(Math.min(50, have)), okLabel: "Next", numeric: true,
      }));
      if (amount === null) return;
      if (!(amount >= 1)) { toast("Put in a number of points, 1 or more."); return; }
      if (amount > data.me.spendable + 1e-6) { toast(`You only have ${have.toLocaleString()} points.`); return; }
      await refresh(); // preview against the latest prices
      const i = idxOf(oid);
      const q = qs();
      const shares = M.sharesFor(q, i, amount);
      const before = M.prices(q)[i];
      q[i] += shares;
      const after = M.prices(q)[i];
      const ok = await Pub.confirm(`Spend ${pts(amount)} on ${o.name}?`, "Buy",
        `You get ${sh(shares)} shares, paying ${pts(shares)} points if ${o.name} wins. Their price goes ${pct(before)} → ${pct(after)}.`);
      if (!ok) return;
      await trade({ oid, side: "buy", amount, min: shares * SLIPPAGE },
        (r) => `Bought ${sh(r.shares)} shares of ${o.name} for ${pts(r.points)}.`);
    } finally {
      busy = false;
      render();
    }
  }

  async function sell(oid) {
    if (busy || !data || !data.me) return;
    busy = true;
    try {
      const o = data.outcomes[idxOf(oid)];
      const held = data.me.positions[oid];
      if (!held) return;
      const n = parseNum(await Pub.ask({
        message: `Sell ${o.name}`,
        detail: `How many shares? You hold ${sh(held.shares)}.`,
        value: sh(held.shares).replace(/,/g, ""), okLabel: "Next", numeric: true,
      }));
      if (n === null) return;
      if (!(n > 0)) { toast("Put in a number of shares."); return; }
      await refresh();
      const now = data.me.positions[oid];
      if (!now) { toast("You don't hold those any more."); return; }
      const shares = n >= now.shares - 0.05 ? now.shares : n; // "all" survives rounding
      if (shares > now.shares) { toast(`You only hold ${sh(now.shares)}.`); return; }
      const proceeds = M.proceedsFor(qs(), idxOf(oid), shares);
      const ok = await Pub.confirm(`Sell ${sh(shares)} shares of ${o.name}?`, "Sell",
        `You get ${pts(proceeds)} points back (you paid ${pts(now.cost * (shares / now.shares))}).`);
      if (!ok) return;
      await trade({ oid, side: "sell", amount: shares, min: proceeds * SLIPPAGE },
        (r) => `Sold ${sh(r.shares)} shares of ${o.name} for ${pts(r.points)}.`);
    } finally {
      busy = false;
      render();
    }
  }

  async function trade(body, done) {
    try {
      const res = await fetch("/api/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Pub.load().id, ...body }),
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) toast(r.error || "That didn't go through. Try again.");
      else toast(done(r));
    } catch (e) {
      toast("No signal. The trade didn't go through.");
    }
    await refresh();
  }

  // ---------------- Data ----------------
  async function refresh() {
    try {
      const me = encodeURIComponent(Pub.load().id || "");
      const t0 = Date.now();
      const res = await fetch(`/api/market?me=${me}`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      d.skew = d.now - (t0 + Date.now()) / 2; // phone clock vs server clock
      d.gateOpen = data ? data.gateOpen : undefined;
      data = d;
      lastOk = Date.now();
      $("#mkt-status").textContent = `${d.outcomes.length} in the market · updated ${fmtTime(lastOk)}`;
    } catch (e) {
      $("#mkt-status").textContent = lastOk ? `Can't reach the market. Showing ${fmtTime(lastOk)}.` : "Can't reach the market right now. Check your signal.";
    }
    if (!busy) render();
  }

  render();
  refresh();
  setTimeout(refresh, 1500); // after this page's own sync has landed
  setInterval(() => { if (document.visibilityState === "visible" && !busy) refresh(); }, REFRESH_MS);
  setInterval(renderGate, 1000);
  Pub.onReturn(refresh);
})();
