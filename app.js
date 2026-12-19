(function () {
  "use strict";

  // ---------------- Config ----------------
  const BASE_POINTS = 50;
  const COOLDOWN_MIN = 20;          // minutes required between ticks
  const UNDO_WINDOW_MIN = 2;        // how long you can undo a mis-tap

  const PUBS = [
    { name: "O'Reilly's",          addr: "Tara Street",                 lat: 53.34655, lng: -6.25450, note: "2:00 PM start" },
    { name: "Mulligan's",          addr: "8 Poolbeg Street",            lat: 53.34672, lng: -6.25685 },
    { name: "Cassidy's",           addr: "27 Westmoreland Street",      lat: 53.34602, lng: -6.25890 },
    { name: "The Palace Bar",      addr: "21 Fleet Street",             lat: 53.34585, lng: -6.25970 },
    { name: "O'Neill's",           addr: "2 Suffolk Street",            lat: 53.34365, lng: -6.26130 },
    { name: "International Pub",   addr: "23 Wicklow Street",           lat: 53.34280, lng: -6.26100 },
    { name: "Kehoe's",             addr: "9 South Anne Street",         lat: 53.34120, lng: -6.25945 },
    { name: "Sheehan's",           addr: "17 Chatham Street",           lat: 53.34070, lng: -6.26040 },
    { name: "Lane 7",              addr: "Clarendon Row / Chatham St",  lat: 53.34095, lng: -6.26165 },
    { name: "The Long Hall",       addr: "51 South Great George's St",  lat: 53.34200, lng: -6.26500 },
    { name: "The Swan",            addr: "58 Aungier Street",           lat: 53.33960, lng: -6.26540 },
    { name: "Flannery's",          addr: "6 Camden Street Lower",       lat: 53.33480, lng: -6.26520, note: "Finish" },
  ];

  // Pubs 1–4: x1. Pubs 5–11: +0.25 each (x1.25 … x2.75). Pub 12: x5.
  function multiplier(i) {
    if (i < 4) return 1;
    if (i === 11) return 5;
    return 1 + (i - 3) * 0.25;
  }
  const pointsFor = (i) => Math.round(BASE_POINTS * multiplier(i));
  const fmtMult = (m) => "x" + (Number.isInteger(m) ? m : m.toFixed(2).replace(/0$/, ""));

  // ---------------- State ----------------
  // Always work on a fresh copy from storage (see common.js for why).
  let state = Pub.load();
  const refresh = () => { state = Pub.load(); };
  const save = () => Pub.save(state);

  const routeScore = () => state.visits.reduce((sum, _v, i) => sum + pointsFor(i), 0);
  const bonusScore = () => Object.values(state.bonus || {}).reduce((sum, b) => sum + (b.points || 0), 0);
  const totalScore = () => routeScore() + bonusScore();
  const lastVisit = () => state.visits[state.visits.length - 1];
  function cooldownLeftMs() {
    const lv = lastVisit();
    if (!lv) return 0;
    return Math.max(0, lv.at + COOLDOWN_MIN * 60000 - Date.now());
  }
  function fmtClock(ms) {
    const s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  // ---------------- DOM ----------------
  const $ = (s) => document.querySelector(s);
  const gate = $("#gate");
  const listEl = $("#route-list");
  const scoreEl = $("#score");

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 3500);
  }

  // ---------------- Map ----------------
  const map = L.map("map", { scrollWheelZoom: false, zoomControl: true });
  L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    maxZoom: 19,
    subdomains: "abcd",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);

  const latlngs = PUBS.map((p) => [p.lat, p.lng]);
  L.polyline(latlngs, { color: "#0f3b2a", weight: 5, opacity: 0.35 }).addTo(map);
  const donePath = L.polyline([], { color: "#c8102e", weight: 5, dashArray: "1 9", lineCap: "round" }).addTo(map);
  map.fitBounds(L.latLngBounds(latlngs), { padding: [30, 30] });

  const markers = PUBS.map((p, i) =>
    L.marker([p.lat, p.lng], { icon: pinIcon(i, "") })
      .addTo(map)
      .bindPopup(`<strong>${i + 1}. ${p.name}</strong><br>${p.addr}<br>${pointsFor(i)} pts (${fmtMult(multiplier(i))})`)
  );

  function pinIcon(i, cls) {
    return L.divIcon({ className: "", html: `<div class="pin ${cls}">${i + 1}</div>`, iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14] });
  }

  // ---------------- Render ----------------
  function buildList() {
    listEl.innerHTML = "";
    PUBS.forEach((p, i) => {
      const li = document.createElement("li");
      li.className = "stop" + (i === PUBS.length - 1 ? " finale" : "");
      li.innerHTML = `
        <span class="stop-num">${i + 1}</span>
        <button class="stop-name" type="button"><span class="stop-title">${p.name}</span>
          <span class="stop-meta">${p.addr}${p.note ? " &middot; " + p.note : ""} &middot;
            <span class="stop-pts">${pointsFor(i)} pts</span>${multiplier(i) !== 1 ? " (" + fmtMult(multiplier(i)) + ")" : ""}</span>
        </button>
        <button class="tick" type="button"></button>`;
      li.querySelector(".stop-name").addEventListener("click", () => {
        map.flyTo([p.lat, p.lng], 17, { duration: 0.8 });
        markers[i].openPopup();
        if (window.innerWidth <= 860) document.getElementById("map").scrollIntoView({ behavior: "smooth" });
      });
      li.querySelector(".tick").addEventListener("click", () => tick(i));
      listEl.appendChild(li);
    });
  }

  function render() {
    refresh();
    const done = state.visits.length;
    const cd = cooldownLeftMs();

    $("#player-name").textContent = state.name;
    scoreEl.textContent = totalScore().toLocaleString();
    $("#pint-count").textContent = done;

    [...listEl.children].forEach((li, i) => {
      const btn = li.querySelector(".tick");
      li.classList.remove("done", "next", "locked", "cooling");
      let pinCls = "";
      if (i < done) {
        li.classList.add("done");
        btn.textContent = "✓ " + fmtTime(state.visits[i].at);
        btn.disabled = true;
        pinCls = "done";
      } else if (i === done) {
        li.classList.add("next");
        pinCls = "next";
        if (cd > 0) {
          li.classList.add("cooling");
          btn.textContent = fmtClock(cd);
        } else {
          btn.textContent = "Tick";
        }
        btn.disabled = false;
      } else {
        li.classList.add("locked");
        btn.textContent = "Locked";
        btn.disabled = true;
      }
      if (markers[i]._pinCls !== pinCls) { markers[i]._pinCls = pinCls; markers[i].setIcon(pinIcon(i, pinCls)); }
    });

    donePath.setLatLngs(latlngs.slice(0, Math.max(done, 0)));

    $("#cooldown-note").textContent = cd > 0 && done < PUBS.length
      ? `Next tick unlocks in ${fmtClock(cd)}.`
      : `${COOLDOWN_MIN} min minimum per pint.`;
    if (done === PUBS.length) $("#cooldown-note").textContent = "Route complete. Legend.";

    renderRecord();

    const lv = lastVisit();
    $("#undo-btn").hidden = !(lv && Date.now() - lv.at < UNDO_WINDOW_MIN * 60000);
  }

  function renderRecord() {
    const table = $("#record-table");
    const tbody = table.querySelector("tbody");
    const has = state.visits.length > 0 || bonusScore() > 0;
    table.hidden = !has;
    $("#record-empty").hidden = has;
    tbody.innerHTML = "";
    state.visits.forEach((v, i) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${i + 1}</td><td>${PUBS[i].name}</td><td>${fmtTime(v.at)}</td><td class="num">${fmtMult(multiplier(i))}</td><td class="num">${pointsFor(i)}</td>`;
      tbody.appendChild(tr);
    });
    $("#record-total").textContent = routeScore().toLocaleString();
    $("#record-bonus").textContent = bonusScore().toLocaleString();
    $("#record-grand").textContent = totalScore().toLocaleString();
  }

  // ---------------- Actions ----------------
  let ticking = false;
  async function tick(i) {
    if (ticking) return;
    refresh();
    if (i !== state.visits.length) { render(); return; }
    const cd = cooldownLeftMs();
    if (cd > 0) {
      toast(`Steady on. Finish that pint first. ${fmtClock(cd)} to go.`);
      return;
    }
    const pub = PUBS[i];
    ticking = true;
    const ok = await Pub.confirm(`Pint done at ${pub.name}? (+${pointsFor(i)} pts)`, "Pint done");
    ticking = false;
    if (!ok) return;

    // re-check: another tab or an older copy of the page may have changed things meanwhile
    refresh();
    if (i !== state.visits.length || cooldownLeftMs() > 0) { render(); return; }
    state.visits.push({ at: Date.now() });
    save();
    scoreEl.classList.remove("bump");
    void scoreEl.offsetWidth;
    scoreEl.classList.add("bump");

    if (i === PUBS.length - 1) {
      toast(`FLANNERY'S! +${pointsFor(i)} pts. All 12 done: ${totalScore().toLocaleString()} points.`);
    } else {
      toast(`+${pointsFor(i)} at ${pub.name}. Next up: ${PUBS[i + 1].name}.`);
      map.flyTo([PUBS[i + 1].lat, PUBS[i + 1].lng], 16, { duration: 0.8 });
    }
    render();
  }

  $("#undo-btn").addEventListener("click", async () => {
    refresh();
    const lv = lastVisit();
    if (!lv || Date.now() - lv.at >= UNDO_WINDOW_MIN * 60000) return render();
    const n = state.visits.length;
    if (!(await Pub.confirm(`Undo ${PUBS[n - 1].name}?`, "Undo"))) return;
    refresh();
    if (state.visits.length !== n) return render();
    state.visits.pop();
    save();
    render();
  });

  $("#rename-btn").addEventListener("click", async () => {
    refresh();
    const n = await Pub.prompt("New name / nickname:", state.name);
    if (n && n.trim()) { refresh(); state.name = n.trim().slice(0, 24); save(); render(); }
  });

  $("#reset-btn").addEventListener("click", async () => {
    if (!(await Pub.confirm("Wipe your whole route, bonus answers and score? This can't be undone.", "Wipe it"))) return;
    refresh();
    state.visits = [];
    state.bonus = {};
    save();
    render();
  });


  $("#gate-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const n = $("#name-input").value.trim();
    if (!n) return;
    refresh();
    state.name = n.slice(0, 24);
    save();
    gate.hidden = true;
    render();
    map.invalidateSize();
    // first user gesture: a good moment to start the music
    if (!window.XmasMusic.playing) window.XmasMusic.play();
  });

  // ---------------- Boot ----------------
  buildList();
  if (!state.name) gate.hidden = false;
  render();
  setInterval(render, 1000); // keeps cooldown timer + undo button fresh
  Pub.onReturn(() => {
    render();
    gate.hidden = !!state.name;
    map.invalidateSize();
  });
})();
