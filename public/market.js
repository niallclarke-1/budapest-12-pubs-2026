/*
 * Prediction market rules, shared by the site (loaded as a <script>) and the
 * server (worker.js imports this file), like scoring.js.
 *
 * One market: "Who scores the most crawl points?" Every player is an outcome.
 * A share in a player pays 1 point if they win (split if there's a tie).
 * Prices come from an LMSR market maker: buying a player pushes their price up,
 * so popular picks get dear. A price is the market's guess at their chance.
 *
 * Betting gate (Dublin time, on MARKET_DAY):
 *   open until 17:00, shut 17:00–18:00,
 *   then each hour 18:00–24:00: open :00–:40, shut :40–:00.
 *   Midnight: closed for good and the market settles on crawl points at that moment.
 */
(function (root) {
  "use strict";

  const MARKET_DAY = "2026-12-19";   // the day of the crawl (Dublin)
  const TZ = "Europe/Dublin";
  const B = 400;                     // liquidity: higher = prices move less per trade
  const LATE_MIN_FACTOR = 0.25;      // a player joining at the final close starts at 1/4 of a fair share

  // ---------------- LMSR ----------------
  function lse(xs) {
    if (!xs.length) return -Infinity;
    const m = Math.max(...xs);
    let s = 0;
    for (const x of xs) s += Math.exp(x - m);
    return m + Math.log(s);
  }
  const cost = (q, b = B) => b * lse(q.map((x) => x / b));
  function prices(q, b = B) {
    const z = lse(q.map((x) => x / b));
    return q.map((x) => Math.exp(x / b - z));
  }
  // shares you get for spending `spend` points on outcome i
  function sharesFor(q, i, spend, b = B) {
    const p = prices(q, b)[i];
    return b * Math.log(1 + Math.expm1(spend / b) / p);
  }
  // points you get back for selling `shares` of outcome i
  function proceedsFor(q, i, shares, b = B) {
    const p = prices(q, b)[i];
    return -b * Math.log(1 - p + p * Math.exp(-shares / b));
  }
  // q for a new outcome so that it starts at price p
  const qForNew = (q, p, b = B) => b * (Math.log(p / (1 - p)) + lse(q.map((x) => x / b)));

  // ---------------- Schedule ----------------
  // Dublin wall-clock time -> epoch ms (good for any day without a clock change mid-window)
  function dublinOffsetMs(ms) {
    const f = new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) p[x.type] = Number(x.value);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  function dublin(day, hour, min) {
    const [y, m, d] = day.split("-").map(Number);
    const guess = Date.UTC(y, m - 1, d, hour, min);
    return guess - dublinOffsetMs(guess);
  }

  // Open windows as [start, end) in epoch ms.
  function windows(day = MARKET_DAY) {
    const w = [[-Infinity, dublin(day, 17, 0)]];
    for (let h = 18; h < 24; h++) w.push([dublin(day, h, 0), dublin(day, h, 40)]);
    return w;
  }
  const finalClose = (day = MARKET_DAY) => dublin(day, 24, 0);

  // -> { open, until (ms of the next change, or null), final (closed for good) }
  function gate(now, day = MARKET_DAY) {
    const fc = finalClose(day);
    if (now >= fc) return { open: false, until: null, final: true };
    for (const [a, b] of windows(day)) {
      if (now < a) return { open: false, until: a, final: false };
      if (now < b) return { open: true, until: b, final: false };
    }
    return { open: false, until: fc, final: false }; // 23:40–24:00: last shut, then settle
  }

  // Price a late joiner starts at: a fair share 1/(n+1), shrinking the later they join.
  function joinPrice(n, now, openedAt, day = MARKET_DAY) {
    const fc = finalClose(day);
    const span = Math.max(1, fc - openedAt);
    const t = Math.min(1, Math.max(0, (now - openedAt) / span));
    return (1 - (1 - LATE_MIN_FACTOR) * t) / (n + 1);
  }

  root.PubMarket = {
    MARKET_DAY, TZ, B, LATE_MIN_FACTOR,
    cost, prices, sharesFor, proceedsFor, qForNew,
    windows, finalClose, gate, joinPrice,
  };
})(typeof window !== "undefined" ? window : globalThis);
