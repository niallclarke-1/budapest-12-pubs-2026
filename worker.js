/*
 * Leaderboard API. Static files in public/ are served by Cloudflare directly;
 * this Worker only runs for paths that aren't files, i.e. /api/*.
 *
 *   POST /api/score         { id, name, visits: [ms...], bonus: { qid: { answer } } }
 *   GET  /api/leaderboard?me=<id>
 *
 * Points are never taken from the phone: the server recalculates them from the
 * ticks and bonus answers using the same rules as the site (public/scoring.js).
 */
import "./public/scoring.js";

const S = globalThis.PubScoring;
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

async function getLeaderboard(request, env) {
  const me = new URL(request.url).searchParams.get("me") || "";
  await ensureTable(env.DB);
  const { results } = await env.DB.prepare(
    `SELECT id, name, pints, route, bonus_pts, answered, total, last_pint, updated_at
     FROM players
     ORDER BY total DESC, pints DESC, COALESCE(last_pint, 9e15) ASC
     LIMIT 200`
  ).all();

  // Never send ids out: an id is all it takes to write someone's score.
  const players = results.map((r) => ({
    name: r.name,
    pints: r.pints,
    route: r.route,
    bonus: r.bonus_pts,
    answered: r.answered,
    total: r.total,
    lastPint: r.last_pint,
    updated: r.updated_at,
    me: r.id === me,
  }));
  return json({ players, now: Date.now() });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/api/score" && request.method === "POST") return await postScore(request, env);
      if (pathname === "/api/leaderboard" && request.method === "GET") return await getLeaderboard(request, env);
      if (pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
    return new Response("Not found", { status: 404 });
  },
};
