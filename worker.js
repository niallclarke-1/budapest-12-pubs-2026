/*
 * Leaderboard API. Static files in public/ are served by Cloudflare directly;
 * this Worker only runs for paths that aren't files, i.e. /api/*.
 *
 *   POST /api/score         { id, name, visits: [ms...], bonus: { qid: { answer } } }
 *   GET  /api/leaderboard?me=<id>
 *   GET  /api/market?me=<id>
 *   POST /api/trade         { id, oid, side: "buy" | "sell", amount, min }
 *
 * Points are never taken from the phone: the server recalculates them from the
 * ticks and bonus answers using the same rules as the site (public/scoring.js).
 *
 * The prediction market (public/market.js) runs in one Durable Object, which
 * handles its requests one at a time so two trades can never use the same price.
 * Points are one currency: what you can spend = crawl points + trading cash.
 */
import "./public/scoring.js";
import "./public/market.js";

const S = globalThis.PubScoring;
const M = globalThis.PubMarket;
const MIN_GAP_MS = S.COOLDOWN_MIN * 60000 - 30000; // 30s of slack for clock jitter
const MAX_BODY = 8 * 1024;

let tableReady = null;
function ensureTable(db) {
  if (!tableReady) {
    tableReady = db
      .prepare(
        `CREATE TABLE IF NOT EXISTS players (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          visits TEXT NOT NULL,
          bonus TEXT NOT NULL,
          pints INTEGER NOT NULL,
          route INTEGER NOT NULL,
          bonus_pts INTEGER NOT NULL,
          answered INTEGER NOT NULL,
          total INTEGER NOT NULL,
          last_pint INTEGER,
          updated_at INTEGER NOT NULL
        )`
      )
      .run()
      .catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Keep only ticks that follow the rules: in order, 20 min apart, not in the future.
function cleanVisits(visits, now) {
  if (!Array.isArray(visits)) return [];
  const out = [];
  for (const v of visits.slice(0, S.PUB_COUNT)) {
    if (typeof v !== "number" || !Number.isFinite(v)) break;
    if (v > now + 5 * 60000) break;
    if (out.length && v - out[out.length - 1] < MIN_GAP_MS) break;
    out.push(v);
  }
  return out;
}

function cleanBonus(bonus) {
  const out = {};
  if (!bonus || typeof bonus !== "object") return out;
  for (const id of Object.keys(S.BONUS)) {
    const a = bonus[id] && bonus[id].answer;
    if (a !== undefined && S.gradeBonus(id, a)) out[id] = { answer: String(a).trim().slice(0, 40) };
  }
  return out;
}

async function postScore(request, env) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_BODY) return json({ error: "too big" }, 413);
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "too big" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad json" }, 400);
  }

  const id = typeof body.id === "string" ? body.id : "";
  if (!/^[A-Za-z0-9-]{16,64}$/.test(id)) return json({ error: "bad id" }, 400);
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 24) : "";
  if (!name) return json({ error: "no name" }, 400);

  const now = Date.now();
  const visits = cleanVisits(body.visits, now);
  const bonus = cleanBonus(body.bonus);
  const t = S.totals({ visits, bonus });

  await ensureTable(env.DB);
  await env.DB.prepare(
    `INSERT INTO players (id, name, visits, bonus, pints, route, bonus_pts, answered, total, last_pint, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, visits = excluded.visits, bonus = excluded.bonus,
       pints = excluded.pints, route = excluded.route, bonus_pts = excluded.bonus_pts,
       answered = excluded.answered, total = excluded.total,
       last_pint = excluded.last_pint, updated_at = excluded.updated_at`
  )
    .bind(id, name, JSON.stringify(visits), JSON.stringify(bonus), t.pints, t.route, t.bonus, t.answered, t.total,
      visits.length ? visits[visits.length - 1] : null, now)
    .run();

  return json({ ok: true, ...t });
}

// ---------------- Market ----------------

let marketReady = null;
function ensureMarketTables(db) {
  if (!marketReady) {
    marketReady = ensureTable(db)
      .then(() => db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS market (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          opened_at INTEGER NOT NULL,
          settled_at INTEGER,
          winners TEXT
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS outcomes (
          oid INTEGER PRIMARY KEY AUTOINCREMENT,
          player_id TEXT NOT NULL UNIQUE,
          q REAL NOT NULL,
          start_price REAL NOT NULL,
          added_at INTEGER NOT NULL
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS wallets (player_id TEXT PRIMARY KEY, cash REAL NOT NULL)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS positions (
          player_id TEXT NOT NULL,
          oid INTEGER NOT NULL,
          shares REAL NOT NULL,
          cost REAL NOT NULL,
          PRIMARY KEY (player_id, oid)
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS trades (
          tid INTEGER PRIMARY KEY AUTOINCREMENT,
          ts INTEGER NOT NULL,
          player_id TEXT NOT NULL,
          oid INTEGER NOT NULL,
          side TEXT NOT NULL,
          shares REAL NOT NULL,
          points REAL NOT NULL
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS snapshots (ts INTEGER NOT NULL, prices TEXT NOT NULL)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS grants (key TEXT PRIMARY KEY, player_id TEXT NOT NULL, points REAL NOT NULL, ts INTEGER NOT NULL)`),
      ]))
      .catch((e) => { marketReady = null; throw e; });
  }
  return marketReady;
}

const snapshot = (db, now, outcomes) => {
  const ps = M.prices(outcomes.map((o) => o.q));
  const map = {};
  outcomes.forEach((o, i) => { map[o.oid] = Math.round(ps[i] * 1e5) / 1e5; });
  return db.prepare(`INSERT INTO snapshots (ts, prices) VALUES (?1, ?2)`).bind(now, JSON.stringify(map));
};

// One-off gifts of spendable points, by board name (case doesn't matter). Each key is paid
// once, to the one player with that name at the time; never reuse a key.
const GRANTS = [
  { key: "2026-12-19-pete", name: "Pete", points: 100 },
  { key: "2026-12-19-ailbhe", name: "Ailbhe", points: 100 },
];

async function applyGrants(db, now) {
  const { results: done } = await db.prepare(`SELECT key FROM grants`).all();
  const paid = new Set(done.map((g) => g.key));
  for (const g of GRANTS) {
    if (paid.has(g.key)) continue;
    const { results: who } = await db
      .prepare(`SELECT id FROM players WHERE lower(trim(name)) = lower(?1)`).bind(g.name).all();
    if (who.length !== 1) continue; // not on the board yet, or two people with that name: wait
    await db.batch([
      db.prepare(`INSERT INTO grants (key, player_id, points, ts) VALUES (?1, ?2, ?3, ?4)`).bind(g.key, who[0].id, g.points, now),
      walletAdd(db, who[0].id, g.points),
    ]);
  }
}

// Make sure the market exists, every player is in it, and it's settled once betting is over.
async function prepareMarket(db, now) {
  await ensureMarketTables(db);
  await applyGrants(db, now);
  let market = await db.prepare(`SELECT opened_at, settled_at, winners FROM market WHERE id = 1`).first();
  const fresh = !market;
  if (fresh) {
    market = { opened_at: now, settled_at: null, winners: null };
    await db.prepare(`INSERT INTO market (id, opened_at) VALUES (1, ?1)`).bind(now).run();
  }

  let outcomes = (await db.prepare(`SELECT oid, player_id, q FROM outcomes ORDER BY oid`).all()).results;
  const fc = M.finalClose();

  if (!market.settled_at && now < fc) {
    const { results: missing } = await db
      .prepare(`SELECT id FROM players WHERE id NOT IN (SELECT player_id FROM outcomes) ORDER BY updated_at`)
      .all();
    if (missing.length) {
      const stmts = [];
      for (const p of missing) {
        // Everyone there when the market opens starts level; later joiners start longer.
        const price = fresh || !outcomes.length ? 1 / (missing.length + outcomes.length)
          : M.joinPrice(outcomes.length, now, market.opened_at);
        const q = fresh || !outcomes.length ? 0 : M.qForNew(outcomes.map((o) => o.q), price);
        stmts.push(db.prepare(`INSERT INTO outcomes (player_id, q, start_price, added_at) VALUES (?1, ?2, ?3, ?4)`)
          .bind(p.id, q, price, now));
        outcomes.push({ oid: null, player_id: p.id, q });
      }
      await db.batch(stmts);
      outcomes = (await db.prepare(`SELECT oid, player_id, q FROM outcomes ORDER BY oid`).all()).results;
      await snapshot(db, now, outcomes).run();
    }
  }

  if (!market.settled_at && now >= fc) market = await settle(db, now, outcomes);
  return { market, outcomes };
}

// Winner = most crawl points (pubs + bonus) counting only ticks before the final close.
async function settle(db, now, outcomes) {
  const fc = M.finalClose();
  const { results: players } = await db.prepare(`SELECT id, visits, bonus FROM players`).all();
  const crawl = {};
  for (const p of players) {
    const visits = JSON.parse(p.visits).filter((v) => v <= fc);
    crawl[p.id] = S.totals({ visits, bonus: JSON.parse(p.bonus) }).total;
  }
  let best = -1;
  for (const o of outcomes) best = Math.max(best, crawl[o.player_id] ?? 0);
  const winners = outcomes.filter((o) => (crawl[o.player_id] ?? 0) === best).map((o) => o.oid);

  const stmts = [];
  if (winners.length) {
    const { results: pos } = await db
      .prepare(`SELECT player_id, oid, shares FROM positions WHERE shares > 0`).all();
    for (const p of pos) {
      if (!winners.includes(p.oid)) continue;
      stmts.push(walletAdd(db, p.player_id, p.shares / winners.length));
    }
  }
  stmts.push(db.prepare(`UPDATE market SET settled_at = ?1, winners = ?2 WHERE id = 1`)
    .bind(now, JSON.stringify(winners)));
  await db.batch(stmts);
  return { settled_at: now, winners: JSON.stringify(winners) };
}

const walletAdd = (db, playerId, delta) =>
  db.prepare(`INSERT INTO wallets (player_id, cash) VALUES (?1, ?2)
              ON CONFLICT(player_id) DO UPDATE SET cash = cash + excluded.cash`).bind(playerId, delta);

// Everything a page needs about the market and everyone's money.
async function loadBook(db, now) {
  const { market, outcomes } = await prepareMarket(db, now);
  const [playersRes, walletsRes, posRes] = await db.batch([
    db.prepare(`SELECT id, name, pints, route, bonus_pts, answered, total, last_pint, updated_at FROM players`),
    db.prepare(`SELECT player_id, cash FROM wallets`),
    db.prepare(`SELECT player_id, oid, shares, cost FROM positions WHERE shares > 1e-9`),
  ]);
  const players = new Map(playersRes.results.map((p) => [p.id, p]));
  const wallets = new Map(walletsRes.results.map((w) => [w.player_id, w.cash]));
  const settled = !!market.settled_at;
  const ps = M.prices(outcomes.map((o) => o.q));
  const price = new Map(outcomes.map((o, i) => [o.oid, ps[i]]));

  const holdings = new Map(); // player id -> { oid: { shares, cost } }
  const value = new Map();    // player id -> marked-to-market value of their shares
  for (const p of posRes.results) {
    if (!holdings.has(p.player_id)) holdings.set(p.player_id, {});
    holdings.get(p.player_id)[p.oid] = { shares: p.shares, cost: p.cost };
    if (!settled) value.set(p.player_id, (value.get(p.player_id) || 0) + p.shares * (price.get(p.oid) || 0));
  }
  return { market, outcomes, players, wallets, holdings, value, price, settled };
}

const round1 = (x) => Math.round(x * 10) / 10;

function marketView(book, me, now, extra) {
  const { market, outcomes, players, wallets, holdings, value, price, settled } = book;
  const g = settled ? { open: false, until: null, final: true } : M.gate(now);
  const mine = players.get(me);
  const crawl = mine ? mine.total : 0;
  const cash = wallets.get(me) || 0;
  return {
    now,
    gate: g,
    settled,
    winners: market.winners ? JSON.parse(market.winners) : [],
    finalClose: M.finalClose(),
    outcomes: outcomes.map((o) => {
      const p = players.get(o.player_id) || {};
      return { oid: o.oid, name: p.name || "?", q: o.q, price: price.get(o.oid), pints: p.pints || 0, crawl: p.total || 0, me: o.player_id === me };
    }),
    me: mine ? {
      crawl,
      cash,
      spendable: crawl + cash,
      value: value.get(me) || 0,
      positions: holdings.get(me) || {},
    } : null,
    ...extra,
  };
}

async function getMarket(request, env) {
  const db = env.DB;
  const now = Date.now();
  const me = new URL(request.url).searchParams.get("me") || "";
  const book = await loadBook(db, now);
  const [hist, trades] = await db.batch([
    db.prepare(`SELECT ts, prices FROM snapshots ORDER BY ts DESC LIMIT 80`),
    db.prepare(`SELECT t.ts, t.oid, t.side, t.shares, t.points, p.name
                FROM trades t LEFT JOIN players p ON p.id = t.player_id ORDER BY t.tid DESC LIMIT 15`),
  ]);
  return json(marketView(book, me, now, {
    history: hist.results.reverse().map((h) => ({ ts: h.ts, prices: JSON.parse(h.prices) })),
    trades: trades.results.map((t) => ({ ts: t.ts, oid: t.oid, side: t.side, shares: round1(t.shares), points: round1(t.points), who: t.name || "?" })),
  }));
}

async function postTrade(request, env) {
  const db = env.DB;
  const now = Date.now();
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "too big" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const id = typeof body.id === "string" ? body.id : "";
  if (!/^[A-Za-z0-9-]{16,64}$/.test(id)) return json({ error: "bad id" }, 400);
  const side = body.side;
  const amount = Number(body.amount);
  const min = Number(body.min) || 0;
  if (side !== "buy" && side !== "sell") return json({ error: "bad side" }, 400);
  if (!Number.isFinite(amount) || amount <= 0) return json({ error: "bad amount" }, 400);

  const book = await loadBook(db, now);
  if (book.settled || !M.gate(now).open) return json({ error: "Betting is closed right now." }, 409);
  const me = book.players.get(id);
  if (!me) return json({ error: "Tick a pub or set your name first so you're on the board." }, 409);
  const idx = book.outcomes.findIndex((o) => o.oid === Number(body.oid));
  if (idx < 0) return json({ error: "No such player in the market." }, 404);
  const o = book.outcomes[idx];
  const q = book.outcomes.map((x) => x.q);
  const held = (book.holdings.get(id) || {})[o.oid] || { shares: 0, cost: 0 };

  let shares, points;
  if (side === "buy") {
    const spendable = me.total + (book.wallets.get(id) || 0);
    if (amount < 1) return json({ error: "Minimum bet is 1 point." }, 400);
    if (amount > spendable + 1e-6) return json({ error: `You only have ${Math.floor(Math.max(0, spendable))} points to spend.` }, 409);
    points = amount;
    shares = M.sharesFor(q, idx, points);
    if (shares < min) return json({ error: "The price moved. Check the new price and try again." }, 409);
  } else {
    if (held.shares <= 1e-9) return json({ error: "You don't hold any of those shares." }, 409);
    shares = amount >= held.shares - 1e-6 ? held.shares : amount;
    points = M.proceedsFor(q, idx, shares);
    if (points < min) return json({ error: "The price moved. Check the new price and try again." }, 409);
  }

  const newQ = o.q + (side === "buy" ? shares : -shares);
  const newShares = held.shares + (side === "buy" ? shares : -shares);
  const newCost = side === "buy" ? held.cost + points : held.cost * (newShares / held.shares);
  const after = book.outcomes.map((x, i) => (i === idx ? { ...x, q: newQ } : x));
  await db.batch([
    db.prepare(`UPDATE outcomes SET q = ?1 WHERE oid = ?2`).bind(newQ, o.oid),
    walletAdd(db, id, side === "buy" ? -points : points),
    db.prepare(`INSERT INTO positions (player_id, oid, shares, cost) VALUES (?1, ?2, ?3, ?4)
                ON CONFLICT(player_id, oid) DO UPDATE SET shares = excluded.shares, cost = excluded.cost`)
      .bind(id, o.oid, Math.max(0, newShares), Math.max(0, newCost)),
    db.prepare(`INSERT INTO trades (ts, player_id, oid, side, shares, points) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
      .bind(now, id, o.oid, side, shares, points),
    snapshot(db, now, after),
  ]);
  return json({ ok: true, side, shares: round1(shares), points: round1(points) });
}

// Display-only: always show this player top of the Points board, one point clear of
// whoever is really leading. No points actually move, and the market still pays out
// on real crawl points. Set PINNED to "" to turn it off.
const PINNED = "Ailbhe";

async function getLeaderboard(request, env) {
  const now = Date.now();
  const me = new URL(request.url).searchParams.get("me") || "";
  const book = await loadBook(env.DB, now);

  // Never send ids out: an id is all it takes to write someone's score.
  const players = [...book.players.values()].map((r) => {
    const trading = (book.wallets.get(r.id) || 0) + (book.value.get(r.id) || 0);
    return {
      name: r.name,
      pints: r.pints,
      route: r.route,
      bonus: r.bonus_pts,
      answered: r.answered,
      crawl: r.total,
      trading: Math.round(trading),
      total: Math.round(r.total + trading),
      lastPint: r.last_pint,
      updated: r.updated_at,
      me: r.id === me,
    };
  });
  players.sort((a, b) => b.total - a.total || b.pints - a.pints || (a.lastPint ?? 9e15) - (b.lastPint ?? 9e15));
  const pinned = PINNED ? players.findIndex((p) => p.name.trim().toLowerCase() === PINNED.toLowerCase()) : -1;
  if (pinned > 0) {
    const p = players.splice(pinned, 1)[0];
    p.total = players[0].total + 1;
    p.trading = p.total - p.crawl; // so the row still adds up
    players.unshift(p);
  }
  return json({ players: players.slice(0, 200), now, settled: book.settled });
}

// One instance runs the whole market. Requests queue up so each sees the last one's writes.
export class Market {
  constructor(state, env) {
    this.env = env;
    this.chain = Promise.resolve();
  }
  fetch(request) {
    const run = this.chain.then(() => this.handle(request));
    this.chain = run.catch(() => {});
    return run;
  }
  async handle(request) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/api/leaderboard" && request.method === "GET") return await getLeaderboard(request, this.env);
      if (pathname === "/api/market" && request.method === "GET") return await getMarket(request, this.env);
      if (pathname === "/api/trade" && request.method === "POST") return await postTrade(request, this.env);
      return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
  }
}

const MARKET_PATHS = new Set(["/api/leaderboard", "/api/market", "/api/trade"]);

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/api/score" && request.method === "POST") return await postScore(request, env);
      if (MARKET_PATHS.has(pathname)) return await env.MARKET.get(env.MARKET.idFromName("main")).fetch(request);
      if (pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
    return new Response("Not found", { status: 404 });
  },
};
