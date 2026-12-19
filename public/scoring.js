/*
 * Scoring rules, shared by the site (loaded as a <script>) and the leaderboard
 * server (worker.js imports this file). Change the rules here and both follow.
 */
(function (root) {
  "use strict";

  const BASE_POINTS = 50;
  const PUB_COUNT = 12;
  const COOLDOWN_MIN = 20;   // minutes required between ticks
  const BONUS_POINTS = 10;
  const PUB_NAMES = ["O'Reilly's", "Mulligan's", "Cassidy's", "The Palace Bar", "O'Neill's", "International Pub",
    "Kehoe's", "Sheehan's", "Lane 7", "The Long Hall", "The Swan", "Flannery's"];
  const MOTH_CAP = 50;

  // Pubs 1–4: x1. Pubs 5–11: +0.25 each (x1.25 … x2.75). Pub 12: x5.
  function multiplier(i) {
    if (i < 4) return 1;
    if (i === PUB_COUNT - 1) return 5;
    return 1 + (i - 3) * 0.25;
  }
  const pubPoints = (i) => Math.round(BASE_POINTS * multiplier(i));

  // Bonus round answer key. Display text lives in bonus.js.
  const BONUS = {
    seat:   { type: "text", accept: ["roaster", "master gamer", "mastergamer1166", "ronan", "toaster", "pussy ronan"] },
    culley: { type: "choice", options: 3, correct: 2 },
    piotr:  { type: "number" },
    saka:   { type: "choice", options: 2, correct: 0 },
    clowns: { type: "choice", options: 3, correct: 2 },
  };

  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

  // -> { correct, points } or null if the answer isn't valid for that question
  function gradeBonus(id, raw) {
    const q = BONUS[id];
    if (!q || raw === undefined || raw === null) return null;
    raw = String(raw).trim().slice(0, 40);
    if (q.type === "text") {
      const a = norm(raw);
      if (!a) return null;
      const ok = q.accept.some((x) => a === norm(x) || a.includes(norm(x)));
      return { correct: ok, points: ok ? BONUS_POINTS : 0 };
    }
    if (q.type === "choice") {
      if (!/^\d+$/.test(raw) || Number(raw) >= q.options) return null;
      const ok = Number(raw) === q.correct;
      return { correct: ok, points: ok ? BONUS_POINTS : 0 };
    }
    if (q.type === "number") {
      if (!/^-?\d+$/.test(raw)) return null;
      const n = Number(raw);
      return { correct: n > 0, points: n > 0 ? Math.min(n, MOTH_CAP) : 0 };
    }
    return null;
  }

  // Score a whole player from their raw progress. The server uses this to ignore
  // any points a phone claims and work them out itself.
  function totals(state) {
    const visits = Array.isArray(state && state.visits) ? state.visits.slice(0, PUB_COUNT) : [];
    const bonus = (state && state.bonus) || {};
    let route = 0;
    visits.forEach((_v, i) => { route += pubPoints(i); });
    let bonusPts = 0, answered = 0;
    Object.keys(BONUS).forEach((id) => {
      if (!bonus[id]) return;
      const g = gradeBonus(id, bonus[id].answer);
      if (g) { bonusPts += g.points; answered++; }
    });
    return { pints: visits.length, route, bonus: bonusPts, answered, total: route + bonusPts };
  }

  root.PubScoring = {
    BASE_POINTS, PUB_COUNT, PUB_NAMES, COOLDOWN_MIN, BONUS_POINTS, MOTH_CAP, BONUS,
    multiplier, pubPoints, gradeBonus, totals,
  };
})(typeof window !== "undefined" ? window : globalThis);
