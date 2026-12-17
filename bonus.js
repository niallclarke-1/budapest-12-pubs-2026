(function () {
  "use strict";

  const STORAGE_KEY = "budapest-2026-12-pubs";
  const POINTS = 10;
  const MOTH_CAP = 50;

  // Keep in sync with app.js (route scoring)
  function routePoints(i) {
    const m = i < 4 ? 1 : i === 11 ? 5 : 1 + (i - 3) * 0.25;
    return Math.round(50 * m);
  }

  // type: "text" (typed answer), "choice" (pick one), "number" (moth counter)
  const QUESTIONS = [
    {
      id: "seat",
      img: "images/seat.jpg",
      alt: "A blue patterned bus seat in a kitchen with a chequered floor",
      title: "Who would be so \u201ccreative\u201d to spend all their money on this?",
      type: "text",
      accept: ["roaster", "master gamer", "mastergamer1166", "ronan", "toaster", "pussy ronan"],
    },
    {
      id: "culley",
      img: "images/culley.jpg",
      alt: "A lad in glasses in a purple-lit nightclub",
      title: "What happened to Culley this night?",
      type: "choice",
      options: [
        "Culley took it easy and nothing bad happened",
        "Culley had a nice night and ended up picking up some Spanish chicks",
        "Culley got slapped around the gaf by a bunch of Spanish lads",
      ],
      correct: 2,
    },
    {
      id: "piotr",
      img: "images/piotr.jpg",
      alt: "A girl in a pink cap on a lad's shoulders outside the Kasbah Wine Bar",
      title: "How many moths did Piotr bag this night?",
      type: "number",
      hint: "1 point per moth, max 50. There is exactly one wrong answer.",
    },
    {
      id: "saka",
      img: "images/saka.jpg",
      alt: "A lad in a Saka Sauce Arsenal shirt crying next to an 'Always next year' sign",
      title: "Is this image real?",
      type: "choice",
      options: ["Yes", "No"],
      correct: 0,
    },
    {
      id: "clowns",
      img: "images/clowns.jpg",
      alt: "Three lads squashed together in a pub booth by stained-glass windows",
      title: "What are these three clowns doing?",
      type: "choice",
      options: [
        "That's just Camo, Sleepy and Clunger chilling out over a few drinks. Leave them alone",
        "Culley trying to ignore it",
        "Camo holding everyone hostage with his shite talk",
      ],
      correct: 2,
    },
  ];

  // ---------------- State ----------------
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && Array.isArray(s.visits)) return s;
    } catch (e) { /* ignore */ }
    return { name: "", visits: [] };
  }
  const state = load();
  if (!state.name) { location.replace("./"); return; }
  state.bonus = state.bonus || {};
  const save = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

  const bonusScore = () => Object.values(state.bonus).reduce((s, b) => s + (b.points || 0), 0);
  const totalScore = () => state.visits.reduce((s, _v, i) => s + routePoints(i), 0) + bonusScore();

  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

  function grade(q, raw) {
    if (q.type === "text") {
      const a = norm(raw);
      const ok = a.length > 0 && q.accept.some((x) => a === norm(x) || a.includes(norm(x)));
      return { correct: ok, points: ok ? POINTS : 0 };
    }
    if (q.type === "choice") {
      const ok = Number(raw) === q.correct;
      return { correct: ok, points: ok ? POINTS : 0 };
    }
    if (q.type === "number") {
      const n = Math.floor(Number(raw));
      const ok = n > 0;
      return { correct: ok, points: ok ? Math.min(n, MOTH_CAP) : 0 };
    }
  }

  function answerLabel(q, raw) {
    if (q.type === "choice") return q.options[Number(raw)];
    if (q.type === "number") return raw + (Number(raw) === 1 ? " moth" : " moths");
    return raw;
  }

  // ---------------- DOM ----------------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 3500);
  }

  function renderScore() {
    $("#player-name").textContent = state.name;
    $("#score").textContent = totalScore().toLocaleString();
    $("#bonus-count").textContent = Object.keys(state.bonus).length;
  }

  function inputFor(q) {
    if (q.type === "text") {
      return `<label class="sr" for="in-${q.id}">Your answer</label>
        <input id="in-${q.id}" class="bonus-input" type="text" maxlength="40" placeholder="Type your answer" autocomplete="off">`;
    }
    if (q.type === "number") {
      return `<label class="sr" for="in-${q.id}">Number of moths</label>
        <input id="in-${q.id}" class="bonus-input" type="number" inputmode="numeric" step="1" placeholder="How many?">
        <p class="bonus-hint">${esc(q.hint)}</p>`;
    }
    return `<fieldset class="choices"><legend class="sr">Options</legend>${q.options
      .map((o, i) => `<label class="choice"><input type="radio" name="in-${q.id}" value="${i}"><span class="choice-letter">${"ABCD"[i]}</span><span>${esc(o)}</span></label>`)
      .join("")}</fieldset>`;
  }

  function resultFor(q, r) {
    const pts = r.points ? `+${r.points} pts` : "0 pts";
    const verdict = r.correct ? "Correct" : "Wrong";
    let reveal = "";
    if (!r.correct && q.type === "choice") reveal = `<p class="bonus-reveal">Answer: ${esc(q.options[q.correct])}</p>`;
    return `<div class="bonus-result ${r.correct ? "ok" : "bad"}">
        <p class="bonus-verdict">${verdict} <span>${pts}</span></p>
        <p class="bonus-given">You said: ${esc(answerLabel(q, r.answer))}</p>
        ${reveal}
      </div>`;
  }

  function renderQuestion(q, i) {
    const li = document.createElement("li");
    li.className = "bonus-q";
    li.id = "q-" + q.id;
    const r = state.bonus[q.id];
    li.innerHTML = `
      <figure class="bonus-photo"><img src="${q.img}" alt="${esc(q.alt)}" loading="lazy"></figure>
      <div class="bonus-body">
        <p class="bonus-num">Bonus ${i + 1} of ${QUESTIONS.length}</p>
        <h3 class="bonus-title">${esc(q.title)}</h3>
        ${r ? resultFor(q, r) : `<form class="bonus-form">${inputFor(q)}<button type="submit" class="lock-btn">Lock it in</button></form>`}
      </div>`;
    const form = li.querySelector("form");
    if (form) form.addEventListener("submit", (e) => { e.preventDefault(); submit(q, li, i); });
    return li;
  }

  function submit(q, li, i) {
    let raw;
    if (q.type === "choice") {
      const sel = li.querySelector(`input[name="in-${q.id}"]:checked`);
      if (!sel) return toast("Pick an option first.");
      raw = sel.value;
    } else {
      raw = li.querySelector(".bonus-input").value.trim();
      if (raw === "") return toast("You have to actually answer.");
      if (q.type === "number" && !/^-?\d+$/.test(raw)) return toast("Whole numbers only.");
    }
    if (!confirm("One shot only. Lock it in?")) return;
    const r = grade(q, raw);
    state.bonus[q.id] = { answer: raw, correct: r.correct, points: r.points, at: Date.now() };
    save();
    li.replaceWith(renderQuestion(q, i));
    renderScore();
    toast(r.correct ? `Correct! +${r.points} pts` : "Wrong. No points for you.");
  }

  const list = $("#bonus-list");
  QUESTIONS.forEach((q, i) => list.appendChild(renderQuestion(q, i)));
  renderScore();

  $("#music-btn").addEventListener("click", (e) => {
    const on = window.XmasMusic.toggle();
    e.currentTarget.setAttribute("aria-pressed", String(on));
    $("#music-label").textContent = on ? "Stop music" : "Play music";
  });
})();
